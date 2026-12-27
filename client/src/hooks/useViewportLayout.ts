import { useEffect, useState } from 'react';

export type ViewportLayout = 'mobile-portrait' | 'mobile-landscape' | 'desktop';

function computeViewportLayout(): ViewportLayout {
  if (typeof window === 'undefined') {
    return 'desktop';
  }
  const width = window.innerWidth;
  const height = window.innerHeight;

  // Compact landscape phone (e.g. iPhone SE 667x375, iPhone 15 844x390, Pixel/Galaxy 915x412)
  if (width > height && height <= 540) {
    return 'mobile-landscape';
  }
  if (width < 768) {
    return 'mobile-portrait';
  }
  return 'desktop';
}

/**
 * Classifies the viewport into three mutually exclusive Apple Music / Spotify-inspired
 * layouts so landscape phones (width >= 768px, height <= 540px) never accidentally
 * trigger the tall desktop sidebar + 88px desktop PlayerBar.
 */
export function useViewportLayout(): ViewportLayout {
  const [layout, setLayout] = useState<ViewportLayout>(() => computeViewportLayout());

  useEffect(() => {
    const update = () => {
      const next = computeViewportLayout();
      setLayout((prev) => (prev === next ? prev : next));
    };

    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return layout;
}
