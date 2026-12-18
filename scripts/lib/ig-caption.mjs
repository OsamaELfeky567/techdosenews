// Instagram caption builder for TD Arabi (owner format, 7 Dec 2026).
// Four parts, in this order:
//   1. a first line people can find by searching (the news keyword, plus the English brand name)
//   2. one or two lines of real detail from the story, no filler
//   3. one practical benefit for the reader
//   4. a send line
// Then exactly five hashtags: three fixed, the brand (or the section), and the channel tag.

const BRANDS = [
  [/\bgta\s*6\b|grand theft auto|جي\s*تي\s*إيه|قراند/i, 'GTA 6', '#GTA6'],
  [/rockstar|روكستار/i, 'Rockstar', '#Rockstar'],
  [/iphone|آيفون|ايفون/i, 'iPhone', '#iPhone'],
  [/\bapple\b|أبل|ابل/i, 'Apple', '#Apple'],
  [/samsung|سامسونج|galaxy|جالكسي/i, 'Samsung', '#Samsung'],
  [/openai|أوبن\s*إيه\s*آي|chatgpt|شات\s*جي\s*بي\s*تي/i, 'OpenAI', '#OpenAI'],
  [/google|جوجل|gemini|جيميني/i, 'Google', '#Google'],
  [/microsoft|مايكروسوفت|copilot/i, 'Microsoft', '#Microsoft'],
  [/nvidia|إنفيديا|انفيديا/i, 'NVIDIA', '#NVIDIA'],
  [/meta\b|ميتا|instagram|إنستجرام|انستجرام/i, 'Meta', '#Meta'],
  [/sony|سوني|playstation|بلايستيشن/i, 'PlayStation', '#PlayStation'],
  [/xiaomi|شاومي|redmi|ريدمي/i, 'Xiaomi', '#Xiaomi'],
  [/huawei|هواوي/i, 'Huawei', '#Huawei'],
  [/oneplus|ون\s*بلس/i, 'OnePlus', '#OnePlus'],
  [/oppo|أوبو|اوبو/i, 'OPPO', '#OPPO'],
  [/vivo|فيفو/i, 'vivo', '#vivo'],
  [/tesla|تسلا/i, 'Tesla', '#Tesla'],
  [/amazon|أمازون|امازون/i, 'Amazon', '#Amazon'],
  [/youtube|يوتيوب/i, 'YouTube', '#YouTube'],
  [/whatsapp|واتس\s*اب/i, 'WhatsApp', '#WhatsApp'],
  [/telegram|تليجرام|تيليجرام/i, 'Telegram', '#Telegram'],
  [/intel|إنتل|انتل/i, 'Intel', '#Intel'],
  [/\bamd\b|إيه\s*إم\s*دي/i, 'AMD', '#AMD'],
  [/qualcomm|كوالكوم|snapdragon|سنابدراجون/i, 'Qualcomm', '#Snapdragon'],
  [/netflix|نتفليكس/i, 'Netflix', '#Netflix'],
];

const SECTION_TAG = [
  [/لعبة|ألعاب|gaming/i, '#ألعاب'],
  [/هاتف|هواتف|موبايل/i, '#هواتف'],
  [/أمن|سيبراني/i, '#أمن_سيبراني'],
  [/سيارات|كهربائية/i, '#سيارات'],
  [/شركات/i, '#شركات'],
];

const BENEFIT = [
  [/أسعار|سعر|خصم|تخفيض/i, 'الأرقام دي بتفرق لو ناوي تشتري قريب، قارنها قبل ما تدفع.'],
  [/لعبة|ألعاب|gaming|gta|playstation|xbox|switch/i, 'لو بتلعب اللعبة، التفاصيل دي هتفرق معاك في اللعب نفسه.'],
  [/سماعة|سماعات|إيربودز|ايربودز|بطارية|شحن/i, 'ده بيفرق في الاستخدام اليومي: الصوت والبطارية ووقت الشحن.'],
  [/هاتف|هواتف|موبايل|iphone|samsung|xiaomi|شاومي|سامسونج|آيفون/i, 'لو ناوي تجيب هاتف قريب، خلّي الفرق ده في الحسبان.'],
  [/ذكاء|AI|chatgpt|gemini|copilot/i, 'لو بتستخدم أدوات الذكاء الاصطناعي في شغلك، التغيير ده هيوصلك قريب.'],
  [/أمن|سيبراني|اختراق|بيانات/i, 'راجع إعدادات الأمان في حساباتك، التغيير ده بيمس حمايتها.'],
  [/سيارات|كهربائية|tesla|تسلا/i, 'لو بتفكر في عربية كهربائية، الأرقام دي تهمك.'],
  [/شركات|استحواذ|صفقة/i, 'ده بيأثر على الخدمة اللي بتستخدمها وسعرها.'],
];

const FIXED_TAGS = ['#أخبار_التقنية', '#تقنية', '#ذكاء_اصطناعي'];
const SEND_LINE = {
  video: 'ابعت الفيديو لصاحبك اللي متابع الخبر ده',
  post: 'ابعت البوست لصاحبك اللي متابع الخبر ده',
};

const brandOf = text => {
  const hit = BRANDS.find(([re]) => re.test(text));
  return hit ? { en: hit[1], tag: hit[2] } : null;
};

const sectionTagOf = section => {
  const hit = SECTION_TAG.find(([re]) => re.test(String(section || '')));
  return hit ? hit[1] : '';
};

const benefitOf = text => {
  const hit = BENEFIT.find(([re]) => re.test(String(text || '')));
  return hit ? hit[1] : 'دي معلومة تفيدك عمليًا لو متابع الموضوع.';
};

// one or two whole sentences, never a clause cut in the middle
const sentences = (s, max) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const parts = t.match(/[^.!؟?]+[.!؟?]?/g) || [t];
  let out = '';
  for (const part of parts) {
    const next = (out + part).trim();
    if (next.length > max && out) break;
    out = next;
    if (out.length >= max * 0.55) break;
  }
  out = out.trim();
  return out.length > max ? clip(out, max) : out;
};

const clip = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  const sp = cut.lastIndexOf(' ');
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[،,.\s]+$/, '') + '…';
};

// story: { title, desc, section }; opts: { kind: 'video'|'post', others: how many more stories ride along }
const SITE_LINE = 'td-arabi.com — الخبر كامل بالرابط في البايو';

export function buildCaption(story, opts = {}) {
  const kind = opts.kind === 'post' ? 'post' : 'video';
  const others = Math.max(0, Number(opts.others) || 0);
  const full = `${(story && story.title) || ''} ${(story && story.desc) || ''} ${(story && story.section) || ''}`;
  const brand = brandOf(full);
  const rawTitle = String((story && story.title) || '').replace(/\s+/g, ' ').trim();
  const social = String((story && story.social_title) || '').replace(/\s+/g, ' ').trim();
  // Known name first (owner, 7 Dec 2026): never open with the function, open with the name people know.
  const GENERIC = /^(?:شركة|منصة|مطور|مطوّر|مصنع|مصنّع|موقع|تطبيق|خدمة|باحثون|فريق|مجموعة|استوديو|مطورو)\s/;
  let title = social || rawTitle;
  if (!social && brand && GENERIC.test(rawTitle)) title = `${brand.en}: ${rawTitle}`;
  const latinBrand = brand && !new RegExp(brand.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(title);
  const suffix = latinBrand ? ` | ${brand.en}` : '';
  const head = clip(title, Math.max(60, 125 - suffix.length)) + suffix;
  const detail = sentences(story && story.desc, 220)
    || 'التفاصيل كاملة على td-arabi.com (الرابط في البايو).';
  const saves = String((story && story.saves) || '').replace(/\s+/g, ' ').trim();
  const benefit = benefitOf(full)
    + (others ? ` وفيه ${others} أخبار تانية ${kind === 'post' ? 'في الشرائح' : 'في الفيديو'}.` : '');
  let fifth = (brand && brand.tag) || sectionTagOf(story && story.section);
  if (!fifth || FIXED_TAGS.includes(fifth)) fifth = '#أخبار_اليوم';
  const tags = [...FIXED_TAGS, fifth, '#TD_بالعربي'];
  // The saving line sits right before the send line, which is where the link would go.
  // Fixed site line right after the headline (owner via main, 18 Dec 2026): the reader sees where the
  // full story lives before anything else, and the rest of the caption is unchanged.
  return [head, SITE_LINE, detail, benefit, saves, SEND_LINE[kind], '', tags.join(' ')].filter(l => l !== '').join('\n');
}

export function hashtagsOf(caption) {
  return String(caption || '').split('\n').filter(l => /^#/.test(l.trim())).join(' ').trim().split(/\s+/).filter(Boolean);
}
