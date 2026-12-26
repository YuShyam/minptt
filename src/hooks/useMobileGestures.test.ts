import { describe, expect, it } from 'vitest';
import {
  PTR_MAX_PULL,
  PTR_THRESHOLD,
  SWIPE_BACK_DISTANCE,
  computeDampedPull,
  shouldTriggerSwipeBack,
} from './useMobileGestures';

describe('mobile gesture helpers', () => {
  it('computes smooth damped pull-to-refresh distances bounded by max pull', () => {
    expect(computeDampedPull(-20)).toBe(0);
    expect(computeDampedPull(0)).toBe(0);
    expect(computeDampedPull(60)).toBeGreaterThan(0);
    expect(computeDampedPull(60)).toBeLessThan(PTR_THRESHOLD);
    expect(computeDampedPull(140)).toBeGreaterThanOrEqual(PTR_THRESHOLD);
    expect(computeDampedPull(1000)).toBeLessThanOrEqual(PTR_MAX_PULL);
  });

  it('triggers swipe-back on long drag or fast flick, and ignores short slow drags', () => {
    expect(shouldTriggerSwipeBack(SWIPE_BACK_DISTANCE, 400)).toBe(true);
    expect(shouldTriggerSwipeBack(55, 80)).toBe(true); // fast flick: 0.68 px/ms
    expect(shouldTriggerSwipeBack(55, 300)).toBe(false); // slow short drag
    expect(shouldTriggerSwipeBack(25, 20)).toBe(false); // too short even if fast
  });
});
