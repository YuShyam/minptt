import type { BbsAccountState, BbsSnapshot } from '../bbs/session';

export type BbsAccountStateInput = Pick<BbsSnapshot, 'isAuthenticated'> &
  Partial<
    Pick<
      BbsSnapshot,
      'status' | 'hasSavedCredentials' | 'accountState' | 'isReconnecting' | 'savedUsername' | 'username'
    >
  >;

/**
 * Canonical 4-state account & connection resolver shared across UI components.
 * Kept in a pure type-only leaf module so callers neither pull in `pttBbsSession`
 * nor break partial `vi.mock('../hooks/useBbsSession')` unit test stubs.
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
