import { useEffect } from 'react';

import { convertFileSrc } from '@/bridge/media';
import { getAudioPaths } from '@/bridge/playback-commands';
import { loadQuizSample, type QuizSample } from '@/bridge/quiz';

const WATCH_MS = 25;

export type SampleTarget = { round: number; phase: 'question' | 'reveal' };

/** The stems of the song, cued at `from`. The vocals are left out when the song has none. */
const cue = async (sample: QuizSample, from: number): Promise<HTMLAudioElement[]> => {
  const paths = await getAudioPaths(sample.fileHash);
  const players: HTMLAudioElement[] = [];
  for (const path of [paths.instrumental, paths.vocals]) {
    if (path !== null && path !== '') {
      const audio = new Audio(convertFileSrc(path));
      audio.currentTime = from;
      players.push(audio);
    }
  }

  return players;
};

/**
 * Plays the music of a question on this computer. While a question is open it
 * runs from the start of the sample up to its pause point; the missing word of
 * a lyric stays silent. Once the answer is revealed, music that has more to
 * play continues from the pause point.
 */
export const useQuizSample = (target: SampleTarget | null) => {
  const round = target?.round;
  const phase = target?.phase;

  useEffect(() => {
    if (round === undefined || phase === undefined) {
      return undefined;
    }
    const abort = new AbortController();
    const players: HTMLAudioElement[] = [];
    let watcher: number | undefined;

    void (async () => {
      const sample = await loadQuizSample();
      if (sample === null) {
        return;
      }
      const stopAt = phase === 'question' ? sample.pauseSecs : sample.resumeUntilSecs;
      if (stopAt === null) {
        return;
      }
      const cued = await cue(sample, phase === 'question' ? sample.startSecs : sample.pauseSecs);
      if (abort.signal.aborted) {
        return;
      }
      players.push(...cued);
      await Promise.all(players.map(async (audio) => await audio.play()));
      watcher = window.setInterval(() => {
        if (players.some((audio) => audio.currentTime >= stopAt)) {
          for (const audio of players) {
            audio.pause();
          }
          window.clearInterval(watcher);
        }
      }, WATCH_MS);
    })().catch(() => undefined);

    return () => {
      abort.abort();
      window.clearInterval(watcher);
      for (const audio of players) {
        audio.pause();
      }
    };
  }, [round, phase]);
};
