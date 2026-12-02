import { z } from 'zod';

import { listen, type UnlistenFn } from './runtime';

export { getActiveTv, setActiveTv, subscribeActiveTv } from './runtime';

const tvSessionSchema = z.object({
  id: z.string(),
  name: z.string(),
  nowPlaying: z.string().nullable().optional(),
});

export type TvSession = z.infer<typeof tvSessionSchema>;

const tvSessionsSchema = z.array(tvSessionSchema);

/** Apple TVs that are open right now, each with its own queue. */
export const loadTvSessions = async (): Promise<TvSession[]> => {
  const response = await fetch('/api/tv');
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return tvSessionsSchema.parse(await response.json());
};

export const onTvSessionsChanged = async (
  callback: (sessions: TvSession[]) => void,
): Promise<UnlistenFn> =>
  await listen<unknown>('tvs-changed', ({ payload }) => {
    const parsed = tvSessionsSchema.safeParse(payload);
    if (parsed.success) {
      callback(parsed.data);
    }
  });
