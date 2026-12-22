import type { HistoryItem, PlaylistDetail, Track } from '../types/api';

interface DemoSongSpec {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  bpm: number;
  chords: number[][];
  melody: number[];
  waveform: 'warm-pad' | 'rhodes' | 'synthwave' | 'ambient' | 'lofi';
  isFavorite: boolean;
  playCount: number;
}

const DEMO_SPECS: ReadonlyArray<DemoSongSpec> = [
  {
    id: 'demo-obsidian-horizon',
    title: 'Obsidian Horizon',
    artist: 'Nocturne Collective',
    album: 'Midnight Sessions Vol. 1',
    durationSec: 28,
    bpm: 84,
    chords: [
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
      [146.83, 174.61, 220.0, 261.63], // Dm7
      [130.81, 164.81, 196.0, 246.94], // Cmaj7
    ],
    melody: [523.25, 659.25, 587.33, 440.0, 493.88, 523.25, 392.0, 440.0],
    waveform: 'lofi',
    isFavorite: true,
    playCount: 14,
  },
  {
    id: 'demo-velvet-rain',
    title: 'Velvet Rain in Tokyo',
    artist: 'Kaito & Sol',
    album: 'After Hours Tape',
    durationSec: 26,
    bpm: 76,
    chords: [
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 349.23], // G7
      [164.81, 196.0, 246.94, 329.63], // Em7
    ],
    melody: [659.25, 587.33, 523.25, 493.88, 440.0, 523.25, 587.33, 523.25],
    waveform: 'rhodes',
    isFavorite: true,
    playCount: 9,
  },
  {
    id: 'demo-emerald-pulse',
    title: 'Emerald Pulse',
    artist: 'Vektor Nine',
    album: 'Analog Drive',
    durationSec: 30,
    bpm: 102,
    chords: [
      [130.81, 155.56, 196.0, 233.08], // Cm7
      [155.56, 196.0, 233.08, 293.66], // Ebmaj7
      [116.54, 146.83, 174.61, 220.0], // Bbmaj7
      [174.61, 207.65, 261.63, 311.13], // Fm7
    ],
    melody: [392.0, 466.16, 523.25, 587.33, 622.25, 587.33, 466.16, 392.0],
    waveform: 'synthwave',
    isFavorite: false,
    playCount: 6,
  },
  {
    id: 'demo-lunar-drift',
    title: 'Lunar Drift',
    artist: 'Mira Vance',
    album: 'Quiet Frequencies',
    durationSec: 32,
    bpm: 68,
    chords: [
      [146.83, 185.0, 220.0, 277.18], // Dmaj7
      [123.47, 146.83, 185.0, 220.0], // Bm7
      [196.0, 246.94, 293.66, 369.99], // Gmaj7
      [164.81, 196.0, 246.94, 293.66], // Em7
    ],
    melody: [587.33, 554.37, 493.88, 440.0, 369.99, 440.0, 493.88, 554.37],
    waveform: 'ambient',
    isFavorite: true,
    playCount: 11,
  },
  {
    id: 'demo-carbon-groove',
    title: 'Carbon Groove (Late Mix)',
    artist: 'Nocturne Collective',
    album: 'Midnight Sessions Vol. 1',
    durationSec: 24,
    bpm: 92,
    chords: [
      [164.81, 196.0, 246.94, 293.66], // Em7
      [130.81, 164.81, 196.0, 246.94], // Cmaj7
      [220.0, 261.63, 329.63, 392.0], // Am7
      [196.0, 246.94, 293.66, 329.63], // G6
    ],
    melody: [329.63, 392.0, 493.88, 587.33, 523.25, 493.88, 392.0, 329.63],
    waveform: 'warm-pad',
    isFavorite: false,
    playCount: 4,
  },
];

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i += 1) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function synthesizeDemoWavBlob(spec: DemoSongSpec): { url: string; sizeBytes: number } {
  const sampleRate = 22050;
  const numSamples = Math.floor(sampleRate * spec.durationSec);
  const bytesPerSample = 2;
  const dataSize = numSamples * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // Standard 16-bit mono PCM WAV header
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const beatSec = 60 / spec.bpm;
  const barSec = beatSec * 4;
  const twoPi = Math.PI * 2;
  const fadeSamples = Math.floor(sampleRate * 0.6);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const barPos = t / barSec;
    const chordIdx = Math.floor(barPos) % spec.chords.length;
    const barLocal = (t % barSec) / barSec;
    const chord = spec.chords[chordIdx];

    // Smooth chord envelope
    const chordAttack = Math.min(1, barLocal * 12);
    const chordRelease = Math.min(1, (1 - barLocal) * 10);
    const chordEnv = chordAttack * chordRelease;

    let sample = 0;

    // Warm harmonic chord layer
    for (let c = 0; c < chord.length; c += 1) {
      const freq = chord[c];
      const detune = spec.waveform === 'ambient' ? 1 + (c - 1.5) * 0.0018 : 1;
      const phase = twoPi * freq * detune * t;
      if (spec.waveform === 'rhodes') {
        const bell = Math.exp(-barLocal * 3.8);
        sample += (Math.sin(phase) * 0.65 + Math.sin(phase * 2) * 0.22 * bell) * 0.16;
      } else if (spec.waveform === 'synthwave') {
        const shimmer = 0.5 + 0.5 * Math.sin(twoPi * 0.5 * t);
        sample += (Math.sin(phase) * 0.6 + Math.sin(phase * 3) * 0.14 * shimmer) * 0.16;
      } else {
        const vibrato = 1 + Math.sin(twoPi * 3.2 * t) * 0.002;
        sample += (Math.sin(phase * vibrato) * 0.72 + Math.sin(phase * 2) * 0.12) * 0.16;
      }
    }
    sample *= chordEnv;

    // Deep warm bass root note
    const bassFreq = chord[0] * 0.5;
    const beatFrac = (t % beatSec) / beatSec;
    const bassPulse = spec.waveform === 'synthwave' ? 0.55 + 0.45 * Math.exp(-beatFrac * 4) : 0.75;
    sample += Math.sin(twoPi * bassFreq * t) * 0.22 * bassPulse;

    // Soft plucked melody every half-beat or beat
    const stepSec = spec.waveform === 'ambient' ? beatSec * 2 : beatSec;
    const stepIdx = Math.floor(t / stepSec) % spec.melody.length;
    const stepFrac = (t % stepSec) / stepSec;
    const noteFreq = spec.melody[stepIdx];
    const noteEnv = Math.min(1, stepFrac * 24) * Math.exp(-stepFrac * (spec.waveform === 'ambient' ? 2.2 : 4.2));
    sample += (Math.sin(twoPi * noteFreq * t) * 0.75 + Math.sin(twoPi * noteFreq * 2 * t) * 0.15) * 0.14 * noteEnv;

    // Gentle low-end pulse kick on beats 1 and 3 for lo-fi/synthwave/warm-pad
    if (spec.waveform !== 'ambient') {
      const twoBeatFrac = (t % (beatSec * 2)) / (beatSec * 2);
      if (twoBeatFrac < 0.14) {
        const kickT = twoBeatFrac * beatSec * 2;
        const kickFreq = 95 * Math.exp(-kickT * 28) + 38;
        const kickEnv = Math.exp(-kickT * 22);
        sample += Math.sin(twoPi * kickFreq * kickT) * 0.2 * kickEnv;
      }
    }

    // Master fade in / fade out
    let masterFade = 1;
    if (i < fadeSamples) {
      masterFade = i / fadeSamples;
    } else if (i > numSamples - fadeSamples) {
      masterFade = (numSamples - i) / fadeSamples;
    }

    // Soft saturation to guarantee zero digital clipping
    const clipped = Math.tanh(sample * masterFade * 1.15);
    const int16 = Math.max(-32767, Math.min(32767, Math.round(clipped * 32767)));
    view.setInt16(44 + i * 2, int16, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  return { url, sizeBytes: buffer.byteLength };
}

let cachedDemoTracks: Track[] | null = null;

export function getDemoTracks(): Track[] {
  if (cachedDemoTracks) {
    return cachedDemoTracks.map((track) => ({ ...track }));
  }

  const now = Date.now();
  cachedDemoTracks = DEMO_SPECS.map((spec, index) => {
    const { url, sizeBytes } = synthesizeDemoWavBlob(spec);
    const createdAt = new Date(now - (index + 2) * 86_400_000).toISOString();
    const lastPlayedAt = new Date(now - (index + 1) * 1_800_000).toISOString();

    return {
      id: spec.id,
      name: `${spec.artist} - ${spec.title}.wav`,
      title: spec.title,
      artist: spec.artist,
      album: spec.album,
      mimeType: 'audio/wav',
      sizeBytes,
      durationMs: spec.durationSec * 1000,
      folderId: 'demo-root',
      folderPath: `/Demo/${spec.album}`,
      isFavorite: spec.isFavorite,
      playCount: spec.playCount,
      lastPlayedAt,
      driveModifiedTime: createdAt,
      streamUrl: url,
      createdAt,
      updatedAt: createdAt,
      isDemo: true,
    };
  });

  return cachedDemoTracks.map((track) => ({ ...track }));
}

export function getInitialDemoPlaylists(tracks: Track[]): PlaylistDetail[] {
  const now = new Date().toISOString();
  const focusTracks = tracks.slice(0, 3);
  const nightTracks = [tracks[1], tracks[3], tracks[4]].filter((t): t is Track => Boolean(t));

  return [
    {
      id: 'demo-pl-focus',
      name: 'Deep Focus (Demo)',
      description: 'Atmósferas lo-fi y sintetizadores cálidos generados 100% en local.',
      coverColor: '#0066FF',
      trackCount: focusTracks.length,
      totalDurationMs: focusTracks.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
      createdAt: now,
      updatedAt: now,
      tracks: focusTracks.map((track, idx) => ({
        position: idx + 1,
        addedAt: now,
        track,
      })),
    },
    {
      id: 'demo-pl-night',
      name: 'Night Drive (Demo)',
      description: 'Sesión nocturna privada para probar colas, shuffle y favoritos.',
      coverColor: '#6366F1',
      trackCount: nightTracks.length,
      totalDurationMs: nightTracks.reduce((acc, t) => acc + (t.durationMs ?? 0), 0),
      createdAt: now,
      updatedAt: now,
      tracks: nightTracks.map((track, idx) => ({
        position: idx + 1,
        addedAt: now,
        track,
      })),
    },
  ];
}

export function getInitialDemoHistory(tracks: Track[]): HistoryItem[] {
  const now = Date.now();
  return tracks.slice(0, 4).map((track, idx) => ({
    historyId: 1000 + idx,
    playedAt: new Date(now - (idx + 1) * 18 * 60_000).toISOString(),
    track,
  }));
}
