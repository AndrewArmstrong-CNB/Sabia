import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { loadQuiz, onQuizChanged } from '@/bridge/quiz';
import { QUIZ } from '@/shared/query-keys';

const CLOCK_TICK_MS = 200;

/**
 * The quiz both the host screen and the phones see. The server owns the clock:
 * each snapshot says how much time was left when it was published, and the
 * countdown runs down from there locally.
 */
export const useQuiz = () => {
  const queryClient = useQueryClient();
  const { data, dataUpdatedAt } = useQuery({ queryKey: QUIZ, queryFn: loadQuiz });
  const [now, setNow] = useState(() => Date.now());
  const counting = data?.phase === 'question';

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void onQuizChanged((next) => queryClient.setQueryData(QUIZ, next)).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
      return undefined;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [queryClient]);

  useEffect(() => {
    if (!counting) {
      return undefined;
    }
    const id = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);

    return () => window.clearInterval(id);
  }, [counting]);

  const remainingMs = counting
    ? Math.max(0, data.remainingMs - Math.max(0, now - dataUpdatedAt))
    : 0;

  return { quiz: data, remainingMs };
};
