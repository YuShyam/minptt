import type { UpdateProvider } from '../types';

/**
 * Zero-network no-op provider used automatically on store-managed channels
 * (`playstore`, `appstore`) or whenever self-update is disabled via
 * `VITE_ENABLE_SELF_UPDATE=false`.
 */
export const noopUpdateProvider: UpdateProvider = {
  id: 'noop',
  supportsAutoCheck: false,
  async checkForUpdate() {
    return null;
  },
};
