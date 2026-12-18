import { createContext, useContext } from 'react';

export type PlaybackStartupState = {
  /** The song is loaded and its countdown is over: the loading screen can give way to it. */
  started: boolean;
  /** Seconds left of the countdown shown while loading, or `null` when none is pending. */
  countdown: number | null;
};

export type PlaybackStartupActions = {
  markBackgroundReady: (key: string) => void;
};

export const PlaybackStartupStateContext = createContext<PlaybackStartupState | null>(null);
export const PlaybackStartupActionsContext = createContext<PlaybackStartupActions | null>(null);

export function usePlaybackStartupState(): PlaybackStartupState {
  const context = useContext(PlaybackStartupStateContext);
  if (!context) {
    throw new Error('usePlaybackStartupState must be used within a PlaybackStartupProvider');
  }
  return context;
}

export function usePlaybackStartupActions(): PlaybackStartupActions {
  const context = useContext(PlaybackStartupActionsContext);
  if (!context) {
    throw new Error('usePlaybackStartupActions must be used within a PlaybackStartupProvider');
  }
  return context;
}
