import { describe, it, expect } from 'vitest';
import {
  activeRooms,
  buildActivity,
  createdRooms,
  filterRooms,
  recentRooms,
  sharedRooms,
  starredRooms,
  timeAgo,
  trashedRooms,
  updateRoom,
} from './rooms';

const NOW = 1_700_000_000_000;
const MIN = 60_000;
const docs = [
  { id: 'a', title: 'Alpha', lastOpened: NOW - 10 * MIN },
  { id: 'b', title: 'Beta notes', lastOpened: NOW - 2 * MIN, createdAt: NOW - 60 * MIN },
  { id: 'c', title: 'Gamma' },
];

describe('recentRooms', () => {
  it('puts the latest opened first and never-opened rooms last', () => {
    expect(recentRooms(docs).map((d) => d.id)).toEqual(['b', 'a', 'c']);
    expect(recentRooms(docs, 2).map((d) => d.id)).toEqual(['b', 'a']);
  });

  it('does not reorder the list it was given', () => {
    recentRooms(docs);
    expect(docs.map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('filterRooms', () => {
  it('matches title or id, ignoring case', () => {
    expect(filterRooms(docs, 'NOTES').map((d) => d.id)).toEqual(['b']);
    expect(filterRooms(docs, 'c').map((d) => d.id)).toEqual(['c']);
    expect(filterRooms(docs, '  ')).toBe(docs);
  });
});

describe('buildActivity', () => {
  it('lists people editing now first, then rooms opened or created here', () => {
    const live = [{ docId: 'a', people: [{ siteId: 7, name: 'Ada' }, { siteId: 3, name: 'Me' }] }];
    const items = buildActivity(docs, live, { now: NOW, selfSiteId: 3 });
    expect(items.map((i) => `${i.who} ${i.verb} ${i.title}`)).toEqual([
      'Ada is editing Alpha',
      'You opened Beta notes',
      'You opened Alpha',
      'You created Beta notes',
    ]);
    expect(items[0].live).toBe(true);
  });

  it('names a live room by its id when this browser does not know it', () => {
    const items = buildActivity([], [{ docId: 'x-1', people: [{ siteId: 9, name: '' }] }], { now: NOW });
    expect(items[0]).toMatchObject({ who: 'User 9', title: 'x-1', docId: 'x-1' });
  });

  it('shows a room opened right after it was created only as created', () => {
    const fresh = [{ id: 'n', title: 'New', createdAt: NOW - 5000, lastOpened: NOW - 4000 }];
    expect(buildActivity(fresh, [], { now: NOW }).map((i) => i.verb)).toEqual(['created']);
  });

  it('keeps at most `limit` items', () => {
    expect(buildActivity(docs, [], { now: NOW, limit: 1 })).toHaveLength(1);
  });
});

describe('timeAgo', () => {
  it('reads like the mock-up', () => {
    expect(timeAgo(NOW - 10_000, NOW)).toBe('just now');
    expect(timeAgo(NOW - 2 * MIN, NOW)).toBe('2 min ago');
    expect(timeAgo(NOW - 60 * MIN, NOW)).toBe('1 h ago');
    expect(timeAgo(NOW - 24 * 60 * MIN, NOW)).toBe('Yesterday');
    expect(timeAgo(NOW - 3 * 24 * 60 * MIN, NOW)).toBe('3 days ago');
    expect(timeAgo(undefined, NOW)).toBe('Not opened yet');
  });
});

describe('home screen room lists', () => {
  const list = [
    { id: 'demo', title: 'Live Collab Demo' },
    { id: 'mine', title: 'Mine', createdAt: 1, starred: true },
    { id: 'theirs', title: 'Theirs', lastOpened: 5 },
    { id: 'old', title: 'Old', trashed: true, trashedAt: 9, createdAt: 2 },
    { id: 'older', title: 'Older', trashed: true, trashedAt: 3 },
  ];

  it('splits rooms by where they came from, leaving the trash out', () => {
    expect(activeRooms(list).map((d) => d.id)).toEqual(['demo', 'mine', 'theirs']);
    expect(createdRooms(list).map((d) => d.id)).toEqual(['mine']);
    expect(sharedRooms(list).map((d) => d.id)).toEqual(['theirs']);
    expect(starredRooms(list).map((d) => d.id)).toEqual(['mine']);
    expect(trashedRooms(list).map((d) => d.id)).toEqual(['old', 'older']);
  });

  it('stars, trashes and restores a room', () => {
    let docs = updateRoom(list, 'theirs', 'star');
    expect(docs.find((d) => d.id === 'theirs').starred).toBe(true);
    docs = updateRoom(docs, 'theirs', 'trash', 42);
    expect(docs.find((d) => d.id === 'theirs')).toMatchObject({ trashed: true, trashedAt: 42, starred: false });
    docs = updateRoom(docs, 'theirs', 'restore');
    const restored = docs.find((d) => d.id === 'theirs');
    expect(restored.trashed).toBeUndefined();
    expect(restored.trashedAt).toBeUndefined();
  });

  it('deletes only rooms in the trash, and never the last room', () => {
    expect(updateRoom(list, 'mine', 'delete')).toBe(list);
    expect(updateRoom(list, 'old', 'delete').map((d) => d.id)).not.toContain('old');
    const one = [{ id: 'x', title: 'X', trashed: true }];
    expect(updateRoom(one, 'x', 'delete')).toBe(one);
  });
});
