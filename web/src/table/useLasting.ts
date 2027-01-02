import { useEffect, useState } from 'react';

/** What takes less (ms) is not worth saying: it would be gone before it is read. */
const A_MOMENT = 500;

/** Whether `on` has been so for a moment by now. */
export function useLasting(on: boolean): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLasting(true), A_MOMENT);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [on]);
  return on && lasting;
}
