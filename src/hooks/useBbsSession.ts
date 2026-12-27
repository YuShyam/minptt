import { useEffect, useState } from 'react';
import {
  pttBbsSession,
  type BbsAccountState,
  type BbsSessionSnapshot,
  type BbsSnapshot,
} from '../bbs/session';

export type { BbsAccountState, BbsSessionSnapshot, BbsSnapshot };

export function useBbsSession(): BbsSnapshot {
  const [snap, setSnap] = useState<BbsSnapshot>(() => pttBbsSession.getSnapshot());

  useEffect(() => {
    const latest = pttBbsSession.getSnapshot();
    setSnap((prev) => (prev.version === latest.version ? prev : latest));
    return pttBbsSession.subscribe(setSnap);
  }, []);

  return snap;
}
