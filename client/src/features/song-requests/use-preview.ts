import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { t } from '@/i18n';

/** One 30 second sample at a time: the address playing, and what starts, stops or switches it. */
export function usePreview() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    const element = new Audio();
    const end = () => setPlaying(null);
    const fail = () => {
      setPlaying(null);
      toast.error(t('requests.preview.failed'));
    };
    element.addEventListener('ended', end);
    element.addEventListener('error', fail);
    audio.current = element;

    return () => {
      element.pause();
      element.removeEventListener('ended', end);
      element.removeEventListener('error', fail);
      audio.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    audio.current?.pause();
    setPlaying(null);
  }, []);

  const toggle = useCallback(
    (url: string) => {
      const element = audio.current;
      if (element === null) {
        return;
      }
      if (playing === url) {
        stop();
        return;
      }
      element.src = url;
      setPlaying(url);
      element.play().catch(() => {
        setPlaying(null);
        toast.error(t('requests.preview.failed'));
      });
    },
    [playing, stop],
  );

  return { playing, toggle, stop };
}
