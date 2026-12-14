// client/src/lib/rooms.js
// The rooms this browser knows (kept in localStorage) and the small pure
// helpers the home screen builds its lists from.

// Default documents loaded on first visit
export const DEFAULT_DOCUMENTS = [
  { id: 'demo', title: 'Live Collab Demo' },
  { id: 'main-cpp', title: 'main.cpp' },
  { id: 'architecture-notes', title: 'Architecture Specs' },
];

export const STORAGE_KEY = 'collabpad_documents';

/** The stored room list, or null when there is none (or storage can't be read). */
export function readSavedDocuments() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter(
          (d) => d && typeof d.id === 'string' && d.id.trim() && typeof d.title === 'string'
        );
        if (valid.length > 0) return valid;
      }
    }
  } catch (err) {
    console.warn('[Storage] Could not load documents from localStorage:', err);
  }
  return null;
}

export function loadSavedDocuments() {
  return readSavedDocuments() || DEFAULT_DOCUMENTS;
}

export function saveDocuments(docs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(docs));
    return true;
  } catch (err) {
    console.error('[Storage] Could not save documents to localStorage:', err);
    return false;
  }
}

// Same rule as the server (server_py/main.py _DOC_ID).
export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Unguessable id for a new room (#33 will move id generation to the server).
export function newRoomId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `doc-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Rooms by when they were last opened here, newest first; never-opened rooms last. */
export function recentRooms(documents, limit = Infinity) {
  return [...documents]
    .sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0))
    .slice(0, limit);
}

/** Rooms whose title or id contains the query (case-insensitive). */
export function filterRooms(documents, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return documents;
  return documents.filter(
    (d) => (d.title || '').toLowerCase().includes(q) || d.id.toLowerCase().includes(q)
  );
}

/**
 * Home-screen activity, newest first: who is in a room right now (from the
 * server's rooms_status), then rooms this browser created or opened.
 * `live` is [{ docId, people: [{ siteId, name }] }]; `selfSiteId` is skipped
 * so this tab never reports itself.
 */
export function buildActivity(documents, live, { now = Date.now(), selfSiteId = null, limit = 8 } = {}) {
  const titles = new Map(documents.map((d) => [d.id, d.title]));
  const items = [];
  for (const room of live || []) {
    for (const p of room.people || []) {
      if (p.siteId === selfSiteId) continue;
      items.push({
        key: `live-${room.docId}-${p.siteId}`,
        who: p.name || `User ${p.siteId}`,
        siteId: p.siteId,
        verb: 'is editing',
        docId: room.docId,
        title: titles.get(room.docId) || room.docId,
        at: now,
        live: true,
      });
    }
  }
  for (const d of documents) {
    // Opening a room straight after creating it is one event: "created"
    const justCreated = d.createdAt && d.lastOpened && d.lastOpened - d.createdAt < 60_000;
    if (d.lastOpened && !justCreated) {
      items.push({ key: `opened-${d.id}`, who: 'You', verb: 'opened', docId: d.id, title: d.title, at: d.lastOpened });
    }
    if (d.createdAt) {
      items.push({ key: `created-${d.id}`, who: 'You', verb: 'created', docId: d.id, title: d.title, at: d.createdAt });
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

const DEFAULT_IDS = new Set(DEFAULT_DOCUMENTS.map((d) => d.id));

/** Rooms not in the trash. */
export function activeRooms(documents) {
  return documents.filter((d) => !d.trashed);
}

/** Rooms made on this browser (new or uploaded). */
export function createdRooms(documents) {
  return activeRooms(documents).filter((d) => d.createdAt);
}

/** Rooms someone else made that this browser joined from a link or room id. */
export function sharedRooms(documents) {
  return activeRooms(documents).filter((d) => !d.createdAt && !DEFAULT_IDS.has(d.id));
}

export function starredRooms(documents) {
  return activeRooms(documents).filter((d) => d.starred);
}

/** Rooms in the trash, most recently trashed first. */
export function trashedRooms(documents) {
  return documents.filter((d) => d.trashed).sort((a, b) => (b.trashedAt || 0) - (a.trashedAt || 0));
}

/** Apply one change to one room. Rooms only leave the list from the trash,
 *  and never the last one (an empty list would bring the starter rooms back). */
export function updateRoom(documents, docId, change, now = Date.now()) {
  if (change === 'delete') {
    const target = documents.find((d) => d.id === docId);
    if (!target || !target.trashed || documents.length <= 1) return documents;
    return documents.filter((d) => d.id !== docId);
  }
  return documents.map((d) => {
    if (d.id !== docId) return d;
    if (change === 'star') return { ...d, starred: !d.starred };
    if (change === 'trash') return { ...d, trashed: true, trashedAt: now, starred: false };
    if (change === 'restore') {
      const { trashed, trashedAt, ...rest } = d;
      return rest;
    }
    return d;
  });
}
