import React, { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import type { Track } from '../../types/api';
import { getArtworkGradient, getArtworkPalette } from '../../utils/artwork';
import { isSafeServerArtworkUrl, useTrackArtworkUrl } from '../../utils/audioCache';

interface TrackArtworkProps {
  seed?: string;
  track?: Track | null;
  artworkUrl?: string | null;
  fetchFromServer?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isPlaying?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<TrackArtworkProps['size']>, string> = {
  xs: 'h-9 w-9 rounded-md',
  sm: 'h-10 w-10 rounded-md',
  md: 'h-14 w-14 rounded-lg',
  lg: 'h-24 w-24 rounded-xl',
  xl: 'h-36 w-36 rounded-2xl',
};

const ICON_SIZES: Record<NonNullable<TrackArtworkProps['size']>, number> = {
  xs: 15,
  sm: 17,
  md: 22,
  lg: 34,
  xl: 48,
};

function isSafeDisplayImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return url.startsWith('blob:') || isSafeServerArtworkUrl(url);
}

export const TrackArtwork: React.FC<TrackArtworkProps> = ({
  seed,
  track = null,
  artworkUrl = null,
  fetchFromServer = false,
  size = 'sm',
  isPlaying = false,
  className = '',
}) => {
  const hookUrl = useTrackArtworkUrl(track, { fetchFromServer });
  const explicitSafeUrl = isSafeDisplayImageUrl(artworkUrl) ? artworkUrl : null;
  const resolvedUrl = explicitSafeUrl ?? hookUrl;

  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedUrl]);

  const effectiveSeed = seed || (track ? `${track.artist}-${track.album}` : 'black-music');
  const palette = getArtworkPalette(effectiveSeed);
  const gradient = getArtworkGradient(effectiveSeed);
  const showImage = Boolean(resolvedUrl) && !imgFailed;

  return (
    <div
      className={`relative shrink-0 overflow-hidden border border-white/10 shadow-inner flex items-center justify-center ${SIZE_CLASSES[size]} ${className}`}
      style={showImage ? undefined : { background: gradient }}
      aria-hidden={!showImage}
    >
      {showImage && resolvedUrl ? (
        <img
          src={resolvedUrl}
          alt={track?.title ? `Portada de ${track.title}` : 'Portada del álbum'}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <>
          <div
            className="pointer-events-none absolute -right-1/4 -top-1/4 h-3/4 w-3/4 rounded-full opacity-35 blur-md"
            style={{ backgroundColor: palette.accent }}
          />
          <Disc3
            size={ICON_SIZES[size]}
            className={`relative z-10 text-white/80 drop-shadow ${isPlaying ? 'animate-spin' : ''}`}
            style={isPlaying ? { animationDuration: '5s' } : undefined}
          />
        </>
      )}

      {isPlaying && (
        <div className="absolute bottom-1 right-1 z-20 flex items-end gap-[2px] rounded bg-[#050811]/75 px-1 py-0.5">
          <span className="h-2.5 w-[2px] rounded-full bg-[#0066FF] animate-eq-1" />
          <span className="h-2.5 w-[2px] rounded-full bg-[#00FF66] animate-eq-2" />
          <span className="h-2.5 w-[2px] rounded-full bg-[#2B82FF] animate-eq-3" />
        </div>
      )}
    </div>
  );
};
