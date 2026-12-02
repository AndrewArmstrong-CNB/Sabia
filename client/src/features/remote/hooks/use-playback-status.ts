import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { loadPlaybackStatus, onPlaybackStatusChanged } from '@/bridge/playback-status';
import { PLAYBACK_STATUS } from '@/shared/query-keys';

/** The host's playback status, kept current by the event bus while the caller is mounted. */
export function usePlaybackStatus() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: PLAYBACK_STATUS, queryFn: loadPlaybackStatus });

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    void onPlaybackStatusChanged((next) => {
      queryClient.setQueryData(PLAYBACK_STATUS, next);
    }).then((fn) => {
      if (cancelled) {
        fn();
        return undefined;
      }
      unlisten = fn;
      return undefined;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [queryClient]);

  return data;
}
