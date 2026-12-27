import { useSyncExternalStore } from 'react';
import {
  pttBbsSession,
  type BbsAccountState,
  type BbsSessionSnapshot,
  type BbsSnapshot,
} from '../bbs/session';

export type { BbsAccountState, BbsSessionSnapshot, BbsSnapshot };

export type BbsAccountStateInput = Pick<
  BbsSnapshot,
  'isAuthenticated' | 'status' | 'hasSavedCredentials'
> &
  Partial<Pick<BbsSnapshot, 'accountState' | 'isReconnecting' | 'savedUsername' | 'username'>>;

/**
 * Canonical 4-state account & connection resolver shared across UI components.
 * Supports both full `BbsSnapshot` objects and partial test snapshots.
 */
export function resolveBbsAccountState(bbs: BbsAccountStateInput): BbsAccountState {
  if (bbs.isAuthenticated) {
    return 'connected';
  }
  if (bbs.accountState) {
    return bbs.accountState;
  }
  if (!bbs.hasSavedCredentials) {
    return 'logged_out';
  }
  if (bbs.isReconnecting || bbs.status === 'connecting' || bbs.status === 'logging_in') {
    return 'reconnecting';
  }
  return 'offline_ready';
}

const subscribe = (onStoreChange: () => void) => pttBbsSession.subscribe(() => onStoreChange());
const getSnapshot = () => pttBbsSession.getSnapshot();

export function useBbsSession(): BbsSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
