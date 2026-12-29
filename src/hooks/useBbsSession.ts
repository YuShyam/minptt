import { useSyncExternalStore } from 'react';
import {
  pttBbsSession,
  type BbsAccountState,
  type BbsSessionSnapshot,
  type BbsSnapshot,
} from '../bbs/session';

export type { BbsAccountState, BbsSessionSnapshot, BbsSnapshot };
export { resolveBbsAccountState, type BbsAccountStateInput } from '../lib/bbsAccountState';

const subscribe = (onStoreChange: () => void) => pttBbsSession.subscribe(() => onStoreChange());
const getSnapshot = () => pttBbsSession.getSnapshot();

export function useBbsSession(): BbsSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
