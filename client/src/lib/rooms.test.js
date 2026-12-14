import { describe, it, expect } from 'vitest';
import {
  activeRooms,
  buildActivity,
  createdRooms,
  filterRooms,
  legacyNames,
  recentRooms,
  rememberRoom,
  roomsFromLegacyDocuments,
  sharedRooms,
  starredRooms,
  timeAgo,
  trashedRooms,
  updateRoom,
} from './rooms';

const NOW = 1_700_000_000_000;
const MIN = 60_000;
const rooms = [
  { id: 'a', name: 'Alpha', lastOpened: NOW - 10 * MIN },
  { id: 'b', name: 'Beta notes', lastOpened: NOW - 2 * MIN, createdAt: NOW - 60 * MIN },
  { id: 'c', name: 'Gamma' },
];

describe('recentRooms', () => {
  it('puts the latest opened first and never-opened rooms last', () => {
    expect(recentRooms(rooms).map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(recentRooms(rooms, 2).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('does not reorder the list it was given', () => {
    recentRooms(rooms);
    expect(rooms.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('filterRooms', () => {
  it('matches name or id, ignoring case', () => {
    expect(filterRooms(rooms, 'NOTES').map((r) => r.id)).toEqual(['b']);
    expect(filterRooms(rooms, 'c').map((r) => r.id)).toEqual(['c']);
    expect(filterRooms(rooms, '  ')).toBe(rooms);
  });
});

describe('buildActivity', () => {
  it('lists who is editing which document now, then rooms opened or created here', () => {
    const live = [
      {
        roomId: 'a',
        name: 'Alpha',
        people: [
          { siteId: 7, name: 'Ada', docId: 'a-1', docTitle: 'Plan' },
          { siteId: 3, name: 'Me', docId: 'a-1', docTitle: 'Plan' },
        ],
      },
    ];
    const items = buildActivity(rooms, live, { now: NOW, selfSiteId: 3 });
    expect(items.map((i) => `${i.who} ${i.verb} ${i.doc ? `${i.doc} in ` : ''}${i.title}`)).toEqual([
      'Ada is editing Plan in Alpha',
      'You opened Beta notes',
      'You opened Alpha',
      'You created Beta notes',
    ]);
    expect(items[0]).toMatchObject({ live: true, roomId: 'a', docId: 'a-1' });
  });

  it('names a live room by its id when nothing else is known', () => {
    const items = buildActivity([], [{ roomId: 'x-1', people: [{ siteId: 9, name: '', docId: 'd' }] }], { now: NOW });
    expect(items[0]).toMatchObject({ who: 'User 9', title: 'x-1', doc: 'd' });
  });

  it('shows a room opened right after it was created only as created', () => {
    const fresh = [{ id: 'n', name: 'New', createdAt: NOW - 5000, lastOpened: NOW - 4000 }];
    expect(buildActivity(fresh, [], { now: NOW }).map((i) => i.verb)).toEqual(['created']);
  });

  it('keeps at most `limit` items', () => {
    expect(buildActivity(rooms, [], { now: NOW, limit: 1 })).toHaveLength(1);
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
    { id: 'workspace', name: 'My workspace' },
    { id: 'mine', name: 'Mine', createdAt: 1, starred: true },
    { id: 'theirs', name: 'Theirs', lastOpened: 5 },
    { id: 'old', name: 'Old', trashed: true, trashedAt: 9, createdAt: 2 },
    { id: 'older', name: 'Older', trashed: true, trashedAt: 3 },
  ];

  it('splits rooms by where they came from, leaving the trash out', () => {
    expect(activeRooms(list).map((r) => r.id)).toEqual(['workspace', 'mine', 'theirs']);
    expect(createdRooms(list).map((r) => r.id)).toEqual(['mine']);
    expect(sharedRooms(list).map((r) => r.id)).toEqual(['theirs']);
    expect(starredRooms(list).map((r) => r.id)).toEqual(['mine']);
    expect(trashedRooms(list).map((r) => r.id)).toEqual(['old', 'older']);
  });

  it('stars, trashes and restores a room', () => {
    let next = updateRoom(list, 'theirs', 'star');
    expect(next.find((r) => r.id === 'theirs').starred).toBe(true);
    next = updateRoom(next, 'theirs', 'trash', 42);
    expect(next.find((r) => r.id === 'theirs')).toMatchObject({ trashed: true, trashedAt: 42, starred: false });
    next = updateRoom(next, 'theirs', 'restore');
    const restored = next.find((r) => r.id === 'theirs');
    expect(restored.trashed).toBeUndefined();
    expect(restored.trashedAt).toBeUndefined();
  });

  it('deletes only rooms in the trash, and never the last room', () => {
    expect(updateRoom(list, 'mine', 'delete')).toBe(list);
    expect(updateRoom(list, 'old', 'delete').map((r) => r.id)).not.toContain('old');
    const one = [{ id: 'x', name: 'X', trashed: true }];
    expect(updateRoom(one, 'x', 'delete')).toBe(one);
  });
});

describe('rooms from before rooms existed', () => {
  it('puts the starter documents in one starter room and other documents in rooms of their own', () => {
    const docs = [
      { id: 'demo', title: 'Live Collab Demo', lastOpened: 50 },
      { id: 'main-cpp', title: 'main.cpp', lastOpened: 70 },
      { id: 'doc-1', title: 'Meeting notes', createdAt: 10, starred: true },
      { id: 'shared-1', title: 'Room #shared-1', trashed: true, trashedAt: 20 },
      { id: 7, title: 'broken' },
    ];
    expect(roomsFromLegacyDocuments(docs)).toEqual([
      { id: 'workspace', name: 'My workspace', lastOpened: 70 },
      { id: 'doc-1', name: 'Meeting notes', createdAt: 10, starred: true },
      { id: 'shared-1', name: 'Room #shared-1', trashed: true, trashedAt: 20 },
    ]);
    expect(roomsFromLegacyDocuments([])).toBeNull();
    expect(roomsFromLegacyDocuments(null)).toBeNull();
  });

  it("sends this browser's name for a room the server named after its id", () => {
    const local = [{ id: 'doc-1', name: 'Meeting notes' }];
    const wrapped = { roomId: 'doc-1', name: 'doc-1', documents: [{ docId: 'doc-1', title: 'doc-1' }] };
    expect(legacyNames(local, wrapped)).toEqual({ roomName: 'Meeting notes', docTitle: 'Meeting notes' });
    expect(legacyNames(local, { ...wrapped, name: 'Renamed' })).toBeNull();
    expect(legacyNames([], wrapped)).toBeNull();
  });
});

describe('rememberRoom', () => {
  const server = { roomId: 'r1', name: 'Team', documents: [{ docId: 'd1' }, { docId: 'd2' }] };

  it("records the server's name and document count, keeps marks and leaves the trash", () => {
    const before = [{ id: 'r1', name: 'Old name', starred: true, createdAt: 1, trashed: true, trashedAt: 2 }];
    expect(rememberRoom(before, server, { now: 99 })).toEqual([
      { id: 'r1', name: 'Team', starred: true, createdAt: 1, documents: 2, lastOpened: 99 },
    ]);
  });

  it('replaces the entry an old document link was opened by', () => {
    const before = [{ id: 'demo', name: 'Live Collab Demo', lastOpened: 1 }, { id: 'other', name: 'Other' }];
    const starter = { roomId: 'workspace', name: 'My workspace', documents: [{ docId: 'demo' }] };
    const after = rememberRoom(before, starter, { requestedId: 'demo', now: 5 });
    expect(after.map((r) => r.id)).toEqual(['other', 'workspace']);
  });
});
