import { useEffect, useEffectEvent, useState } from 'react';

/**
 * Seconds until the next automatic refresh (EXP-010). It runs while mounted: the list mounts it only when idle,
 * so every refresh, automatic or manual, restarts it (EXP-011).
 */
export function Countdown({ seconds, onElapsed }: { seconds: number; onElapsed: () => void }) {
  const [left, setLeft] = useState(seconds);
  const tick = useEffectEvent(() => {
    if (left > 1) {
      setLeft(left - 1);
    } else {
      setLeft(seconds);
      onElapsed();
    }
  });
  useEffect(() => {
    const timer = setInterval(() => tick(), 1000);
    return () => clearInterval(timer);
  }, []);
  // Hidden from screen readers: it sits in a status region, which would announce every second.
  return <span aria-hidden="true">Auto refresh in {left} sec.</span>;
}
