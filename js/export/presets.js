// Kadr – presety eksportu (moduł E).
// Bitrate'y: zalecenia YouTube dla uploadu SDR (wyższa wartość z zakresu przy 48–60 fps liczona w recommendedBitrate).

export const DEFAULT_PRESET_ID = 'youtube-1080p';

// Koder: karta graficzna (NVENC – NVIDIA, AMF – AMD, Quick Sync – Intel, VideoToolbox – Mac) albo procesor.
// Na procesorze zwykle działają H.264, VP9 i AV1 (H.265 tylko sprzętowo). Wybór GPU/CPU: Ustawienia → Renderowanie.
export const CODECS = [
  { id: 'h264', label: 'H.264', mediabunnyCodec: 'avc', short: 'H.264' },
  { id: 'hevc', label: 'H.265 / HEVC', mediabunnyCodec: 'hevc', short: 'H.265' },
  { id: 'av1', label: 'AV1', mediabunnyCodec: 'av1', short: 'AV1' },
  { id: 'vp9', label: 'VP9', mediabunnyCodec: 'vp9', short: 'VP9' },
];

export const FPS_OPTIONS = [23.976, 24, 25, 30, 50, 60];

export const RESOLUTIONS = [
  { id: '1080p', label: '1080p · 1920×1080', width: 1920, height: 1080, orientation: 'landscape' },
  { id: '1440p', label: '1440p · 2560×1440', width: 2560, height: 1440, orientation: 'landscape' },
  { id: '2160p', label: '4K · 3840×2160', width: 3840, height: 2160, orientation: 'landscape' },
  { id: '1080p-v', label: '1080×1920 (pion 9:16)', width: 1080, height: 1920, orientation: 'portrait' },
  { id: '1440p-v', label: '1440×2560 (pion 9:16)', width: 1440, height: 2560, orientation: 'portrait' },
  { id: '2160p-v', label: '2160×3840 (pion 4K 9:16)', width: 2160, height: 3840, orientation: 'portrait' },
  { id: '1080x1350', label: '1080×1350 (4:5)', width: 1080, height: 1350, orientation: 'portrait' },
];

// bitrate w bit/s dla 24–30 fps (H.264); dla 48–60 fps i HEVC przelicza recommendedBitrate().
// limit: {max (s), soft? (s), note} – długość, powyżej której platforma odrzuci plik albo nie potraktuje go jako krótkiej formy.
// safe: strefy zasłaniane przez interfejs aplikacji (ułamki kadru) – podgląd w oknie eksportu.
// Źródła (grudzień 2026): Shorts do 3 min (support.google.com/youtube/answer/15424877),
// Reels: wgrywanie do 20 min, polecane w zakładce Reels do 3 min; TikTok: nagrywanie w aplikacji do 10 min,
// wgrywanie z komputera do 60 min; X: do 2:20 dla kont bez Premium.
export const PRESETS = [
  { id: 'youtube-1080p', label: 'YouTube 1080p', platform: 'YouTube', width: 1920, height: 1080, fps: 30, codec: 'h264', bitrate: 10_000_000,
    hint: 'Film poziomy 16:9. YouTube i tak przekoduje plik – wyższy bitrate = lepsza jakość po przetworzeniu.' },
  { id: 'youtube-1440p', label: 'YouTube 1440p (2K)', platform: 'YouTube', width: 2560, height: 1440, fps: 30, codec: 'h264', bitrate: 20_000_000,
    hint: 'Od 1440p YouTube używa lepszego kodeka (VP9/AV1) także dla widzów oglądających w 1080p.' },
  { id: 'youtube-2160p', label: 'YouTube 4K', platform: 'YouTube', width: 3840, height: 2160, fps: 30, codec: 'h264', bitrate: 45_000_000,
    hint: 'Najlepsza jakość po przetworzeniu przez YouTube. H.265 da mniejszy plik przy tej samej jakości.' },
  { id: 'youtube-shorts', label: 'YouTube Shorts', platform: 'YouTube', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 12_000_000, vertical: true,
    limit: { max: 180, note: 'Shorts mogą mieć najwyżej 3 minuty – dłuższy pionowy film trafi na YouTube jako zwykły film.' },
    safe: { top: 0.07, bottom: 0.2, left: 0.04, right: 0.16 },
    hint: 'Pion 9:16. Ważne napisy i twarze trzymaj w środku – dół i prawy bok zasłania interfejs.' },
  { id: 'tiktok', label: 'TikTok', platform: 'TikTok', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 10_000_000, vertical: true,
    limit: { max: 3600, soft: 600, note: 'TikTok przyjmuje do 10 min z telefonu i do 60 min wgrywane z komputera. Najlepiej działają krótkie filmy.' },
    safe: { top: 0.09, bottom: 0.22, left: 0.05, right: 0.15 },
    hint: 'Pion 9:16, do 30/60 kl/s. Opis i przyciski zasłaniają dolne ~20% i prawy bok.' },
  { id: 'instagram-reels', label: 'Instagram Reels', platform: 'Instagram', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 10_000_000, vertical: true,
    limit: { max: 1200, soft: 180, note: 'Reels można wgrać do 20 min, ale polecane innym widzom (zakładka Reels) są głównie te do 3 min.' },
    safe: { top: 0.1, bottom: 0.24, left: 0.05, right: 0.14 },
    hint: 'Pion 9:16. Siatka profilu pokazuje środek kadru w proporcji 3:4.' },
  { id: 'instagram-feed', label: 'Instagram post 4:5', platform: 'Instagram', width: 1080, height: 1350, fps: 30, codec: 'h264', bitrate: 8_000_000,
    hint: 'Post 4:5 zajmuje najwięcej miejsca w przeglądanym feedzie.' },
  { id: 'x-landscape', label: 'X (Twitter) 1080p', platform: 'X', width: 1920, height: 1080, fps: 30, codec: 'h264', bitrate: 10_000_000,
    limit: { max: 140, note: 'Konta X bez Premium mogą wgrać film do 2 min 20 s.' },
    hint: 'Poziomy 16:9, H.264 + AAC.' },
  { id: 'custom', label: 'Własne ustawienia', platform: 'Własne', width: 1920, height: 1080, fps: 30, codec: 'h264', bitrate: 12_000_000 },
];

export const getPreset = id => PRESETS.find(p => p.id === id) || PRESETS.find(p => p.id === DEFAULT_PRESET_ID);

/** Zalecany bitrate (bit/s) wg rozmiaru, fps i kodeka (HEVC ≈ 65% H.264 przy podobnej jakości). */
export function recommendedBitrate(width, height, fps, codec = 'h264') {
  const px = width * height;
  // bazowo ~ zalecenia YouTube SDR 24–30 fps: 1080p 10, 1440p 20, 2160p 45 Mb/s (interpolacja po pikselach)
  const table = [[1280 * 720, 6.5], [1920 * 1080, 10], [2560 * 1440, 20], [3840 * 2160, 45]];
  let mbps;
  if (px <= table[0][0]) mbps = table[0][1] * px / table[0][0];
  else if (px >= table[3][0]) mbps = table[3][1] * px / table[3][0];
  else {
    for (let i = 0; i < 3; i++) {
      const [p0, b0] = table[i], [p1, b1] = table[i + 1];
      if (px <= p1) { mbps = b0 + (b1 - b0) * (px - p0) / (p1 - p0); break; }
    }
  }
  if (fps > 31) mbps *= 1.5;
  if (codec === 'hevc') mbps *= 0.65;
  else if (codec === 'av1') mbps *= 0.6;
  else if (codec === 'vp9') mbps *= 0.7;
  return Math.round(mbps * 2) / 2 * 1_000_000;
}

/** Ułamek dokładny dla NTSC (23.976 → 24000/1001). */
export function fpsRational(fps) {
  if (Math.abs(fps - 23.976) < 0.01) return { num: 24000, den: 1001 };
  if (Math.abs(fps - 29.97) < 0.01) return { num: 30000, den: 1001 };
  if (Math.abs(fps - 59.94) < 0.01) return { num: 60000, den: 1001 };
  return { num: Math.round(fps), den: 1 };
}
