import { useState } from 'react';

/** Shows the pending slider value while the saved setting catches up. */
export const useQueueCountdown = (saved: number): [number, (seconds: number) => void] => {
  const [pending, setPending] = useState<number | null>(null);

  return [pending ?? saved, setPending];
};
