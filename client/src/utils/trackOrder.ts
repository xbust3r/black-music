import type { Track } from '../types/api';

export interface TrackPosition {
  trackNumber: number | null;
  discNumber: number | null;
}

const naturalCollator = new Intl.Collator('es', {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Extracts disc & track numbers from a filename and optional folderPath.
 * Mirrors php/src/Services/SyncService::extractTrackPosition so album track
 * ordering works identically online, on legacy databases, and in offline PWA snapshots.
 */
export function extractTrackPosition(fileName: string, folderPath = ''): TrackPosition {
  const trimmed = fileName.trim();
  const lastDot = trimmed.lastIndexOf('.');
  const base = lastDot > 0 ? trimmed.slice(0, lastDot).trim() : trimmed;

  let discNumber: number | null = null;

  if (folderPath) {
    const folderDisc = folderPath.match(/\b(?:cd|disc|disco)\s*0*([1-9]\d?)\b/i);
    if (folderDisc) {
      discNumber = parseInt(folderDisc[1], 10);
    }
  }

  if (!base) {
    return { trackNumber: null, discNumber };
  }

  // 1. "CD2 - 03 - Title" or "Disc 1 - 02. Title"
  let m = base.match(
    /^(?:cd|disc|disco)\s*0*([1-9]\d?)\s*[-._\s]+\s*(?:(?:track|pista)\s*)?0*(\d{1,3})(?:\s*[-._)]\s*|\s+|$)/i
  );
  if (m) {
    return {
      discNumber: parseInt(m[1], 10),
      trackNumber: parseInt(m[2], 10),
    };
  }

  // 2. "1-03 - Title", "2.05 Title" (disc 1..20, track 0..999)
  m = base.match(/^0*([1-9]|1\d|20)[-.]0*(\d{1,3})(?:\s*[-._)]\s*|\s+(?=\S)|$)/);
  if (m) {
    return {
      discNumber: parseInt(m[1], 10),
      trackNumber: parseInt(m[2], 10),
    };
  }

  // 3. "Pista 1", "Track 02 - Title", "No. 3", "#04"
  m = base.match(/^(?:track|pista|no\.?|n°|nº|#)\s*0*(\d{1,3})(?:\s*[-._):]\s*|\s+|$)/i);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 4. "(01) Title" or "[02] Title"
  m = base.match(/^[\[(]\s*0*(\d{1,3})\s*[\])](?:\s*[-._]?\s*|$)/);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 5. "01 - Title", "01. Title", "1) Title", "01_Title"
  m = base.match(/^0*(\d{1,3})\s*[-._)]\s*(?=\S)/);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 6. "01 Title", "2 Title" (1-2 digits separated by space; avoids 3-4 digit titles like "100 Años" or "1984")
  m = base.match(/^0*([0-9]{1,2})\s+(?=\S)/);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 7. Purely numeric filename: "01.mp3", "2.flac"
  m = base.match(/^0*(\d{1,3})$/);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 8. Middle dash-separated track number: "Artist - 01 - Title"
  m = base.match(/\s+-\s+(?:(?:track|pista)\s*)?0*(\d{1,3})(?:\s+-\s+|\s*\.\s*)/i);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  // 9. Labeled track anywhere: "Canción (Pista 3)", "Song - Track 4"
  m = base.match(/(?:^|[\s(\[-])(?:track|pista)\s*0*(\d{1,3})(?:[\s)\]-]|$)/i);
  if (m) {
    return { trackNumber: parseInt(m[1], 10), discNumber };
  }

  return { trackNumber: null, discNumber };
}

export function getTrackPosition(track: Track): TrackPosition {
  const hasServerTrack = typeof track.trackNumber === 'number' && Number.isFinite(track.trackNumber);
  const hasServerDisc = typeof track.discNumber === 'number' && Number.isFinite(track.discNumber);

  if (hasServerTrack && hasServerDisc) {
    return {
      trackNumber: track.trackNumber!,
      discNumber: track.discNumber!,
    };
  }

  const derived = extractTrackPosition(track.name || track.title || '', track.folderPath || '');
  return {
    trackNumber: hasServerTrack ? track.trackNumber! : derived.trackNumber,
    discNumber: hasServerDisc ? track.discNumber! : derived.discNumber,
  };
}

/**
 * Compares two album tracks in natural disc -> track number -> natural filename -> title order.
 * Unnumbered tracks always appear after numbered tracks so Pista 1, 2, 3... stay cleanly first.
 */
export function compareAlbumTracks(a: Track, b: Track, dir: 1 | -1 = 1): number {
  const posA = getTrackPosition(a);
  const posB = getTrackPosition(b);

  const discA = posA.discNumber ?? 1;
  const discB = posB.discNumber ?? 1;
  if (discA !== discB) {
    return (discA - discB) * dir;
  }

  const numA = posA.trackNumber;
  const numB = posB.trackNumber;
  if (numA !== null && numB !== null && numA !== numB) {
    return (numA - numB) * dir;
  }
  if (numA !== null && numB === null) {
    return -1;
  }
  if (numA === null && numB !== null) {
    return 1;
  }

  const nameCmp = naturalCollator.compare(a.name || a.title, b.name || b.title);
  if (nameCmp !== 0) {
    return nameCmp * dir;
  }

  return naturalCollator.compare(a.title, b.title) * dir;
}
