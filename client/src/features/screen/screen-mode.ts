/**
 * Screen mode: this browser window is the display connected to a TV or projector.
 * It is a TV session of its own, with its own queue that the operator controls from
 * the main window, while people choose songs and control playback from their phones.
 */

const STORAGE_KEY = 'sabia.screen';
const TV_KEY = 'sabia.screen-tv';
const SCORING_OFF_KEY = 'sabia.screen-scoring-off';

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

/** Every screen window is a new session; its id is named in the address, so a reload keeps it. */
export const openScreenWindow = (): void => {
  const id = crypto.randomUUID();
  window.open(`/screen?tv=${id}`, `sabia-screen-${id}`, 'popup,width=1280,height=720');
};

/** The TV session of this window: the one in the address, else the one it already had, else a new one. */
export const screenSessionId = (): string => {
  const named = new URL(window.location.href).searchParams.get('tv');
  try {
    const id = named ?? window.sessionStorage.getItem(TV_KEY) ?? crypto.randomUUID();
    window.sessionStorage.setItem(TV_KEY, id);
    return id;
  } catch {
    return named ?? crypto.randomUUID();
  }
};

export const screenSessionName = (id: string): string => `Tela ${id.slice(0, 4).toUpperCase()}`;

/** Whether singing is scored in this window. A screen can run without scores; any other window always scores. */
export const isScoringEnabled = (): boolean => {
  try {
    return !isScreenMode() || window.sessionStorage.getItem(SCORING_OFF_KEY) !== '1';
  } catch {
    return true;
  }
};

export const setScoringEnabled = (enabled: boolean): void => {
  try {
    if (enabled) {
      window.sessionStorage.removeItem(SCORING_OFF_KEY);
    } else {
      window.sessionStorage.setItem(SCORING_OFF_KEY, '1');
    }
  } catch {
    // Without storage the choice only lasts until the page reloads.
  }
};
