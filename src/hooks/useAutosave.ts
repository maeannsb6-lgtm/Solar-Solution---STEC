import { useEffect, useRef, useState } from 'react';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function useAutosave<T>(value: T, save: (value: T) => Promise<void>, delay = 800) {
  const [status, setStatus] = useState<SaveState>('idle');
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setStatus('saving');
    const timer = window.setTimeout(() => {
      void save(value).then(() => setStatus('saved')).catch(() => setStatus('error'));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [delay, save, value]);

  return status;
}
