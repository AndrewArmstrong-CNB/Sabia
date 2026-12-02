export const FULLSCREEN_CHANGE_EVENT = 'sabia:fullscreen-change';

export const isFullScreen = (): Promise<boolean> =>
  Promise.resolve(typeof document !== 'undefined' && document.fullscreenElement !== null);

export const setFullScreen = async (next: boolean): Promise<void> => {
  if (typeof document === 'undefined') {
    return;
  }
  if (next) {
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      // User-gesture or permissions can deny; the UI tolerates a stale flag.
    }
  } else if (document.fullscreenElement !== null) {
    try {
      await document.exitFullscreen();
    } catch {
      // Same as above.
    }
  }
  window.dispatchEvent(new CustomEvent(FULLSCREEN_CHANGE_EVENT, { detail: next }));
};
