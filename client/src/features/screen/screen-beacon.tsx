import { useEffect } from 'react';

import { isScreenMode, startScreenBeacon } from './screen-mode';

/** Lives for the whole life of a screen window, across the idle page and playback. */
export const ScreenBeacon = () => {
  useEffect(() => (isScreenMode() ? startScreenBeacon() : undefined), []);

  return null;
};
