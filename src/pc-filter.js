import { computeTotal } from './pricing.js';

const APPLE = /\bapple\b|\bimac\b|\bmac\s?(?:mini|studio|pro)\b|\bmacbook\b/i;
const OFFICE = /thinkcentre|thinkstation|elitedesk|prodesk|optiplex|\bworkstation\b|arbeidsstasjon|intel\s?nuc|\bnuc\b|gmktec|beelink|minisforum|\bxeon\b|\bquadro\b/i;
const OEM = /\bhp\s*(?:omen|pavilion|victus)\b|\bomen\b|\bvictus\b|\bmsi\s*(?:mag\s*)?infinite\b|\bacer\s*(?:predator|nitro)\b|\bpredator\b|\blenovo\s*(?:legion|loq)\b|\blegion\b|\bloq\b|\bdell\b|\balienware\b/i;
const NOT_FOR_SALE = /[øo]nskes\s*kj[øo]pt|\bkj[øo]pes\b|\butleie\b|\bdefekt\w*\b|[øo]delag\w*|\breservedeler\b|\brepobjekt\b/i;
const MISSING_COMPONENT = /(?:\b(?:uten|mangler|without|no)\s+(?:[\w/+&-]+\s+){0,3}?(?:ram|minne|memory|ssd|harddisk|hard\s*disk|lagring|storage|cpu|prosessor|processor)\b)|(?:(?:^|[^\p{L}\p{N}_])без\s+(?:[\w/+&-]+\s+){0,2}(?:озу|оперативной\s+памяти|ssd|накопителя|процессора)(?=$|[^\p{L}\p{N}_]))/iu;
const PARTS = /skjermkort|graphics\s*card|videokort|\bgpu\b|\bmonitor\b|\bskjerm\b|\bkabinett\b|\bpc\s*case\b|\bhovedkort\b|\bmotherboard\b|\bprosessor\b|\bcpu\b|\bram\b|\bssd\b|\bstr[øo]mforsyning\b|\bpsu\b/i;
const PC_WORD = /\bpc\b|datamaskin|stasjon[æa]r|station[æa]r|gaming\s*(?:pc|computer)|desktop\s*(?:pc|computer)|komplett/i;
const INTEL = /\bintel\b|\bcore\s*i[3579][-\s]?\d|\b\d{4,5}\s*(?:k|kf|f)\b/i;
const AM4 = /\bam4\b|\bryzen\s*(?:[3579]\s*)?[1-5]\d{3}[a-z0-9]*\b/i;
const CPU_RE = /\bryzen\s*(?:[3579]\s*)?([789]\d{3}(?:\s*x3d|\s*x|\s*g)?)\b/i;
const AM4_CPU_RE = /\bryzen\s*(?:[3579]\s*)?(5600x?|5700x3d|5700x|5800x3d|5800x|5900x|5950x)\b/i;
const VALUE_AMD_CPU_RE = /\bryzen\s*(?:[3579]\s*)?([35]\d{3}[a-z0-9]*)\b/i;
const INTEL_CPU_RE = /\b(?:intel\s*)?(?:core\s*)?(i[579])[-\s]*(\d{5})(k|kf|f|t)?\b/i;
const GPU_RE = /\b(rtx|gtx)\s*(\d{3,4})(?:\s*(ti|super))?(?:\s*(ti|super))?\b|\b(?:radeon\s*)?rx\s*(\d{4})(?:\s*(xtx|xt))?\b/i;
const ARC_GPU_RE = /\b(?:intel\s*)?arc\s+(b\d{3})\b/i;

function compact(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function reject(pass, reason, extra = {}) {
  return { pass, reason, ...extra };
}

function isPartsOnly(title) {
  return PARTS.test(title) && !PC_WORD.test(title);
}

function extractCpu(text) {
  const m = CPU_RE.exec(text);
  if (!m) return null;
  return compact(m[0]).replace(/\s+(x3d|x|g)\b/i, (_, suffix) => suffix.toUpperCase());
}

function extractBudgetCpu(text) {
  const am4 = AM4_CPU_RE.exec(text);
  if (am4) return { name: compact(am4[0]).replace(/\s+(x3d|x)\b/i, (_, s) => s.toUpperCase()), intel1314Check: false, tier: 'BEST_IN_BUDGET' };

  const intel = INTEL_CPU_RE.exec(text);
  if (intel) {
    const series = intel[1].toLowerCase();
    const model = Number(intel[2]);
    const generation = Math.floor(model / 1000);
    if (generation < 10 || (series === 'i5' && generation === 10 && model < 10400) || (series === 'i5' && generation === 12 && model < 12400)) return null;
    return {
      name: compact(intel[0]).replace(/[-\s]+/g, ' ').replace(/\b(i[579])\s+(\d{5})\s*(k|kf|f|t)?\b/i, (_, s, n, suffix) => `${s.toUpperCase()}-${n}${suffix ? suffix.toUpperCase() : ''}`),
      intel1314Check: (generation === 13 || generation === 14) && (series === 'i7' || series === 'i9'),
      tier: generation >= 12 ? 'BEST_IN_BUDGET' : 'VALUE',
    };
  }

  const valueAmd = VALUE_AMD_CPU_RE.exec(text);
  if (!valueAmd) return null;
  return { name: compact(valueAmd[0]).toUpperCase(), intel1314Check: false, tier: 'VALUE' };
}

function extractGpu(text) {
  const m = GPU_RE.exec(text);
  if (!m) {
    const arc = ARC_GPU_RE.exec(text);
    if (!arc) return null;
    return { name: compact(arc[0]).toUpperCase(), index: arc.index, end: arc.index + arc[0].length, arc: true, model: arc[1].toUpperCase() };
  }
  return {
    name: compact(m[0]).toUpperCase().replace(/\s+/g, ' '),
    index: m.index,
    end: m.index + m[0].length,
    nvidia: m[1]?.toUpperCase() || null,
    model: m[2] || m[5] || '',
    amd: Boolean(m[5]),
    arc: false,
    suffix: m[3] || m[4] || m[6] || '',
  };
}

function hasVramNear(text, gpu, size) {
  const near = text
    .slice(Math.max(0, gpu.index - 12), Math.min(text.length, gpu.end + 24))
    .replace(/\b[124]\s*[x×]\s*\d+\s*gb\b/gi, '')
    .replace(/\b\d+\s*gb\s*(?:ram|ddr[45]|minne)\b/gi, '');
  return new RegExp(`\\b${size}\\s*gb\\b`, 'i').test(near);
}

function isAiReady(text, gpu) {
  if (gpu.nvidia !== 'RTX') return false;
  const suffix = (gpu.suffix || '').toLowerCase();
  if (gpu.model === '3090') return suffix === '';
  return /^(?:4060|5060)$/.test(gpu.model) && suffix === 'ti' && hasVramNear(text, gpu, 16);
}

const ALLOWED_AMD_GPUS = new Set([
  '6700 XT', '6750 XT', '6800', '6800 XT', '6900 XT', '6950 XT',
  '7700 XT', '7800 XT', '7900 XT', '7900 XTX',
  '9060 XT', '9070', '9070 XT',
]);

/** Единая планка производительности для всех тиров: не слабее RTX 3060 Ti. */
function gpuRejection(gpu) {
  if (!gpu) return 'GPU_MISSING';
  if (gpu.arc) return /^(?:B570|B580)$/.test(gpu.model) ? null : 'GPU_BELOW_3060_TI';
  if (gpu.amd) {
    const key = `${gpu.model} ${gpu.suffix || ''}`.trim().toUpperCase();
    return ALLOWED_AMD_GPUS.has(key) ? null : 'GPU_BELOW_3060_TI';
  }
  if (gpu.nvidia !== 'RTX') return 'GPU_BELOW_3060_TI';

  const model = Number(gpu.model);
  const suffix = (gpu.suffix || '').toLowerCase();
  if (gpu.model === '2080' && suffix === 'ti') return null;
  if (gpu.model === '3060' && suffix === 'ti') return null;
  if (/^(?:3070|3080|3090)$/.test(gpu.model) && (suffix === '' || suffix === 'ti')) return null;
  if (/^40\d\d$/.test(gpu.model) && model >= 4060) return null;
  if (/^50\d\d$/.test(gpu.model) && model >= 5060) return null;
  return 'GPU_BELOW_3060_TI';
}

/** Извлечь RAM, не путая системную память с VRAM видеокарты. */
function extractRam(text) {
  const gpuWithVram = new RegExp(`(?:${GPU_RE.source})\\s*(?:8|12|16|24)\\s*gb`, 'i');
  let cleaned = text.replace(gpuWithVram, ' ').replace(GPU_RE, ' ').replace(new RegExp(`${ARC_GPU_RE.source}\\s*(?:8|12|16|24)\\s*gb`, 'i'), ' ');
  const kits = [];
  const kitRe = /\b([124])\s*[x×]\s*(8|16|32)\s*gb\b/gi;
  let m;
  while ((m = kitRe.exec(cleaned)) !== null) kits.push({ sticks: Number(m[1]), each: Number(m[2]), raw: m[0] });
  const kitText = kits.map((k) => k.raw).join(', ');
  cleaned = cleaned.replace(kitRe, ' ');
  const totalMatch = /\b(8|16|24|32|48|64|96|128)\s*gb(?:\s*(?:ram|ddr[45]|minne))?\b/i.exec(cleaned);
  const total = kits.length > 0 ? kits[0].sticks * kits[0].each : totalMatch ? Number(totalMatch[1]) : null;
  const unknown = kits.length === 0 && !totalMatch;
  const ddr5 = !/\bddr4\b/i.test(text) && (/\bddr5\b/i.test(text) || Boolean(CPU_RE.exec(text))); // AM5 физически использует DDR5
  return { unknown, total, kits, kitText, ddr5, raw: totalMatch?.[0] || kitText || null };
}

function ramRejection(ram, allow16 = false) {
  if (!ram.ddr5 || /\bddr4\b/i.test(ram.kitText || '')) return 'RAM_NOT_DDR5';
  if (ram.kits.some((k) => k.sticks === 4 || k.sticks === 1 || k.each === 8)) return 'RAM_BAD_CONFIGURATION';
  if (ram.total === 16) return allow16 ? null : 'RAM_BELOW_32';
  if (ram.total !== 32 && ram.total !== 64) return 'RAM_NOT_32_64GB';
  if (ram.kits.length > 0 && !((ram.kits[0].sticks === 2 && ram.kits[0].each === 16) || (ram.kits[0].sticks === 2 && ram.kits[0].each === 32))) return 'RAM_BAD_CONFIGURATION';
  return null;
}

function isTop16Cpu(cpu) {
  if (/\bryzen\s*(?:[3579]\s*)?(?:5800x3d|5800x|5900x|5950x|7700|7800x3d|9700x|9800x3d)\b/i.test(cpu || '')) return true;
  const intel = /\bi([79])[-\s]*(\d{5})(?:k|kf|f|t)?\b/i.exec(cpu || '');
  return Boolean(intel) && Math.floor(Number(intel[2]) / 1000) >= 12;
}

function isTop16Gpu(text, gpu) {
  const model = Number(gpu.model);
  const suffix = (gpu.suffix || '').toLowerCase();
  if (gpu.nvidia === 'RTX') {
    if (/^(?:3080|3090)$/.test(gpu.model) && (suffix === '' || suffix === 'ti')) return true;
    if (/^40\d\d$/.test(gpu.model) && model >= 4070) return true;
    if (/^50\d\d$/.test(gpu.model) && model >= 5070) return true;
    return gpu.model === '5060' && suffix === 'ti' && hasVramNear(text, gpu, 16);
  }
  if (gpu.amd) return /^(?:7800\s*xt|7900\s*xt|7900\s*xtx|9070|9070\s*xt)$/i.test(`${gpu.model} ${gpu.suffix || ''}`.trim());
  return false;
}

function extractSsd(text) {
  const capacity = '([124](?:[.,]\\d+)?|128|256|512|1000|2000)';
  const m = new RegExp(`\\b${capacity}\\s*(tb|gb)\\b[^.\\n]{0,20}\\b(?:nvme|ssd|m\\.2)\\b|\\b(?:nvme|ssd|m\\.2)\\b[^.\\n]{0,20}\\b${capacity}\\s*(tb|gb)\\b`, 'i').exec(text);
  if (!m) return null;
  return `${m[1] || m[3]} ${(m[2] || m[4]).toUpperCase()} SSD`;
}

function isTopTier(cpu, gpu) {
  const cpuTop = /\b(?:7800|9800)\s*x3d\b/i.test(cpu || '');
  const gpuName = (gpu?.name || '').replace(/\s+/g, ' ');
  const gpuTop = /\bRTX\s*(?:4070\s*TI(?:\s*SUPER)?|4080|5070\s*TI)\b/i.test(gpuName) || /\bRX\s*(?:7900\s*XTX?|9070\s*XT)\b/i.test(gpuName);
  return cpuTop || gpuTop;
}

export function pcPrefilter(lot, cfg) {
  const title = lot.title || '';
  if (/\bsolgt\b/i.test(title)) return reject(false, 'STATUS_SOLGT');
  if (/\breservert\b/i.test(title)) return reject(false, 'STATUS_RESERVERT');
  if (NOT_FOR_SALE.test(title)) return reject(false, 'NOT_FOR_SALE_OR_BROKEN');
  if (/\bbytte\b/i.test(title)) return reject(false, 'EXCHANGE');
  if (APPLE.test(title)) return reject(false, 'APPLE');
  if (OEM.test(title)) return reject(false, 'OEM_BANNED');
  if (OFFICE.test(title)) return reject(false, 'OFFICE_PC');
  if (isPartsOnly(title)) return reject(false, 'PARTS_ONLY');
  if (!Number.isFinite(lot.price)) return reject(false, 'NO_PRICE');
  if (lot.price > cfg.finnMaxPrice) return reject(false, 'PRICE_ABOVE_16000');
  return reject(true, 'PASS');
}

export function pcPostfilter(ad, lot, cfg) {
  const text = `${ad.title || ''}\n${ad.description || ''}`.replace(/\u00a0/g, ' ');
  if (!text.trim()) return reject(false, 'EMPTY_DESCRIPTION');
  if (/\bsolgt\b/i.test(ad.title || '') || /\breservert\b/i.test(ad.title || '')) return reject(false, 'STATUS_NOT_ACTIVE');
  if (NOT_FOR_SALE.test(text)) return reject(false, 'NOT_FOR_SALE_OR_BROKEN');
  if (APPLE.test(text)) return reject(false, 'APPLE');
  if (OEM.test(text)) return reject(false, 'OEM_BANNED');
  if (OFFICE.test(text)) return reject(false, 'OFFICE_PC');
  if (isPartsOnly(ad.title || lot.title || '')) return reject(false, 'PARTS_ONLY');

  if (MISSING_COMPONENT.test(text)) return reject(false, 'MISSING_COMPONENT');

  const am5Cpu = extractCpu(text);
  if (am5Cpu && (INTEL.test(text) || AM4.test(text))) return reject(false, 'CPU_NOT_AM5');
  const budgetCpu = am5Cpu ? null : extractBudgetCpu(text);
  if (!am5Cpu && !budgetCpu && (INTEL.test(text) || AM4.test(text))) return reject(false, 'CPU_NOT_AM5');
  if (!am5Cpu && cfg.am5Only) return reject(false, 'CPU_NOT_AM5');
  // Неизвестный CPU не повышаем до AM5/BEST: применяем консервативный лимит VALUE.
  const tier = am5Cpu ? 'AM5' : budgetCpu?.tier || 'VALUE';
  const cpuCheck = !am5Cpu && !budgetCpu;
  const cpu = am5Cpu || budgetCpu?.name || '[?]';

  const gpu = extractGpu(text);
  const gpuReason = gpuRejection(gpu);
  if (gpuReason) return reject(false, gpuReason);

  const ram = extractRam(text);
  const ssd = extractSsd(text);
  const upgradeRam = !ram.unknown && ram.total === 16 && !cpuCheck && Boolean(ssd) && isTop16Cpu(cpu) && isTop16Gpu(text, gpu);
  if (!ram.unknown && ram.total < 32 && !upgradeRam) return reject(false, 'RAM_BELOW_32');
  if (!ram.unknown && tier === 'AM5') {
    const ramReason = ramRejection(ram, upgradeRam);
    if (ramReason) return reject(false, ramReason);
  }

  const price = ad.price ?? lot.price ?? null;
  if (!Number.isFinite(price)) return reject(false, 'NO_PRICE');
  const total = computeTotal(price, ad.shipping_info);
  if (!Number.isFinite(total) || total > cfg.priceHardMaxTotal) return reject(false, 'TOTAL_ABOVE_16000');
  const topTier = tier === 'AM5' && isTopTier(cpu, gpu);
  const aiReady = isAiReady(text, gpu);
  const priceSuspicious = gpu.nvidia === 'RTX' && gpu.model === '3090' && !(gpu.suffix || '').toLowerCase().includes('ti') && total <= 13000;
  if (tier === 'BEST_IN_BUDGET' && total > cfg.targetMaxTotal) return reject(false, 'BEST_IN_BUDGET_OVER_13000');
  if (tier === 'VALUE' && total > cfg.valueMaxTotal) return reject(false, 'VALUE_OVER_11000');
  if (tier === 'AM5' && total > cfg.targetMaxTotal && !topTier) return reject(false, 'OVER_13000_NOT_TOP_TIER');

  const memoryType = tier === 'AM5' ? ' DDR5' : /\bddr5\b/i.test(text) ? ' DDR5' : /\bddr4\b/i.test(text) ? ' DDR4' : '';
  const ramLabel = ram.unknown ? '[?]' : `${ram.total} GB${memoryType}${ram.kitText ? ` (${ram.kitText})` : ''}`;
  return reject(true, 'PASS', {
    tier,
    specs: { CPU: cpu, GPU: gpu.name, RAM: ramLabel, SSD: ssd || '[?]' },
    total,
    aiReady,
    priceSuspicious,
    upgradeRam,
    topTier,
    cpuCheck,
    ramCheck: ram.unknown,
    ssdCheck: !ssd,
    intel1314Check: Boolean(budgetCpu?.intel1314Check),
  });
}
