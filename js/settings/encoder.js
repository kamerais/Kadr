// Wybór kodera wideo (karta graficzna / procesor) i rozpoznanie karty graficznej.
// Przeglądarka (WebCodecs) sama wybiera koder systemu: Windows – Media Foundation (NVENC, AMF, Quick Sync),
// macOS – VideoToolbox. My tylko mówimy, czy wolimy sprzęt, czy procesor.
import { prefs } from './prefs.js';

export const ENCODER_MODES = [
  { id: 'auto', label: 'Automatycznie', hint: 'Karta graficzna, gdy potrafi kodować dany format – inaczej procesor. Zalecane.' },
  { id: 'gpu', label: 'Karta graficzna', hint: 'Najszybciej. Eksport nie ruszy, jeśli karta nie ma kodera dla wybranego formatu.' },
  { id: 'cpu', label: 'Procesor', hint: 'Dla komputerów bez dobrej karty graficznej albo z problematycznymi sterownikami. Wolniej, ale działa wszędzie. H.265 niedostępny – użyj H.264, VP9 lub AV1.' },
];

export const encoderMode = () => (ENCODER_MODES.some(m => m.id === prefs.encoder) ? prefs.encoder : 'auto');

const VENDORS = {
  nvidia: { label: 'NVIDIA', encoder: 'NVENC' },
  amd: { label: 'AMD', encoder: 'AMF (VCE/VCN)' },
  intel: { label: 'Intel', encoder: 'Quick Sync' },
  apple: { label: 'Apple', encoder: 'VideoToolbox' },
  qualcomm: { label: 'Qualcomm', encoder: 'Adreno' },
  software: { label: 'Brak (renderowanie programowe)', encoder: null },
  other: { label: 'Inna', encoder: null },
};
const PCI = { 0x10de: 'nvidia', 0x1002: 'amd', 0x1022: 'amd', 0x8086: 'intel', 0x106b: 'apple', 0x5143: 'qualcomm' };

function vendorFromName(s = '') {
  s = s.toLowerCase();
  if (/swiftshader|llvmpipe|software|basic render|microsoft basic/.test(s)) return 'software';
  if (/nvidia|geforce|quadro|rtx|gtx/.test(s)) return 'nvidia';
  if (/amd|radeon|ati /.test(s)) return 'amd';
  if (/intel|iris|uhd graphics|\barc\b/.test(s)) return 'intel';
  if (/apple|\bm[1-9]\b/.test(s)) return 'apple';
  if (/adreno|qualcomm/.test(s)) return 'qualcomm';
  return 'other';
}

let gpuP = null;
/** Karta graficzna: {vendor, label, encoder, renderer, devices:[…]} (w Electronie z listy urządzeń PCI). */
export function detectGpu() {
  gpuP ||= (async () => {
    let renderer = '';
    try {
      const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl?.getParameter(gl.RENDERER) || '');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { /* brak WebGL */ }
    let devices = [];
    try { devices = (await window.kadrDesktop?.gpuDevices?.()) || []; } catch { /* przeglądarka */ }
    const active = devices.find(d => d.active) || devices[0];
    let vendor = vendorFromName(renderer);
    if ((vendor === 'other' || vendor === 'software') && active && PCI[active.vendorId]) vendor = PCI[active.vendorId];
    // ANGLE podaje np. "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 …)" – skracamy do nazwy karty
    const pretty = (/ANGLE \([^,]+, ([^(]+?)(?: Direct3D| OpenGL| Metal| Vulkan|,|\))/.exec(renderer)?.[1] || renderer).trim();
    return { vendor, ...VENDORS[vendor], renderer: pretty, devices: devices.map(d => ({ ...d, vendor: PCI[d.vendorId] || 'other' })) };
  })();
  return gpuP;
}

let cachedName = null;
detectGpu().then(g => { cachedName = g.encoder; }).catch(() => {});
/** Nazwa sprzętowego kodera tej karty (NVENC, AMF, Quick Sync, VideoToolbox) – synchronicznie, gdy już znana. */
export const gpuEncoderName = () => cachedName;
