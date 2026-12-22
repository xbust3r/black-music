import { useEffect } from 'react';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';

export const FOCUS_SEARCH_EVENT = 'bm:focus-search';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

interface KeyboardShortcutHandlers {
  onToggleShortcuts?: () => void;
  onEscape?: () => void;
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers = {}): void {
  const { toggleFavorite } = useLibrary();
  const {
    currentTrack,
    volume,
    queueOpen,
    togglePlay,
    seekBy,
    nextTrack,
    prevTrack,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setQueueOpen,
  } = usePlayer();

  const { onToggleShortcuts, onEscape } = handlers;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Escape always closes active modals/drawers (even while an input has focus)
      if (event.key === 'Escape') {
        if (onEscape) {
          onEscape();
        } else if (queueOpen) {
          setQueueOpen(false);
        }
        return;
      }

      // Cmd/Ctrl + K focuses search even if another input is focused
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent(FOCUS_SEARCH_EVENT));
        return;
      }

      // Ignore modified combos (other than Shift) and any typing in form controls
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      // Global shortcuts that work even before a track is selected
      if (event.key === '/') {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent(FOCUS_SEARCH_EVENT));
        return;
      }

      if (event.key === '?') {
        event.preventDefault();
        onToggleShortcuts?.();
        return;
      }

      if (event.key === 'q' || event.key === 'Q') {
        event.preventDefault();
        setQueueOpen(!queueOpen);
        return;
      }

      if (event.key === 's' || event.key === 'S') {
        event.preventDefault();
        toggleShuffle();
        return;
      }

      if (event.key === 'r' || event.key === 'R') {
        event.preventDefault();
        cycleRepeat();
        return;
      }

      if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        toggleMute();
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setVolume(Math.min(1, Math.round((volume + 0.05) * 100) / 100));
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setVolume(Math.max(0, Math.round((volume - 0.05) * 100) / 100));
        return;
      }

      // Track-specific playback shortcuts
      if (!currentTrack) return;

      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.shiftKey && event.key === 'ArrowRight') {
        event.preventDefault();
        nextTrack();
      } else if (event.shiftKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        prevTrack();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        seekBy(5);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        seekBy(-5);
      } else if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        nextTrack();
      } else if (event.key === 'p' || event.key === 'P') {
        event.preventDefault();
        prevTrack();
      } else if (event.key === 'l' || event.key === 'L') {
        event.preventDefault();
        void toggleFavorite(currentTrack.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentTrack,
    volume,
    queueOpen,
    togglePlay,
    seekBy,
    nextTrack,
    prevTrack,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
    setQueueOpen,
    toggleFavorite,
    onToggleShortcuts,
    onEscape,
  ]);
}
