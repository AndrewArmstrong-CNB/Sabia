import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';

import {
  addPlaybackQueueEntry,
  addPlaylistToQueue,
  clearPlaybackQueue,
  loadPlaybackQueue,
  movePlaybackQueueEntry,
  onPlaybackQueueChanged,
  removePlaybackQueueEntry,
  type PlaybackQueueEntry,
} from '@/bridge/playback-queue';
import type { PlaybackPlayer, PlaybackTarget } from '@/bridge/playback-session';
import { requestQueuePlayback } from '@/bridge/playback-status';
import type { DuetSingers } from '@/bridge/schemas';
import { useMicDevices } from '@/features/microphone/queries/use-mic-devices';
import { duetLineup } from '@/features/playback-queue/duet-lineup';
import { askSingers, DuetCancelled } from '@/features/playback-queue/duet-singers-store';
import { usePlaybackLauncher } from '@/features/playback/hooks/use-playback-launcher';
import {
  preparePlayback,
  type PreparePlaybackInput,
} from '@/features/playback/mutations/use-prepare-playback-mutation';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { t } from '@/i18n';
import { PLAYBACK_QUEUE } from '@/shared/query-keys';
import type { Song } from '@/types/Song';

export function usePlaybackQueueQuery() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: PLAYBACK_QUEUE, queryFn: loadPlaybackQueue });

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void onPlaybackQueueChanged((entries) => {
      queryClient.setQueryData(PLAYBACK_QUEUE, entries);
    }).then((stop) => {
      if (cancelled) {
        stop();
        return undefined;
      }
      unlisten = stop;
      void queryClient.invalidateQueries({ queryKey: PLAYBACK_QUEUE });
      return undefined;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [queryClient]);

  return query;
}

type AddPlaybackQueueEntryInput = PreparePlaybackInput & {
  position?: 'top' | 'bottom';
  singers?: DuetSingers;
};

export function useAddPlaybackQueueEntry() {
  const queryClient = useQueryClient();
  const profile = useCurrentProfile();

  return useMutation({
    mutationFn: async ({ song, tempo, keyOffset, position, singers }: AddPlaybackQueueEntryInput) =>
      await addPlaybackQueueEntry({
        fileHash: song.file_hash,
        tempo,
        keyOffset,
        addToFront: position === 'top',
        addedBy: profile,
        // A duet asks who sings each part; any other song goes straight in.
        singers: singers ?? (await askSingers(song)),
      }),
    onSuccess: (entries) => queryClient.setQueryData(PLAYBACK_QUEUE, entries),
    onError: (error: Error) => {
      if (!(error instanceof DuetCancelled)) {
        toast.error(
          t('playbackQueue.usePlaybackQueue.couldNotAddSongToQueue', { value1: error.message }),
        );
      }
    },
  });
}

/** Queues a playlist for a playback surface elsewhere (a TV, or the host of this phone). */
export function useQueuePlaylist() {
  const profile = useCurrentProfile();

  return useMutation({
    mutationFn: async ({
      playlist,
      addToFront,
      start,
    }: {
      playlist: string;
      addToFront: boolean;
      start: boolean;
    }) => {
      await addPlaylistToQueue({ playlist, addToFront, addedBy: profile });
      if (start) {
        await requestQueuePlayback();
      }
    },
    onError: (error: Error) =>
      toast.error(
        t('playbackQueue.usePlaybackQueue.couldNotAddSongToQueue', { value1: error.message }),
      ),
  });
}

export function useMovePlaybackQueueEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, targetIndex }: { id: string; targetIndex: number }) =>
      movePlaybackQueueEntry(id, targetIndex),
    onMutate: async ({ id, targetIndex }) => {
      await queryClient.cancelQueries({ queryKey: PLAYBACK_QUEUE });
      const previous = queryClient.getQueryData<PlaybackQueueEntry[]>(PLAYBACK_QUEUE);
      if (previous !== undefined) {
        const entries = [...previous];
        const sourceIndex = entries.findIndex((entry) => entry.id === id);
        if (sourceIndex >= 0) {
          const [entry] = entries.splice(sourceIndex, 1);
          entries.splice(targetIndex, 0, entry);
          queryClient.setQueryData(PLAYBACK_QUEUE, entries);
        }
      }
      return { previous };
    },
    onSuccess: (entries) => queryClient.setQueryData(PLAYBACK_QUEUE, entries),
    onError: (error: Error, _input, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(PLAYBACK_QUEUE, context.previous);
      }
      toast.error(
        t('playbackQueue.usePlaybackQueue.couldNotReorderQueue', { value1: error.message }),
      );
    },
  });
}

export function useRemovePlaybackQueueEntry() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: removePlaybackQueueEntry,
    onSuccess: (entries) => queryClient.setQueryData(PLAYBACK_QUEUE, entries),
    onError: (error: Error) =>
      toast.error(
        t('playbackQueue.usePlaybackQueue.couldNotRemoveSongFromQueue', { value1: error.message }),
      ),
  });
}

export function useClearPlaybackQueue() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: clearPlaybackQueue,
    onSuccess: (entries) => queryClient.setQueryData(PLAYBACK_QUEUE, entries),
    onError: (error: Error) =>
      toast.error(
        t('playbackQueue.usePlaybackQueue.couldNotClearQueue', { value1: error.message }),
      ),
  });
}

type StartInput = {
  next: () => Promise<PlaybackQueueEntry>;
  target: PlaybackTarget;
  players: PlaybackPlayer[];
};

type StartResult = {
  id: string;
  song: Song;
  entries: PlaybackQueueEntry[];
  target: PlaybackTarget;
  players: PlaybackPlayer[];
  queuedBy: string | undefined;
};

export function useStartNextPlaybackQueueSong(entries: PlaybackQueueEntry[]) {
  const queryClient = useQueryClient();
  const { launch, reserveTarget } = usePlaybackLauncher();
  const microphones = useMicDevices();
  const profile = useCurrentProfile();
  const { mutate, isLoading } = useMutation({
    mutationFn: async ({ next, target, players }: StartInput): Promise<StartResult> => {
      const entry = await next();
      const song = await preparePlayback({
        song: entry.song,
        tempo: entry.tempo,
        keyOffset: entry.keyOffset,
      });
      const nextEntries = await removePlaybackQueueEntry(entry.id);
      return {
        id: entry.id,
        song,
        entries: nextEntries,
        target,
        players,
        queuedBy: entry.addedBy,
      };
    },
    onSuccess: ({ id, song, entries: nextEntries, target, players, queuedBy }) => {
      queryClient.setQueryData(PLAYBACK_QUEUE, nextEntries);
      void launch(
        {
          song,
          queuePlayback: true,
          playbackId: id,
          queuedBy,
          players: players.length > 0 ? players : undefined,
        },
        target,
      );
    },
    onError: (error: Error, { target }) => {
      target?.close();
      toast.error(
        t('playbackQueue.usePlaybackQueue.couldNotStartQueuedSong', { value1: error.message }),
      );
    },
  });

  const playNext = useCallback(
    (players: PlaybackPlayer[] = []) => {
      if (entries.length === 0 || isLoading) {
        return;
      }
      const target = reserveTarget();
      if (target === undefined) {
        return;
      }
      // Players chosen by hand win; a queued duet otherwise gets its two singers.
      const lineup = players.length > 0 ? players : duetLineup(entries[0].singers, microphones);
      mutate({ next: () => Promise.resolve(entries[0]), target, players: lineup });
    },
    [entries, isLoading, microphones, mutate, reserveTarget],
  );

  /** Puts a whole playlist ahead of what is queued and starts it in this browser. */
  const playPlaylist = (playlist: string) => {
    const target = reserveTarget();
    if (target === undefined) {
      return;
    }
    const next = async () =>
      (await addPlaylistToQueue({ playlist, addToFront: true, addedBy: profile }))[0];
    mutate({ next, target, players: [] });
  };

  return { playNext, playPlaylist, isPreparing: isLoading };
}
