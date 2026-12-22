export interface ArtworkPalette {
  from: string;
  via: string;
  to: string;
  accent: string;
  angle: number;
}

const PALETTES: ReadonlyArray<Omit<ArtworkPalette, 'angle'>> = [
  { from: '#071b3d', via: '#0044b3', to: '#050811', accent: '#0066FF' },
  { from: '#072a24', via: '#196e4b', to: '#050811', accent: '#00FF66' },
  { from: '#0b2540', via: '#2A78B6', to: '#050811', accent: '#2B82FF' },
  { from: '#0c2c23', via: '#40AE71', to: '#050811', accent: '#00FF66' },
  { from: '#1e1b4b', via: '#3730a3', to: '#050811', accent: '#818cf8' },
  { from: '#083344', via: '#155e75', to: '#050811', accent: '#22d3ee' },
  { from: '#2e1065', via: '#4c1d95', to: '#050811', accent: '#a78bfa' },
  { from: '#3f1d38', via: '#831843', to: '#050811', accent: '#f472b6' },
  { from: '#431407', via: '#9a3412', to: '#050811', accent: '#fb923c' },
  { from: '#172554', via: '#1d4ed8', to: '#050811', accent: '#38bdf8' },
];

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getArtworkPalette(seed: string): ArtworkPalette {
  const h = hashString(seed || 'black-music');
  const base = PALETTES[h % PALETTES.length];
  const angle = 115 + (h % 90);
  return { ...base, angle };
}

export function getArtworkGradient(seed: string): string {
  const palette = getArtworkPalette(seed);
  return `linear-gradient(${palette.angle}deg, ${palette.from} 0%, ${palette.via} 48%, ${palette.to} 100%)`;
}

export const PLAYLIST_COLORS: ReadonlyArray<{ name: string; hex: string }> = [
  { name: 'Saenz Azul', hex: '#0066FF' },
  { name: 'Saenz Verde', hex: '#00FF66' },
  { name: 'Acero Azul', hex: '#2A78B6' },
  { name: 'Esmeralda Tech', hex: '#40AE71' },
  { name: 'Cian', hex: '#06B6D4' },
  { name: 'Índigo', hex: '#6366F1' },
  { name: 'Violeta', hex: '#A855F7' },
  { name: 'Coral', hex: '#F43F5E' },
];

const artworkDataUrlCache = new Map<string, string>();
const MAX_ARTWORK_CACHE_ENTRIES = 32;

export function getMediaSessionArtworkDataUrl(seed: string): string | null {
  if (typeof document === 'undefined') return null;
  const cacheKey = seed || 'black-music';
  const cached = artworkDataUrlCache.get(cacheKey);
  if (cached) return cached;

  try {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const palette = getArtworkPalette(cacheKey);
    const rad = ((palette.angle - 90) * Math.PI) / 180;
    const half = size / 2;
    const dx = Math.cos(rad) * half;
    const dy = Math.sin(rad) * half;

    // Rich diagonal gradient backdrop
    const bgGrad = ctx.createLinearGradient(half - dx, half - dy, half + dx, half + dy);
    bgGrad.addColorStop(0, palette.from);
    bgGrad.addColorStop(0.5, palette.via);
    bgGrad.addColorStop(1, palette.to);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    // Accent ambient glow
    const glow = ctx.createRadialGradient(size * 0.72, size * 0.25, 16, size * 0.72, size * 0.25, 290);
    glow.addColorStop(0, `${palette.accent}66`);
    glow.addColorStop(1, 'rgba(5, 8, 17, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    // Stylized vinyl disc
    ctx.beginPath();
    ctx.arc(half, half, 176, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5, 8, 17, 0.78)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.stroke();

    // Subtle concentric grooves
    for (const radius of [146, 122, 98]) {
      ctx.beginPath();
      ctx.arc(half, half, radius, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.stroke();
    }

    // Center accent label
    ctx.beginPath();
    ctx.arc(half, half, 66, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();

    // Spindle hole
    ctx.beginPath();
    ctx.arc(half, half, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#050811';
    ctx.fill();

    const dataUrl = canvas.toDataURL('image/png');
    if (artworkDataUrlCache.size >= MAX_ARTWORK_CACHE_ENTRIES) {
      const oldestKey = artworkDataUrlCache.keys().next().value;
      if (oldestKey !== undefined) {
        artworkDataUrlCache.delete(oldestKey);
      }
    }
    artworkDataUrlCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}
