import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';

import {
  getActiveTv,
  loadTvSessions,
  onTvSessionsChanged,
  setActiveTv,
  subscribeActiveTv,
} from '@/bridge/tv';
import { TV_SESSIONS } from '@/shared/query-keys';

const POLL_MS = 10_000;

export const useActiveTv = (): string | null =>
  useSyncExternalStore(subscribeActiveTv, getActiveTv);

/** Apple TVs currently open. A TV that goes away drops out of the list on the next check. */
export function useTvSessions() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: TV_SESSIONS,
    queryFn: loadTvSessions,
    refetchInterval: POLL_MS,
  });

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void onTvSessionsChanged((sessions) => queryClient.setQueryData(TV_SESSIONS, sessions)).then(
      (stop) => {
        if (cancelled) {
          stop();
          return undefined;
        }
        unlisten = stop;
        return undefined;
      },
    );

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [queryClient]);

  const sessions = query.data;
  const active = useActiveTv();
  useEffect(() => {
    if (sessions !== undefined && active !== null && !sessions.some((tv) => tv.id === active)) {
      setActiveTv(null);
    }
  }, [active, sessions]);

  return sessions ?? [];
}

export function useSelectTvSession() {
  const queryClient = useQueryClient();

  return (id: string | null) => {
    setActiveTv(id);
    void queryClient.invalidateQueries();
  };
}
