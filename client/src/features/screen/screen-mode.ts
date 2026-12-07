/**
 * Screen mode: this browser window is the display connected to a TV or projector.
 * It plays the queue by itself with a calm, uncluttered layout, while people
 * choose songs and control playback from their phones.
 */

const STORAGE_KEY = 'sabia.screen';
const CHANNEL_NAME = 'sabia-screen';
const BEAT_MS = 3000;
const STALE_MS = 8000;

/** Per window, so the operator's own window keeps the regular interface. */
export const isScreenMode = (): boolean => {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

export const enterScreenMode = (): void => {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Without storage the window still shows the screen page; only the playback layout stays regular.
  }
};

/** Where playback returns to when a song ends or fails. */
export const homePath = (): string => (isScreenMode() ? '/screen' : '/');

export const openScreenWindow = (): void => {
  window.open('/screen', 'sabia-screen', 'popup,width=1280,height=720');
};

const openChannel = (): BroadcastChannel | null =>
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);

/** Tells the other windows of this browser that a screen is open, for as long as this one is. */
export const startScreenBeacon = (): (() => void) => {
  const channel = openChannel();
  if (channel === null) {
    return () => undefined;
  }
  const beat = () => channel.postMessage('alive');
  beat();
  const timer = window.setInterval(beat, BEAT_MS);
  const goodbye = () => channel.postMessage('closed');
  window.addEventListener('pagehide', goodbye);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener('pagehide', goodbye);
    goodbye();
    channel.close();
  };
};

/**
 * Whether another window of this browser is acting as the screen. That window
 * starts the queue, so this one must not start it a second time.
 */
export const watchScreenWindow = (onChange: (open: boolean) => void): (() => void) => {
  const channel = openChannel();
  if (channel === null) {
    return () => undefined;
  }
  let expiry: number | undefined;
  channel.onmessage = (event: MessageEvent<unknown>) => {
    window.clearTimeout(expiry);
    if (event.data === 'alive') {
      onChange(true);
      expiry = window.setTimeout(() => onChange(false), STALE_MS);
    } else {
      onChange(false);
    }
  };

  return () => {
    window.clearTimeout(expiry);
    channel.close();
  };
};
