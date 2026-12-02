import { z } from 'zod';

import { t } from '@/i18n';

import { invoke, listen, type UnlistenFn } from './runtime';
import { playbackLocationStateSchema, type playbackPlayerSchema } from './schemas';

const SESSION_PLAYBACK_URL = '/playback?session=1';

const playbackSessionSchema = playbackLocationStateSchema.extend({
  queuePlayback: z.boolean(),
});

export type PlaybackPlayer = z.infer<typeof playbackPlayerSchema>;
export type PlaybackSession = z.infer<typeof playbackSessionSchema>;
export type PlaybackTarget = Window | null | undefined;

const parseSession = (value: unknown): PlaybackSession => playbackSessionSchema.parse(value);

export const isSessionPlayback = (): boolean =>
  window.location.pathname === '/playback' &&
  new URLSearchParams(window.location.search).has('session');

export const loadPlaybackSession = async (): Promise<PlaybackSession | null> => {
  const value = await invoke('load_playback_session');
  return value === null ? null : parseSession(value);
};

export const savePlaybackSession = async (session: PlaybackSession): Promise<PlaybackSession> =>
  parseSession(await invoke('save_playback_session', { session }));

export const onPlaybackSessionChanged = async (
  callback: (session: PlaybackSession) => void,
): Promise<UnlistenFn> =>
  await listen<unknown>('playback-session-changed', ({ payload }) =>
    callback(parseSession(payload)),
  );

export const reservePlaybackTarget = (): PlaybackTarget => {
  if (isSessionPlayback()) {
    return null;
  }
  return window.open(SESSION_PLAYBACK_URL, 'sabia-playback') ?? undefined;
};

export const showPlaybackTarget = (target: PlaybackTarget): Promise<void> => {
  if (!target) {
    return Promise.reject(new Error(t('playback.usePlaybackLauncher.browserBlockedPlaybackTab')));
  }
  target.focus();
  return Promise.resolve();
};
