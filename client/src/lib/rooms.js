// client/src/lib/rooms.js
// The rooms this browser knows (kept in localStorage) and the small pure
// helpers the home screen builds its lists from. A room holds several
// documents; the server keeps its name and document list (server_py/rooms.py),
// this list only remembers which rooms this browser has, plus its own marks
// (last opened, starred, trash).

// The server's starter room, holding the starter documents
export const STARTER_ROOM = { id: 'workspace', name: 'My workspace' };
const STARTER_DOC_IDS = ['demo', 'main-cpp', 'architecture-notes'];
export const DEFAULT_ROOMS = [STARTER_ROOM];

export const STORAGE_KEY = 'collabpad_rooms';
// Before rooms, this browser kept a list of documents
const LEGACY_KEY = 'collabpad_documents';

const isRoom = (r) => r && typeof r.id === 'string' && r.id.trim() && typeof r.name === 'string';

function readJson(key) {
  const stored = localStorage.getItem(key);
  return stored ? JSON.parse(stored) : null;
}

/** Turn the old document list into rooms: the starter documents become the
 *  starter room, every other document a room of its own (same id, as the
 *  server does). Marks (starred, trash, last opened) carry over. */
export function roomsFromLegacyDocuments(docs) {
  const valid = (Array.isArray(docs) ? docs : []).filter(
    (d) => d && typeof d.id === 'string' && d.id.trim() && typeof d.title === 'string'
  );
  if (valid.length === 0) return null;
  const rooms = [];
  const starter = valid.filter((d) => STARTER_DOC_IDS.includes(d.id));
  if (starter.length > 0) {
    const lastOpened = Math.max(0, ...starter.map((d) => d.lastOpened || 0));
    rooms.push({ ...STARTER_ROOM, ...(lastOpened ? { lastOpened } : {}) });
  }
  for (const d of valid) {
    if (STARTER_DOC_IDS.includes(d.id)) continue;
    const { id, title, ...marks } = d;
    rooms.push({ id, name: title, ...marks });
  }
  return rooms;
}

/** The stored room list, or null when there is none (or storage can't be read). */
export function readSavedRooms() {
  try {
    const parsed = readJson(STORAGE_KEY);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter(isRoom);
      if (valid.length > 0) return valid;
    }
    const migrated = roomsFromLegacyDocuments(readJson(LEGACY_KEY));
    if (migrated) {
      saveRooms(migrated);
      return migrated;
    }
  } catch (err) {
    console.warn('[Storage] Could not load rooms from localStorage:', err);
  }
  return null;
}

export function loadSavedRooms() {
  return readSavedRooms() || DEFAULT_ROOMS;
}

export function saveRooms(rooms) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rooms));
    return true;
  } catch (err) {
    console.error('[Storage] Could not save rooms to localStorage:', err);
    return false;
  }
}

/** Record what the server says about a room, and that it was just opened.
 *  `requestedId` is the id it was opened by (an old document id may lead to
 *  another room: that entry is replaced). Opening a room takes it out of the trash. */
export function rememberRoom(rooms, room, { requestedId = room.roomId, now = Date.now() } = {}) {
  const old = rooms.find((r) => r.id === room.roomId) || rooms.find((r) => r.id === requestedId);
  const entry = {
    ...(old || {}),
    id: room.roomId,
    // A room wrapped around an old document is named after its id until
    // this browser's name for it reaches the server (see legacyNames)
    name: room.name === room.roomId && old && old.name ? old.name : room.name,
    documents: room.documents.length,
    lastOpened: now,
  };
  delete entry.trashed;
  delete entry.trashedAt;
  const rest = rooms.filter((r) => r.id !== room.roomId && r.id !== requestedId);
  return [...rest, entry];
}

/** Names this browser kept for a room that came from an old document (the
 *  server named it after the id, since names used to live only here):
 *  { roomName, docTitle } to send to the server, or null. */
export function legacyNames(rooms, room) {
  if (room.name !== room.roomId) return null;
  const local = rooms.find((r) => r.id === room.roomId);
  if (!local || !local.name || local.name === room.roomId) return null;
  const only = room.documents.length === 1 ? room.documents[0] : null;
  return {
    roomName: local.name,
    docTitle: only && only.title === only.docId ? local.name : null,
  };
}

// Same rule as the server (server_py/main.py _DOC_ID).
export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

function randomId(prefix) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Unguessable ids for a new room and a new document. */
export const newRoomId = () => randomId('room');
export const newDocId = () => randomId('doc');

/** Rooms by when they were last opened here, newest first; never-opened rooms last. */
export function recentRooms(rooms, limit = Infinity) {
  return [...rooms].sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0)).slice(0, limit);
}

/** Rooms whose name or id contains the query (case-insensitive). */
export function filterRooms(rooms, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return rooms;
  return rooms.filter((r) => (r.name || '').toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
}

/**
 * Home-screen activity, newest first: who is editing which document right now
 * (from the server's rooms_status), then rooms this browser created or opened.
 * `live` is [{ roomId, name, people: [{ siteId, name, docId, docTitle }] }];
 * `selfSiteId` is skipped so this tab never reports itself.
 */
export function buildActivity(rooms, live, { now = Date.now(), selfSiteId = null, limit = 8 } = {}) {
  const names = new Map(rooms.map((r) => [r.id, r.name]));
  const items = [];
  for (const room of live || []) {
    for (const p of room.people || []) {
      if (p.siteId === selfSiteId) continue;
      items.push({
        key: `live-${room.roomId}-${p.siteId}`,
        who: p.name || `User ${p.siteId}`,
        siteId: p.siteId,
        verb: 'is editing',
        doc: p.docTitle || p.docId,
        docId: p.docId,
        roomId: room.roomId,
        title: room.name || names.get(room.roomId) || room.roomId,
        at: now,
        live: true,
      });
    }
  }
  for (const r of rooms) {
    // Opening a room straight after creating it is one event: "created"
    const justCreated = r.createdAt && r.lastOpened && r.lastOpened - r.createdAt < 60_000;
    if (r.lastOpened && !justCreated) {
      items.push({ key: `opened-${r.id}`, who: 'You', verb: 'opened', roomId: r.id, title: r.name, at: r.lastOpened });
    }
    if (r.createdAt) {
      items.push({ key: `created-${r.id}`, who: 'You', verb: 'created', roomId: r.id, title: r.name, at: r.createdAt });
    }
  }
  return items.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** "just now", "5 min ago", "3 h ago", "Yesterday", "4 days ago", or a date. */
export function timeAgo(ts, now = Date.now()) {
  if (!ts) return 'Not opened yet';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  return new Date(ts).toLocaleDateString();
}

// ------------------------------------------------- Home screen room lists

/** Rooms not in the trash. */
export function activeRooms(rooms) {
  return rooms.filter((r) => !r.trashed);
}

/** Rooms made on this browser (new or uploaded). */
export function createdRooms(rooms) {
  return activeRooms(rooms).filter((r) => r.createdAt);
}

/** Rooms someone else made that this browser joined from a link or room id. */
export function sharedRooms(rooms) {
  return activeRooms(rooms).filter((r) => !r.createdAt && r.id !== STARTER_ROOM.id);
}

export function starredRooms(rooms) {
  return activeRooms(rooms).filter((r) => r.starred);
}

/** Rooms in the trash, most recently trashed first. */
export function trashedRooms(rooms) {
  return rooms.filter((r) => r.trashed).sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));
}

/** Apply one change to one room. Rooms only leave the list from the trash,
 *  and never the last one (an empty list would bring the starter room back). */
export function updateRoom(rooms, roomId, change, now = Date.now()) {
  if (change === 'delete') {
    const target = rooms.find((r) => r.id === roomId);
    if (!target || !target.trashed || rooms.length <= 1) return rooms;
    return rooms.filter((r) => r.id !== roomId);
  }
  return rooms.map((r) => {
    if (r.id !== roomId) return r;
    if (change === 'star') return { ...r, starred: !r.starred };
    if (change === 'trash') return { ...r, trashed: true, trashedAt: now, starred: false };
    if (change === 'restore') {
      const { trashed, trashedAt, ...rest } = r;
      return rest;
    }
    return r;
  });
}
