// Pure-JS image to PDF (JPEG passthrough + 8-bit PNG), no external service.
const A4W = 595.28, A4H = 841.89, MARGIN = 24;

function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

async function inflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function deflate(u8) {
  const s = new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

async function pngToRgb(b) {
  if (b[0] !== 0x89 || b[1] !== 0x50) return null;
  let pos = 8, w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (pos + 8 <= b.length) {
    const len = (b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3];
    const type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") { w = (data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]; h = (data[4] << 24) | (data[5] << 16) | (data[6] << 8) | data[7]; bitDepth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) return null;
  let total = 0; for (const c of idat) total += c.length;
  const raw = new Uint8Array(total); let o = 0; for (const c of idat) { raw.set(c, o); o += c.length; }
  const inf = await inflate(raw);
  const bpp = colorType === 6 ? 4 : 3, stride = w * bpp;
  const out = new Uint8Array(w * h * 3);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const ft = inf[y * (stride + 1)];
    const row = inf.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, up = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (ft === 1) v += a; else if (ft === 2) v += up; else if (ft === 3) v += (a + up) >> 1;
      else if (ft === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) { out[(y * w + x) * 3] = cur[x * bpp]; out[(y * w + x) * 3 + 1] = cur[x * bpp + 1]; out[(y * w + x) * 3 + 2] = cur[x * bpp + 2]; }
    prev = cur;
  }
  return { w, h, data: out };
}

export async function buildImagePdf(files) {
  const pages = [];
  for (const b of files) {
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) {
      const s = jpegSize(b);
      if (s && s.w > 0 && s.h > 0) pages.push({ w: s.w, h: s.h, filter: "DCTDecode", bytes: b });
    } else if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50) {
      const p = await pngToRgb(b);
      if (p) pages.push({ w: p.w, h: p.h, filter: "FlateDecode", bytes: await deflate(p.data) });
    }
  }
  if (!pages.length) throw new Error("img2pdf unsupported");
  const enc = new TextEncoder();
  const chunks = []; let len = 0;
  const put = (x) => { const u = typeof x === "string" ? enc.encode(x) : x; chunks.push(u); len += u.length; };
  const offsets = [];
  const obj = (n, head, bin, tail) => { offsets[n] = len; put(`${n} 0 obj\n`); put(head); if (bin) put(bin); if (tail) put(tail); put("\nendobj\n"); };
  put("%PDF-1.4\n");
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  pages.forEach((p, i) => {
    const pageObj = 3 + i * 3, contentObj = 4 + i * 3, imgObj = 5 + i * 3;
    const scale = Math.min((A4W - MARGIN * 2) / p.w, (A4H - MARGIN * 2) / p.h);
    const dw = +(p.w * scale).toFixed(2), dh = +(p.h * scale).toFixed(2);
    const x = +((A4W - dw) / 2).toFixed(2), y = +((A4H - dh) / 2).toFixed(2);
    const content = `q\n${dw} 0 0 ${dh} ${x} ${y} cm\n/Im0 Do\nQ\n`;
    obj(pageObj, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4W} ${A4H}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>`);
    obj(contentObj, `<< /Length ${content.length} >>\nstream\n`, enc.encode(content), "endstream");
    obj(imgObj, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${p.filter} /Length ${p.bytes.length} >>\nstream\n`, p.bytes, "\nendstream");
  });
  const total = 3 + pages.length * 3;
  const xrefAt = len;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let n = 1; n < total; n++) xref += String(offsets[n]).padStart(10, "0") + " 00000 n \n";
  put(xref);
  put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  const out = new Uint8Array(len); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
