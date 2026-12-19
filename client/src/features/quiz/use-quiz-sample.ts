import { useEffect } from 'react';

import { convertFileSrc } from '@/bridge/media';
import { getAudioPaths } from '@/bridge/playback-commands';
import { loadQuizSample } from '@/bridge/quiz';

/**
 * Plays the sample of a "guess the song" question on this computer. `round` is
 * the question to play, or `null` when nothing should play. The stems start
 * together; the vocals are left out when the song has none.
 */
export const useQuizSample = (round: number | null) => {
  useEffect(() => {
    if (round === null) {
      return undefined;
    }
    const abort = new AbortController();
    const players: HTMLAudioElement[] = [];
    let stopTimer: number | undefined;

    void (async () => {
      const sample = await loadQuizSample();
      if (sample === null) {
        return;
      }
      const paths = await getAudioPaths(sample.fileHash);
      if (abort.signal.aborted) {
        return;
      }
      for (const path of [paths.instrumental, paths.vocals]) {
        if (path !== null && path !== '') {
          const audio = new Audio(convertFileSrc(path));
          audio.currentTime = sample.startSecs;
          players.push(audio);
        }
      }
      await Promise.all(players.map(async (audio) => await audio.play()));
      stopTimer = window.setTimeout(() => {
        for (const audio of players) {
          audio.pause();
        }
      }, sample.lengthSecs * 1000);
    })().catch(() => undefined);

    return () => {
      abort.abort();
      window.clearTimeout(stopTimer);
      for (const audio of players) {
        audio.pause();
      }
    };
  }, [round]);
};
