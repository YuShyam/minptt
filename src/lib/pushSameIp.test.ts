import { describe, expect, it } from 'vitest';
import { getSameIpBadgeToneClass } from './pushColorClasses';
import { buildSameIpGroups, EMPTY_SAME_IP_GROUPS, splitPushIpAndTime } from './pushSameIp';

describe('splitPushIpAndTime', () => {
  it('separates IPv4/IPv6 prefixes from timestamps and leaves bare timestamps null', () => {
    expect(splitPushIpAndTime('12/29 15:30')).toEqual({ ip: null, time: '12/29 15:30' });
    expect(splitPushIpAndTime('15:30')).toEqual({ ip: null, time: '15:30' });
    expect(splitPushIpAndTime('')).toEqual({ ip: null, time: '' });
    expect(splitPushIpAndTime('114.32.10.5 12/29 15:30')).toEqual({
      ip: '114.32.10.5',
      time: '12/29 15:30',
    });
    expect(splitPushIpAndTime('2001:DB8::1 15:30')).toEqual({
      ip: '2001:DB8::1',
      time: '15:30',
    });
  });
});

describe('buildSameIpGroups (#66)', () => {
  it('returns the shared empty map singleton when fewer than 2 pushes or no IP is shared', () => {
    expect(buildSameIpGroups([])).toBe(EMPTY_SAME_IP_GROUPS);
    expect(
      buildSameIpGroups([{ userId: 'alice', ipDatetime: '1.2.3.4 12/29 10:00' }]),
    ).toBe(EMPTY_SAME_IP_GROUPS);
    // Same user pushing repeatedly from one IP (including different casing) does not trigger a group
    expect(
      buildSameIpGroups([
        { userId: 'Alice', ipDatetime: '1.2.3.4 12/29 10:00' },
        { userId: 'alice', ipDatetime: '1.2.3.4 12/29 10:01' },
        { userId: 'bob', ipDatetime: '5.6.7.8 12/29 10:02' },
        { userId: 'carol', ipDatetime: '12/29 10:03' },
      ]),
    ).toBe(EMPTY_SAME_IP_GROUPS);
  });

  it('ignores deleted/removed tombstones, empty userIds, non-IP prefixes, and invalid IPv4 octets', () => {
    expect(
      buildSameIpGroups([
        { userId: 'alice', ipDatetime: '1.2.3.4 12/29 10:00' },
        { userId: 'bob', ipDatetime: '1.2.3.4 12/29 10:01', isDeleted: true },
        { userId: 'carol', ipDatetime: '1.2.3.4 12/29 10:02', isRemoved: true },
        { userId: '   ', ipDatetime: '1.2.3.4 12/29 10:03' },
        { userId: 'd1', ipDatetime: '台灣 12/29 10:04' },
        { userId: 'd2', ipDatetime: '台灣 12/29 10:05' },
        { userId: 'e1', ipDatetime: '999.1.1.1 12/29 10:06' },
        { userId: 'e2', ipDatetime: '999.1.1.1 12/29 10:07' },
      ]),
    ).toBe(EMPTY_SAME_IP_GROUPS);
  });

  it('assigns sequential 1-based group indices for 2+ distinct IDs and normalizes IPv6/ID casing', () => {
    const groups = buildSameIpGroups([
      { userId: 'solo', ipDatetime: '9.9.9.9 12/29 10:00' },
      { userId: 'Alice', ipDatetime: '114.32.10.5 12/29 10:01' },
      { userId: 'dave', ipDatetime: '2001:DB8::1 12/29 10:02' },
      { userId: 'alice', ipDatetime: '114.32.10.5 12/29 10:03' },
      { userId: 'Bob', ipDatetime: '114.32.10.5 12/29 10:04' },
      { userId: 'erin', ipDatetime: '2001:db8::1 12/29 10:05' },
      { userId: 'carol', ipDatetime: '114.32.10.5 12/29 10:06' },
    ]);

    expect(groups.size).toBe(2);
    expect(groups.has('9.9.9.9')).toBe(false);
    expect(groups.get('114.32.10.5')).toEqual({
      index: 1,
      ip: '114.32.10.5',
      userIds: ['Alice', 'Bob', 'carol'],
    });
    expect(groups.get('2001:db8::1')).toEqual({
      index: 2,
      ip: '2001:DB8::1',
      userIds: ['dave', 'erin'],
    });
  });

  it('cycles through 4 low-saturation badge tone classes', () => {
    expect(getSameIpBadgeToneClass(1)).toBe(getSameIpBadgeToneClass(5));
    expect(new Set([1, 2, 3, 4].map(getSameIpBadgeToneClass)).size).toBe(4);
  });
});
