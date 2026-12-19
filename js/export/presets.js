// Kadr – presety eksportu (moduł E).
// Bitrate'y: zalecenia YouTube dla uploadu SDR (wyższa wartość z zakresu przy 48–60 fps liczona w recommendedBitrate).

export const DEFAULT_PRESET_ID = 'youtube-1080p';

export const CODECS = [
  { id: 'h264', label: 'H.264 (NVENC)', mediabunnyCodec: 'avc', short: 'H.264' },
  { id: 'hevc', label: 'H.265 / HEVC (NVENC)', mediabunnyCodec: 'hevc', short: 'H.265' },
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
export const PRESETS = [
  { id: 'youtube-1080p', label: 'YouTube 1080p', platform: 'YouTube', width: 1920, height: 1080, fps: 30, codec: 'h264', bitrate: 10_000_000 },
  { id: 'youtube-1440p', label: 'YouTube 1440p (2K)', platform: 'YouTube', width: 2560, height: 1440, fps: 30, codec: 'h264', bitrate: 20_000_000 },
  { id: 'youtube-2160p', label: 'YouTube 4K', platform: 'YouTube', width: 3840, height: 2160, fps: 30, codec: 'h264', bitrate: 45_000_000 },
  { id: 'youtube-shorts', label: 'YouTube Shorts', platform: 'YouTube', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 12_000_000 },
  { id: 'tiktok', label: 'TikTok', platform: 'TikTok', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 10_000_000 },
  { id: 'instagram-reels', label: 'Instagram Reels', platform: 'Instagram', width: 1080, height: 1920, fps: 30, codec: 'h264', bitrate: 10_000_000 },
  { id: 'instagram-feed', label: 'Instagram post 4:5', platform: 'Instagram', width: 1080, height: 1350, fps: 30, codec: 'h264', bitrate: 8_000_000 },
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
  return Math.round(mbps * 2) / 2 * 1_000_000;
}

/** Ułamek dokładny dla NTSC (23.976 → 24000/1001). */
export function fpsRational(fps) {
  if (Math.abs(fps - 23.976) < 0.01) return { num: 24000, den: 1001 };
  if (Math.abs(fps - 29.97) < 0.01) return { num: 30000, den: 1001 };
  if (Math.abs(fps - 59.94) < 0.01) return { num: 60000, den: 1001 };
  return { num: Math.round(fps), den: 1 };
}
