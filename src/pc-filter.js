import { computeTotal } from './pricing.js';

const APPLE = /\bapple\b|\bimac\b|\bmac\s?(?:mini|studio|pro)\b|\bmacbook\b/i;
const OFFICE = /thinkcentre|thinkstation|elitedesk|prodesk|optiplex|\bworkstation\b|arbeidsstasjon|intel\s?nuc|\bnuc\b|gmktec|beelink|minisforum|\bxeon\b|\bquadro\b/i;
const OEM = /\bhp\s*(?:omen|pavilion|victus)\b|\bomen\b|\bvictus\b|\bmsi\s*(?:mag\s*)?infinite\b|\bacer\s*(?:predator|nitro)\b|\bpredator\b|\blenovo\s*(?:legion|loq)\b|\blegion\b|\bloq\b|\bdell\b|\balienware\b/i;
const NOT_FOR_SALE = /[øo]nskes\s*kj[øo]pt|\bkj[øo]pes\b|\butleie\b|\bdefekt\w*\b|[øo]delag\w*|\breservedeler\b|\brepobjekt\b/i;
const PARTS = /skjermkort|graphics\s*card|videokort|\bgpu\b|\bmonitor\b|\bskjerm\b|\bkabinett\b|\bpc\s*case\b|\bhovedkort\b|\bmotherboard\b|\bprosessor\b|\bcpu\b|\bram\b|\bssd\b|\bstr[øo]mforsyning\b|\bpsu\b/i;
const PC_WORD = /\bpc\b|datamaskin|stasjon[æa]r|station[æa]r|gaming\s*(?:pc|computer)|desktop\s*(?:pc|computer)|komplett/i;
const INTEL = /\bintel\b|\bcore\s*i[3579][-\s]?\d|\b\d{4,5}\s*(?:k|kf|f)\b/i;
const AM4 = /\bam4\b|\bryzen\s*(?:[3579]\s*)?[1-5]\d{3}[a-z0-9]*\b/i;
const CPU_RE = /\bryzen\s*(?:[3579]\s*)?([789]\d{3}(?:\s*x3d|\s*x|\s*g)?)\b/i;
const GPU_RE = /\b(rtx|gtx)\s*(\d{3,4})(?:\s*(ti|super))?(?:\s*(ti|super))?\b|\b(?:radeon\s*)?rx\s*(\d{4})(?:\s*(xtx|xt))?\b/i;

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

function extractGpu(text) {
  const m = GPU_RE.exec(text);
  if (!m) return null;
  return {
    name: compact(m[0]).toUpperCase().replace(/\s+/g, ' '),
    index: m.index,
    end: m.index + m[0].length,
    nvidia: m[1]?.toUpperCase() || null,
    model: m[2] || m[5] || '',
    amd: Boolean(m[5]),
    suffix: m[3] || m[4] || m[6] || '',
  };
}

function hasVramNear(text, gpu, size) {
  const near = text.slice(Math.max(0, gpu.index - 12), Math.min(text.length, gpu.end + 24));
  return new RegExp(`\\b${size}\\s*gb\\b`, 'i').test(near);
}

function bannedGpu(text, gpu) {
  if (!gpu) return 'GPU_MISSING';
  if (gpu.nvidia === 'GTX') return 'GPU_8GB_OR_WEAK';
  if (gpu.amd && /^(?:570|580|5700|6600|7600)$/.test(gpu.model)) return 'GPU_8GB_OR_WEAK';
  if (gpu.nvidia === 'RTX') {
    if (/^(?:20\d\d|3050|3070|5050)$/.test(gpu.model)) return 'GPU_8GB_OR_WEAK';
    if (/^(?:4060|5060)$/.test(gpu.model) && !/ti/i.test(gpu.suffix)) return 'GPU_8GB_OR_WEAK';
    if (gpu.model === '3060' && hasVramNear(text, gpu, 8)) return 'GPU_8GB_OR_WEAK';
    if (/^(?:4060|5060)$/.test(gpu.model) && /ti/i.test(gpu.suffix)) {
      if (hasVramNear(text, gpu, 8)) return 'GPU_8GB_OR_WEAK';
      if (!hasVramNear(text, gpu, 16)) return 'GPU_VRAM_NOT_CONFIRMED_16GB';
    }
  }
  if (hasVramNear(text, gpu, 8)) return 'GPU_8GB_OR_WEAK';
  return null;
}

/** Извлечь RAM, не путая системную память с VRAM видеокарты. */
function extractRam(text) {
  const gpuWithVram = new RegExp(`${GPU_RE.source}\\s*(?:8|12|16|24)\\s*gb`, 'i');
  let cleaned = text.replace(gpuWithVram, ' ').replace(GPU_RE, ' ');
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

function ramRejection(ram) {
  if (ram.unknown) return null;
  if (!ram.ddr5 || /\bddr4\b/i.test(ram.kitText || '')) return 'RAM_NOT_DDR5';
  if (ram.kits.some((k) => k.sticks === 4 || k.sticks === 1 || k.each === 8)) return 'RAM_BAD_CONFIGURATION';
  if (ram.total === 16) return 'RAM_16GB';
  if (ram.total !== 32 && ram.total !== 64) return 'RAM_NOT_32_64GB';
  if (ram.kits.length > 0 && !((ram.kits[0].sticks === 2 && ram.kits[0].each === 16) || (ram.kits[0].sticks === 2 && ram.kits[0].each === 32))) {
    return 'RAM_BAD_CONFIGURATION';
  }
  return null;
}

function extractSsd(text) {
  const capacity = '([124](?:[.,]\\d+)?|128|256|512|1000|2000)';
  const m = new RegExp(`\\b${capacity}\\s*(tb|gb)\\b[^.\\n]{0,20}\\b(?:nvme|ssd|m\\.2)\\b|\\b(?:nvme|ssd|m\\.2)\\b[^.\\n]{0,20}\\b${capacity}\\s*(tb|gb)\\b`, 'i').exec(text);
  if (!m) return '[?]';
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
  if (INTEL.test(text) || AM4.test(text)) return reject(false, 'CPU_NOT_AM5');

  const cpu = extractCpu(text);
  if (!cpu) return reject(false, 'CPU_NOT_AM5_OR_MISSING');
  const gpu = extractGpu(text);
  const gpuReason = bannedGpu(text, gpu);
  if (gpuReason) return reject(false, gpuReason);

  const ram = extractRam(text);
  const ramReason = ramRejection(ram);
  if (ramReason) return reject(false, ramReason);

  const price = ad.price ?? lot.price ?? null;
  if (!Number.isFinite(price)) return reject(false, 'NO_PRICE');
  const total = computeTotal(price, ad.shipping_info);
  if (!Number.isFinite(total) || total > cfg.priceHardMaxTotal) return reject(false, 'TOTAL_ABOVE_16000');
  const topTier = isTopTier(cpu, gpu);
  if (total > cfg.targetMaxTotal && !topTier) return reject(false, 'OVER_13000_NOT_TOP_TIER');

  const ramCheck = ram.unknown || ram.kits.length === 0;
  const ramLabel = ram.unknown
    ? '[?]'
    : `${ram.total} GB DDR5${ram.kitText ? ` (${ram.kitText})` : ' (kit [?])'}`;
  return reject(true, 'PASS', {
    specs: { CPU: cpu, GPU: gpu.name, RAM: ramLabel, SSD: extractSsd(text) },
    total,
    topTier,
    ramCheck,
  });
}
