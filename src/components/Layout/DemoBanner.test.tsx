// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setDemoModeOverrideForTests } from '../../lib/demoMode';
import { GITHUB_REPO_URL } from '../../lib/legalLinks';
import { DemoBanner } from './DemoBanner';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe('DemoBanner', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.sessionStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    setDemoModeOverrideForTests(null);
  });

  it('renders nothing outside demo mode', () => {
    setDemoModeOverrideForTests({ demoMode: false });
    act(() => {
      root.render(<DemoBanner />);
    });
    expect(container.innerHTML).toBe('');
  });

  it('renders a GitHub Star link in demo mode alongside download and site links', () => {
    setDemoModeOverrideForTests({ demoMode: true, channel: 'stable' });
    act(() => {
      root.render(<DemoBanner />);
    });
    const starLink = container.querySelector(
      '[data-testid="demo-banner-github-star"]',
    ) as HTMLAnchorElement | null;
    expect(starLink).not.toBeNull();
    expect(starLink?.href).toBe(GITHUB_REPO_URL);
    expect(starLink?.target).toBe('_blank');
    expect(starLink?.rel).toContain('noopener');
  });
});
