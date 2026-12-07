/**
 * Which sound output this browser plays through (a TV over HDMI, a mixer, ...).
 * It is kept per browser, because the choice belongs to the computer that is playing.
 */

const STORAGE_KEY = 'sabia.audio-output';
const CHANGED = 'sabia:audio-output';

export type AudioOutput = { id: string; label: string };

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

export const watchDevices = (listener: () => void): (() => void) => {
  const available = mediaDevices();
  available?.addEventListener('devicechange', listener);

  return () => available?.removeEventListener('devicechange', listener);
};

export const outputSelectionSupported = (): boolean =>
  typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

export const getSavedOutput = (): string => {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

/** An empty id is the system default. */
export const saveOutput = (id: string): void => {
  try {
    if (id === '') {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, id);
    }
  } catch {
    // The choice still applies to the sound that is playing now.
  }
  window.dispatchEvent(new Event(CHANGED));
};

/** Absent where the page is not a secure context. */
const mediaDevices = (): MediaDevices | undefined =>
  'mediaDevices' in navigator ? navigator.mediaDevices : undefined;

export const listOutputs = async (): Promise<AudioOutput[]> => {
  const available = mediaDevices();
  if (available === undefined) {
    return [];
  }
  const devices = await available.enumerateDevices();

  return devices
    .filter(
      (device) =>
        device.kind === 'audiooutput' && device.deviceId !== 'default' && device.deviceId !== '',
    )
    .map((device, index) => ({
      id: device.deviceId,
      label: device.label === '' ? `Saída ${index + 1}` : device.label,
    }));
};

/**
 * Browsers only list sound outputs once the page was allowed to use a device; asking for the
 * microphone for a moment is the way to get that permission. The stream is dropped at once.
 */
export const allowListingOutputs = async (): Promise<void> => {
  const available = mediaDevices();
  if (available === undefined) {
    return;
  }
  const stream = await available.getUserMedia({ audio: true });
  for (const track of stream.getTracks()) {
    track.stop();
  }
};

const route = async (context: SinkContext): Promise<void> => {
  if (context.setSinkId === undefined || context.state === 'closed') {
    return;
  }
  try {
    await context.setSinkId(getSavedOutput());
  } catch {
    // A device that was unplugged: the sound stays on the default output.
  }
};

/** Sends a context's sound to the chosen output now, and again whenever the choice changes. */
export const followOutput = (context: AudioContext): (() => void) => {
  const apply = () => void route(context);
  apply();
  window.addEventListener(CHANGED, apply);
  mediaDevices()?.addEventListener('devicechange', apply);

  return () => {
    window.removeEventListener(CHANGED, apply);
    mediaDevices()?.removeEventListener('devicechange', apply);
  };
};
