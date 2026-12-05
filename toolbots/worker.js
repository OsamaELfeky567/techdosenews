// TD بالعربي tool bots: one Cloudflare Worker serves every tool bot (removebg, ocr, compress, img2pdf, merge, split, qr).
// Secrets: TOKENS (JSON {key: botToken}), HOOK (webhook path secret). KV: SUBS (prefix tb:)
import { buildImagePdf } from "./pdf.js";
import { mergePdfs, splitPdf, makeQrPng } from "./pdfops.js";

const TG = "https://api.telegram.org";
const FOOTER = "\n\n🛠 أدواتنا المجانية:\n📄 PDF و QR\n@TDArabi_ImgToPDF_Bot\n🔤 نص من صورة\n@TDArabi_OCR_Bot\n📢 https://t.me/TDArabi_News\n🌐 https://td-arabi.com/free-tools/";

const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
const OCR_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const OCR_PROMPT = "استخرج كل النص الموجود في الصورة حرفياً كما هو، بنفس اللغة، سطراً بسطر، بدون أي تعليق أو إضافة أو ترجمة. لو مفيش نص واضح اكتب: لا يوجد نص.";

const BOTS = {
  removebg: { hello: "إزالة خلفية الصور", does: "الأداة دي متوقفة مؤقتاً.", want: "image", down: true },
  ocr: { hello: "تحويل الصورة إلى نص (OCR عربي)", does: "ابعتلي صورة فيها كلام عربي أو إنجليزي وأنا أطلعهولك نص تقدر تنسخه.", want: "image" },
  compress: { hello: "ضغط الصور وتقليل الحجم", does: "الأداة دي متوقفة مؤقتاً.", want: "image", down: true },
  img2pdf: { hello: "أدوات PDF و QR", does: "صور → PDF، دمج ملفات PDF، تقسيم PDF، وQR كود. اختار الأداة من القائمة 👇", want: "image" },
  merge: { hello: "دمج ملفات PDF", does: "ابعتلي ملفين PDF أو أكتر (لحد 10) بالترتيب اللي عايزه، وبعدين دوس زرار «ادمج».", want: "pdf" },
  split: { hello: "تقسيم PDF واستخراج صفحات", does: "ابعتلي ملف PDF وبعدين اكتب أرقام الصفحات اللي عايزها (مثال: 1-3 أو 2,5) أو اكتب «كل» عشان كل صفحة في ملف.", want: "pdf" },
  qr: { hello: "صانع QR كود", does: "ابعتلي أي رابط أو نص وأنا أعملهولك QR كود.", want: "text" },
};
const T = {
  gate: (b) => `أهلاً بيك! 👋\nبوت «${b.hello}» من TD بالعربي.\n${b.does}\n\nعشان تستخدمه مجاناً:\n1) انضم لقناتنا على تيليجرام\n2) تابع صفحتنا على فيسبوك\n3) تابعنا على إنستجرام\nوبعدين دوس «تم ✅».`,
  joinBtn: "📢 انضم للقناة", fbBtn: "👍 تابع صفحة فيسبوك", igBtn: "📸 تابعنا على إنستجرام", doneBtn: "تم ✅",
  notJoined: "لسه مش مشترك في القناة. انضم وبعدين دوس «تم ✅» تاني.",
  ready: (b) => `تمام! ✅\n${b.does}`,
  quota: "وصلت للحد المجاني النهاردة. ارجع بكرة، أو جرّب باقي أدواتنا: https://td-arabi.com/free-tools/",
  working: "شغال… ⏳", fail: "في مشكلة مؤقتة عندنا في الخدمة، مش في ملفك. جرّب تاني بعد شوية 🙏", down: "الأداة دي مش شغالة دلوقتي عندنا. بنصلحها. جرّب باقي الأدوات: https://td-arabi.com/free-tools/",
  wrong: (b) => ({ image: "ابعتلي صورة (Photo أو Document).", pdf: "ابعتلي ملف PDF.", text: "ابعتلي نص أو رابط." }[b.want]),
};

const MENU = { inline_keyboard: [
  [{ text: "📄 صور → PDF", callback_data: "mode:pdf" }, { text: "🔗 دمج PDF", callback_data: "mode:merge" }],
  [{ text: "✂️ تقسيم PDF", callback_data: "mode:split" }, { text: "🔳 QR كود", callback_data: "mode:qr" }],
  [{ text: "📢 القناة", url: "https://t.me/TDArabi_News" }],
] };
const MODE_TEXT = {
  pdf: "📄 صور → PDF\nابعت الصور (لحد 12) وبعدين دوس «اعمل PDF».",
  merge: "🔗 دمج PDF\nابعت ملفين PDF أو أكتر بالترتيب (لحد 10)، وبعدين دوس «ادمج».",
  split: "✂️ تقسيم PDF\nابعت ملف PDF، وبعدين اكتب أرقام الصفحات (مثال: 1-3 أو 2,5) أو «كل».",
  qr: "🔳 QR كود\nابعت أي رابط أو نص وأنا أعملهولك QR.",
};
const OTHER_MENU = { inline_keyboard: [[{ text: "🛠 كل الأدوات", url: "https://t.me/TDArabi_ImgToPDF_Bot" }]] };

// ---- helpers ----
const J = (o) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } });
async function tg(tok, method, payload, form) {
  const r = await fetch(`${TG}/bot${tok}/${method}`, { method: "POST", headers: form ? undefined : { "content-type": "application/json" }, body: form ? payload : JSON.stringify(payload) });
  return r.json();
}
const say = (tok, chat, text, extra = {}) => tg(tok, "sendMessage", { chat_id: chat, text, disable_web_page_preview: true, ...extra });
async function isMember(env, tok, uid) {
  try { const s = (await tg(env.CHECK_TOKEN || tok, "getChatMember", { chat_id: env.CHANNEL, user_id: uid }))?.result?.status; return ["member", "administrator", "creator"].includes(s); } catch { return false; }
}
async function sendFile(tok, chat, field, bytes, name, mime, caption) {
  const f = new FormData(); f.append("chat_id", String(chat)); f.append(field, new Blob([bytes], { type: mime }), name); if (caption) f.append("caption", caption);
  return tg(tok, field === "photo" ? "sendPhoto" : "sendDocument", f, true);
}
async function download(tok, fileId) {
  const f = await tg(tok, "getFile", { file_id: fileId });
  const p = f?.result?.file_path; if (!p) throw new Error("nofile");
  const r = await fetch(`${TG}/file/bot${tok}/${p}`); if (!r.ok) throw new Error("dl");
  const b = new Uint8Array(await r.arrayBuffer()); if (b.length > 15 * 1024 * 1024) throw new Error("big"); return b;
}
async function quota(env, key, uid) {
  const k = `tb:q:${key}:${new Date().toISOString().slice(0, 10)}:${uid}`;
  const n = parseInt((await env.SUBS.get(k)) || "0", 10); if (n >= parseInt(env.DAILY_QUOTA, 10)) return false;
  await env.SUBS.put(k, String(n + 1), { expirationTtl: 172800 }); return true;
}
const getS = async (env, key, uid) => JSON.parse((await env.SUBS.get(`tb:s:${key}:${uid}`)) || "{}");
const putS = (env, key, uid, s) => env.SUBS.put(`tb:s:${key}:${uid}`, JSON.stringify(s), { expirationTtl: 86400 });
const delS = (env, key, uid) => env.SUBS.delete(`tb:s:${key}:${uid}`);

async function gate(env, key, tok, chat) {
  if (BOTS[key].down) return say(tok, chat, T.down + FOOTER);
  return say(tok, chat, T.gate(BOTS[key]), { reply_markup: { inline_keyboard: [
    [{ text: T.joinBtn, url: `https://t.me/${env.CHANNEL.slice(1)}` }],
    [{ text: T.fbBtn, url: env.FB_URL }],
    [{ text: T.igBtn, url: "https://www.instagram.com/td_arabi" }],
    [{ text: T.doneBtn, callback_data: "done" }],
  ] } });
}
async function allowed(env, key, tok, uid, chat) {
  if (BOTS[key].down) { await say(tok, chat, T.down + FOOTER); return false; }
  if ((await env.SUBS.get(`tb:fb:${key}:${uid}`)) && (await isMember(env, tok, uid))) return true;
  await gate(env, key, tok, chat); return false;
}

// ---- tools ----
async function run(env, key, tok, chat, uid, kind, payload) {
  const b = BOTS[key];
  if (!(await quota(env, key, uid))) return say(tok, chat, T.quota);
  await say(tok, chat, T.working);
  try {
    if (key === "removebg") {
      return say(tok, chat, T.down + FOOTER);
    } else if (key === "ocr") {
      const bytes = await download(tok, payload);
      if (bytes.length > 4 * 1024 * 1024) return say(tok, chat, "الصورة كبيرة على القراءة. ابعت نسخة أصغر (أقل من 4 ميجا) وهقراها." + FOOTER);
      const mime = bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/png";
      const r = await env.AI.run(OCR_MODEL, { messages: [{ role: "user", content: [
        { type: "text", text: OCR_PROMPT },
        { type: "image_url", image_url: { url: `data:${mime};base64,${b64(bytes)}` } },
      ] }], max_tokens: 2048 });
      const t = (r.response || "").trim();
      if (!t || /لا يوجد نص/.test(t)) return say(tok, chat, "ما لقيتش نص واضح في الصورة. جرّب صورة أوضح." + FOOTER);
      if (t.length > 3800) await sendFile(tok, chat, "document", new TextEncoder().encode(t), "text.txt", "text/plain", "النص كامل في الملف." + FOOTER);
      else await say(tok, chat, t + FOOTER);
    } else if (key === "compress") {
      return say(tok, chat, T.down + FOOTER);
    } else if (key === "img2pdf") {
      // Built inside the worker: no external service, no cost.
      const files = []; for (const id of payload) files.push(await download(tok, id));
      const total = files.reduce((n, f) => n + f.length, 0);
      if (total > 45 * 1024 * 1024) throw new Error("toolarge");
      const pdf = await buildImagePdf(files);
      await sendFile(tok, chat, "document", pdf, "images.pdf", "application/pdf", `خلصت! ✅ ${files.length} صورة في ${files.length} صفحة` + FOOTER);
      await delS(env, key, uid);
    } else if (key === "merge") {
      const files = []; for (const id of payload) files.push(await download(tok, id));
      const merged = await mergePdfs(files);
      await sendFile(tok, chat, "document", merged, "merged.pdf", "application/pdf", `خلصت! ✅ ${files.length} ملف في PDF واحد` + FOOTER);
      await delS(env, key, uid);
    } else if (key === "split") {
      const r = await splitPdf(await download(tok, payload.file), payload.pages);
      if (r.mode === "zip") await sendFile(tok, chat, "document", r.data, "pages.zip", "application/zip", `خلصت! ✅ ${r.count} صفحة، كل صفحة في ملف (الأصل ${r.total})` + FOOTER);
      else await sendFile(tok, chat, "document", r.data, "pages.pdf", "application/pdf", `خلصت! ✅ ${r.count} صفحة من ${r.total}` + FOOTER);
      await delS(env, key, uid);
    } else if (key === "qr") {
      const png = await makeQrPng(payload);
      await sendFile(tok, chat, "photo", png, "qr.png", "image/png", "QR كود جاهز ✅" + FOOTER);
    }
  } catch (e) {
    console.log("run fail", key, e.message);
    const msg = e.message === "img2pdf unsupported" ? "الصور لازم تكون JPG أو PNG. حوّل الصورة لـ JPG وابعت تاني."
      : e.message === "toolarge" ? "الصور كبيرة أوي مع بعض (أكتر من 45 ميجا). ابعت أقل في المرة."
      : e.message === "qrlong" ? "النص طويل على QR. قصّره شوية."
      : e.message === "pages" || e.message.includes("split") || e.message.includes("400") ? "أرقام الصفحات مش مظبوطة. اكتب مثلاً 1-3 أو 2,5 أو «كل»."
      : T.fail;
    await say(tok, chat, msg);
  }
}

const imgId = (m) => m.photo?.length ? m.photo[m.photo.length - 1].file_id : /^image\//.test(m.document?.mime_type || "") && !/webp|gif/.test(m.document.mime_type) ? m.document.file_id : null;
const pdfId = (m) => (m.document?.mime_type === "application/pdf" ? m.document.file_id : null);

// The PDF bot: images->PDF, merge, split and QR behind one menu, no extra bots.
async function onTool(env, tok, u) {
  const b = BOTS.img2pdf;
  if (u.callback_query) {
    const cb = u.callback_query, chat = cb.message.chat.id, uid = cb.from.id;
    await tg(tok, "answerCallbackQuery", { callback_query_id: cb.id });
    if (cb.data === "done") {
      if (!(await isMember(env, tok, uid))) return say(tok, chat, T.notJoined);
      await env.SUBS.put(`tb:fb:img2pdf:${uid}`, "1");
      return say(tok, chat, T.ready(b) + FOOTER, { reply_markup: MENU });
    }
    if (cb.data === "menu") return say(tok, chat, T.ready(b), { reply_markup: MENU });
    if (cb.data.startsWith("mode:")) {
      if (!(await allowed(env, "img2pdf", tok, uid, chat))) return;
      const mode = cb.data.slice(5);
      const st = (await getS(env, "img2pdf", uid)) || {};
      st.mode = mode; st.files = []; delete st.file;
      await putS(env, "img2pdf", uid, st);
      const kb = mode === "merge" ? { inline_keyboard: [[{ text: "ادمج 📎", callback_data: "make" }]] }
        : mode === "pdf" ? { inline_keyboard: [[{ text: "اعمل PDF 📄", callback_data: "make" }]] } : MENU;
      return say(tok, chat, MODE_TEXT[mode] + FOOTER, { reply_markup: kb });
    }
    if (cb.data === "make") {
      if (!(await allowed(env, "img2pdf", tok, uid, chat))) return;
      const st = (await getS(env, "img2pdf", uid)) || {};
      const mode = st.mode || "pdf", files = st.files || [];
      if (mode === "merge") {
        if (files.length < 2) return say(tok, chat, "ابعت ملفين PDF على الأقل.");
        await delS(env, "img2pdf", uid);
        return run(env, "merge", tok, chat, uid, "files", files);
      }
      if (!files.length) return say(tok, chat, "ابعت الصور الأول.");
      await delS(env, "img2pdf", uid);
      return run(env, "img2pdf", tok, chat, uid, "files", files);
    }
    return;
  }
  const m = u.message; if (!m || m.chat.type !== "private") return;
  const chat = m.chat.id, uid = m.from.id, text = (m.text || "").trim();
  await env.SUBS.put(`tb:u:img2pdf:${uid}`, String(Date.now()));
  if (text.startsWith("/start") || text.startsWith("/help")) {
    if (await allowed(env, "img2pdf", tok, uid, chat)) await say(tok, chat, T.ready(b) + FOOTER, { reply_markup: MENU });
    return;
  }
  if (!(await allowed(env, "img2pdf", tok, uid, chat))) return;
  const st = (await getS(env, "img2pdf", uid)) || {};
  const mode = st.mode || "pdf";
  if (text) {
    if (mode === "qr") { await delS(env, "img2pdf", uid); return run(env, "qr", tok, chat, uid, "text", text); }
    if (mode === "split" && st.file) { const f = st.file; await delS(env, "img2pdf", uid); return run(env, "split", tok, chat, uid, "split", { file: f, pages: text }); }
    return say(tok, chat, "اختار الأداة الأول من القائمة 👇", { reply_markup: MENU });
  }
  if (mode === "merge") {
    const id = pdfId(m); if (!id) return say(tok, chat, "ابعت ملفات PDF (Document).");
    st.files = st.files || [];
    if (st.files.length >= 10) return say(tok, chat, "وصلت للحد الأقصى (10). دوس «ادمج».");
    st.files.push(id); await putS(env, "img2pdf", uid, st);
    return say(tok, chat, `استلمت ${st.files.length} ملف ✅\nابعت تاني أو دوس «ادمج».`, { reply_markup: { inline_keyboard: [[{ text: "ادمج 📎", callback_data: "make" }]] } });
  }
  if (mode === "split") {
    const id = pdfId(m); if (!id) return say(tok, chat, "ابعت ملف PDF (Document).");
    st.file = id; st.files = []; await putS(env, "img2pdf", uid, st);
    return say(tok, chat, "استلمت الملف ✅\nاكتب أرقام الصفحات (مثال: 1-3 أو 2,5) أو «كل» لكل صفحة في ملف.");
  }
  if (mode === "qr") return say(tok, chat, "ابعت أي رابط أو نص وأنا أعملهولك QR.");
  const id = imgId(m); if (!id) return say(tok, chat, "ابعت صور (Photo أو Document).");
  st.files = st.files || [];
  if (st.files.length >= 12) return say(tok, chat, "وصلت للحد الأقصى (12). دوس «اعمل PDF».");
  st.files.push(id); await putS(env, "img2pdf", uid, st);
  return say(tok, chat, `استلمت ${st.files.length} صورة ✅\nابعت تاني أو دوس «اعمل PDF».`, { reply_markup: { inline_keyboard: [[{ text: "اعمل PDF 📄", callback_data: "make" }]] } });
}

async function onUpdate(env, key, tok, u) {
  if (key === "img2pdf") return onTool(env, tok, u);
  const b = BOTS[key];
  if (u.callback_query) {
    const cb = u.callback_query, chat = cb.message.chat.id, uid = cb.from.id;
    await tg(tok, "answerCallbackQuery", { callback_query_id: cb.id });
    if (cb.data === "done") {
      if (!(await isMember(env, tok, uid))) return say(tok, chat, T.notJoined);
      await env.SUBS.put(`tb:fb:${key}:${uid}`, "1"); // Facebook follow cannot be verified by Telegram; trusted on press
      return say(tok, chat, T.ready(b) + FOOTER);
    }
    if (cb.data === "make") {
      if (!(await allowed(env, key, tok, uid, chat))) return;
      const s = await getS(env, key, uid);
      if (!s.files?.length) return say(tok, chat, T.wrong(b));
      if (key === "merge" && s.files.length < 2) return say(tok, chat, "ابعت ملفين PDF على الأقل.");
      return run(env, key, tok, chat, uid, "files", s.files);
    }
    return;
  }
  const m = u.message; if (!m || m.chat.type !== "private") return;
  const chat = m.chat.id, uid = m.from.id, text = (m.text || "").trim();
  await env.SUBS.put(`tb:u:${key}:${uid}`, String(Date.now()));
  if (text.startsWith("/start") || text.startsWith("/help")) {
    if (await allowed(env, key, tok, uid, chat)) await say(tok, chat, T.ready(b) + FOOTER, { reply_markup: OTHER_MENU });
    return;
  }
  if (!(await allowed(env, key, tok, uid, chat))) return;
  if (b.want === "text") { if (text) return run(env, key, tok, chat, uid, "text", text); return say(tok, chat, T.wrong(b)); }
  if (key === "removebg" || key === "ocr" || key === "compress") {
    const id = imgId(m); if (!id) return say(tok, chat, T.wrong(b)); return run(env, key, tok, chat, uid, "img", id);
  }
  if (key === "img2pdf" || key === "merge") {
    const id = key === "merge" ? pdfId(m) : imgId(m); if (!id) return say(tok, chat, T.wrong(b));
    const s = await getS(env, key, uid); s.files = s.files || []; const max = key === "merge" ? 10 : 12;
    if (s.files.length >= max) return say(tok, chat, `وصلت للحد الأقصى (${max}). دوس الزرار تحت.`);
    s.files.push(id); await putS(env, key, uid, s);
    return say(tok, chat, `استلمت ${s.files.length} ${key === "merge" ? "ملف" : "صورة"} ✅\nابعت تاني أو دوس الزرار.`, { reply_markup: { inline_keyboard: [[{ text: key === "merge" ? "ادمج 📎" : "اعمل PDF 📄", callback_data: "make" }]] } });
  }
  if (key === "split") {
    const id = pdfId(m);
    if (id) { await putS(env, key, uid, { file: id }); return say(tok, chat, "استلمت الملف ✅\nاكتب أرقام الصفحات (مثال: 1-3 أو 2,5) أو «كل» لكل صفحة في ملف."); }
    const s = await getS(env, key, uid);
    if (s.file && text) return run(env, key, tok, chat, uid, "split", { file: s.file, pages: text });
    return say(tok, chat, T.wrong(b));
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url); const parts = url.pathname.split("/").filter(Boolean);
    if (url.pathname === "/health") return J({ ok: true, bots: Object.keys(BOTS) });
    if (req.method === "POST" && parts[0] === "mergeprobe" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const files = [];
      for (const f of form.getAll("files")) if (f && typeof f !== "string") files.push(new Uint8Array(await f.arrayBuffer()));
      if (files.length < 2) return new Response("need 2+", { status: 400 });
      const t0 = Date.now();
      try { const out = await mergePdfs(files); return new Response(out, { headers: { "content-type": "application/pdf", "x-in": String(files.length), "x-ms": String(Date.now() - t0) } }); }
      catch (e) { return new Response("err: " + e.message, { status: 500 }); }
    }
    if (req.method === "POST" && parts[0] === "splitprobe" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const f = form.get("file"), spec = form.get("pages") || "all";
      if (!f || typeof f === "string") return new Response("no file", { status: 400 });
      const t0 = Date.now();
      try {
        const r = await splitPdf(new Uint8Array(await f.arrayBuffer()), String(spec));
        return new Response(r.data, { headers: { "content-type": r.mode === "zip" ? "application/zip" : "application/pdf", "x-count": String(r.count), "x-total": String(r.total), "x-mode": r.mode, "x-ms": String(Date.now() - t0) } });
      } catch (e) { return new Response("err: " + e.message, { status: 500 }); }
    }
    if (req.method === "POST" && parts[0] === "qrprobe" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const text = String(form.get("text") || "");
      if (!text) return new Response("no text", { status: 400 });
      const t0 = Date.now();
      const png = await makeQrPng(text);
      return new Response(png, { headers: { "content-type": "image/png", "x-ms": String(Date.now() - t0), "x-size": String(png.length) } });
    }
    // OCR probe (guarded by the HOOK secret): try a Workers AI vision model on a real image.
    if (req.method === "POST" && parts[0] === "ocrprobe" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const f = form.get("file");
      const model = form.get("model") || "@cf/meta/llama-3.2-11b-vision-instruct";
      const prompt = form.get("prompt") || "استخرج كل النص الموجود في الصورة حرفياً كما هو، سطراً بسطر، بدون أي تعليق أو إضافة.";
      if (!f || typeof f === "string") return new Response("no file", { status: 400 });
      const bytes = new Uint8Array(await f.arrayBuffer());
      const style = form.get("style") || "bytes";
      const mime = form.get("mime") || "image/png";
      const t0 = Date.now();
      const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s); };
      const img = style === "dataurl"
        ? { type: "image_url", image_url: { url: `data:${mime};base64,${b64(bytes)}` } }
        : { type: "image", image: [...bytes] };
      try {
        const r = await env.AI.run(model, {
          messages: [{ role: "user", content: [{ type: "text", text: prompt }, img] }],
          max_tokens: 1024,
        });
        return J({ model, ms: Date.now() - t0, bytes: bytes.length, out: (r.response || r.description || JSON.stringify(r)).slice(0, 4000), neurons: r.usage?.neurons });
      } catch (e) { return J({ model, ms: Date.now() - t0, error: String(e.message || e).slice(0, 500) }); }
    }
    // Capability probe (guarded by the HOOK secret): what image/AI primitives this runtime has.
    if (req.method === "POST" && parts[0] === "probe" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const out = { offscreen: typeof OffscreenCanvas, bitmap: typeof createImageBitmap, ai: !!env.AI };
      const f = form.get("file");
      if (f && typeof f !== "string") {
        const bytes = new Uint8Array(await f.arrayBuffer());
        out.inBytes = bytes.length;
        try {
          const bmp = await createImageBitmap(new Blob([bytes]));
          out.dim = [bmp.width, bmp.height];
          const max = 1600, scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
          const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
          const canvas = new OffscreenCanvas(w, h);
          canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
          for (const q of [0.8, 0.7, 0.6]) {
            try { out["jpeg" + q] = (await canvas.convertToBlob({ type: "image/jpeg", quality: q })).size; }
            catch (e) { out["jpeg" + q] = "err " + e.message; }
          }
          try { out.webp = (await canvas.convertToBlob({ type: "image/webp", quality: 0.7 })).size; } catch (e) { out.webp = "err " + e.message; }
        } catch (e) { out.bitmapErr = e.message; }
      }
      if (form.get("ai")) {
        try { const r = await env.AI.run("@cf/meta/llama-3.2-3b-instruct", { messages: [{ role: "user", content: "reply with the single word: ok" }], max_tokens: 8 }); out.aiRun = r; }
        catch (e) { out.aiRun = "err " + e.message; }
      }
      return J(out);
    }
    // Internal self-test for the in-worker PDF builder (guarded by the HOOK secret). No Telegram, no cost.
    if (req.method === "POST" && parts[0] === "selftest" && parts[1] === env.HOOK) {
      const form = await req.formData();
      const files = [];
      for (const f of form.getAll("files")) if (f && typeof f !== "string") files.push(new Uint8Array(await f.arrayBuffer()));
      if (!files.length) return new Response("no files", { status: 400 });
      try { return new Response(await buildImagePdf(files), { headers: { "content-type": "application/pdf" } }); }
      catch (e) { return new Response("err: " + e.message, { status: 500 }); }
    }
    if (req.method === "POST" && parts[0] === "h" && parts[2] === env.HOOK) {
      const key = parts[1]; const toks = JSON.parse(env.TOKENS); const tok = toks[key];
      if (!tok || !BOTS[key]) return new Response("no", { status: 404 });
      const upd = await req.json();
      ctx.waitUntil(onUpdate(env, key, tok, upd).catch((e) => console.log("err", key, e.message)));
      return J({ ok: true });
    }
    return new Response("TD tools", { status: 200 });
  },
};
