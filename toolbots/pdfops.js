// In-worker PDF merge/split (pdf-lib) and QR PNG generation (qrcode-generator + own PNG writer).
import { PDFDocument } from "pdf-lib";
import qrcode from "qrcode-generator";

export async function mergePdfs(list) {
  const out = await PDFDocument.create();
  for (const bytes of list) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  out.setProducer("TD Arabi tools");
  out.setCreator("TD Arabi tools");
  return out.save();
}

// spec: "1-3" | "2,5" | "all" / "كل"
export function parsePages(spec, total) {
  const s = (spec || "").trim().toLowerCase();
  if (/^(كل|all|\*)$/.test(s)) return { all: true, pages: Array.from({ length: total }, (_, i) => i) };
  const out = [];
  for (const part of s.split(/[,،\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)\s*[-–]\s*(\d+)$/);
    if (m) {
      let a = +m[1], b = +m[2];
      if (a > b) [a, b] = [b, a];
      for (let i = a; i <= b; i++) if (i >= 1 && i <= total) out.push(i - 1);
    } else if (/^\d+$/.test(part)) {
      const i = +part;
      if (i >= 1 && i <= total) out.push(i - 1);
    } else throw new Error("pages");
  }
  if (!out.length) throw new Error("pages");
  return { all: false, pages: out };
}

export async function splitPdf(bytes, spec) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const total = src.getPageCount();
  const { all, pages } = parsePages(spec, total);
  if (!all) {
    const out = await PDFDocument.create();
    const copied = await out.copyPages(src, pages);
    for (const p of copied) out.addPage(p);
    return { total, mode: "pdf", data: await out.save(), count: pages.length };
  }
  const files = [];
  for (let i = 0; i < total; i++) {
    const one = await PDFDocument.create();
    const [p] = await one.copyPages(src, [i]);
    one.addPage(p);
    files.push({ name: `page-${String(i + 1).padStart(2, "0")}.pdf`, data: await one.save() });
  }
  return { total, mode: "zip", data: zipStore(files), count: files.length };
}

// ---- minimal store-only ZIP ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const u16 = (v) => [v & 0xff, (v >> 8) & 0xff];
  const u32 = (v) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    parts.push(new Uint8Array(head), name, data);
    central.push({ name, crc, size: data.length, offset });
    offset += head.length + name.length + data.length;
  }
  const cdStart = offset;
  for (const c of central) {
    const rec = [...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(c.crc), ...u32(c.size), ...u32(c.size), ...u16(c.name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(c.offset)];
    parts.push(new Uint8Array(rec), c.name);
    offset += rec.length + c.name.length;
  }
  const end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(central.length), ...u16(central.length), ...u32(offset - cdStart), ...u32(cdStart), ...u16(0)];
  parts.push(new Uint8Array(end));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---- QR ----
export async function makeQrPng(text, scale = 8, margin = 4) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 1600) throw new Error("qrlong");
  const qr = qrcode(0, "M");
  // Byte mode with real UTF-8 bytes, so Arabic survives the round trip.
  qr.addData(Array.from(bytes, (b) => String.fromCharCode(b)).join(""), "Byte");
  qr.make();
  const n = qr.getModuleCount(), size = (n + margin * 2) * scale;
  const rgb = new Uint8Array(size * size * 3).fill(255);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const px = ((r + margin) * scale + y) * size + (c + margin) * scale + x;
          rgb[px * 3] = 0; rgb[px * 3 + 1] = 0; rgb[px * 3 + 2] = 0;
        }
      }
    }
  }
  return pngEncode(rgb, size, size);
}

export async function pngEncode(rgb, w, h) {
  const stride = w * 3;
  const raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (stride + 1)] = 0; raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1); }
  const cs = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  const z = new Uint8Array(await new Response(cs).arrayBuffer());
  const chunk = (type, data) => {
    const t = new TextEncoder().encode(type);
    const body = new Uint8Array(4 + data.length);
    body.set(t, 0); body.set(data, 4);
    const crc = crc32(body);
    const out = new Uint8Array(4 + body.length + 4);
    out[0] = (data.length >>> 24) & 0xff; out[1] = (data.length >>> 16) & 0xff; out[2] = (data.length >>> 8) & 0xff; out[3] = data.length & 0xff;
    out.set(body, 4);
    out[4 + body.length] = (crc >>> 24) & 0xff; out[5 + body.length] = (crc >>> 16) & 0xff; out[6 + body.length] = (crc >>> 8) & 0xff; out[7 + body.length] = crc & 0xff;
    return out;
  };
  const ihdr = new Uint8Array(13);
  ihdr[0] = (w >>> 24) & 0xff; ihdr[1] = (w >>> 16) & 0xff; ihdr[2] = (w >>> 8) & 0xff; ihdr[3] = w & 0xff;
  ihdr[4] = (h >>> 24) & 0xff; ihdr[5] = (h >>> 16) & 0xff; ihdr[6] = (h >>> 8) & 0xff; ihdr[7] = h & 0xff;
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", z), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
