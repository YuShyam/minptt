import { useEffect, useState } from 'react';
import { pttBbsSession, type BbsSnapshot } from '../bbs/session';

export function useBbsSession(): BbsSnapshot {
  const [snap, setSnap] = useState<BbsSnapshot>(() => pttBbsSession.getSnapshot());

  useEffect(() => {
    return pttBbsSession.subscribe(setSnap);
  }, []);

  return snap;
}
