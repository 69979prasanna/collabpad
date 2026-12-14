// client/src/components/Dashboard.jsx
// Home screen. The sidebar switches between Home (rooms people are editing
// now, recent activity, this browser's account) and room lists: All rooms,
// Shared with me, Starred and Trash. Opening any room hands over to the
// editor (App).
import React, { useMemo, useRef, useState } from 'react';
import {
  Home,
  LayoutList,
  Users,
  Star,
  Trash2,
  Search,
  Plus,
  Upload,
  LogIn,
  ArrowRight,
  FileText,
  RotateCcw,
  Sun,
  Moon,
  Monitor,
  X,
} from 'lucide-react';
import { Avatar } from './Primitives';
import { COLLAB_COLORS } from '../hooks/useCollabSocket';
import { useRoomsStatus } from '../hooks/useRoomsStatus';
import { ACCEPTED_HINT } from '../lib/fileImport';
import {
  DEFAULT_DOCUMENTS,
  ROOM_ID,
  activeRooms,
  buildActivity,
  createdRooms,
  filterRooms,
  recentRooms,
  sharedRooms,
  starredRooms,
  timeAgo,
  trashedRooms,
} from '../lib/rooms';

const colorFor = (siteId) => COLLAB_COLORS[(siteId || 1) % COLLAB_COLORS.length];
const CARD_COUNT = 3;

export const SECTIONS = {
  home: { label: 'Home', icon: Home },
  all: { label: 'All rooms', icon: LayoutList },
  shared: { label: 'Shared with me', icon: Users },
  starred: { label: 'Starred', icon: Star },
  trash: { label: 'Trash', icon: Trash2 },
};

const SECTION_HINT = {
  all: 'Every room on this browser.',
  shared: 'Rooms someone else made that you joined from an invite link or room id.',
  starred: 'Rooms you starred, for quick access.',
  trash: 'Rooms removed from your lists. They stay on the server: restore one, or delete it from this browser.',
};

const EMPTY = {
  all: 'No rooms yet. Make one with New room.',
  created: 'No rooms made on this browser yet.',
  shared: 'Nothing shared with you yet. Open an invite link or use Join by id.',
  starred: 'No starred rooms. Use the star on a room to add it here.',
  trash: 'Trash is empty.',
};

function originOf(doc) {
  if (doc.createdAt) return 'Created here';
  return DEFAULT_DOCUMENTS.some((d) => d.id === doc.id) ? 'Starter' : 'Joined';
}

function People({ people }) {
  return (
    <span className="room-card-people">
      {people.slice(0, 4).map((p) => (
        <Avatar key={p.siteId} name={p.name} color={colorFor(p.siteId)} size="sm" ring title={p.name} />
      ))}
    </span>
  );
}

function RoomCard({ doc, people, now, onOpen }) {
  const editing = people.length;
  return (
    <button type="button" className="room-card" onClick={() => onOpen(doc.id)} aria-label={`Open ${doc.title}`}>
      <div className="room-card-head">
        <div className="room-card-titles">
          <span className="room-card-title">{doc.title}</span>
          <span className="room-card-id">{doc.id}</span>
        </div>
        {editing > 0 && <span className="badge badge-live">{editing} editing</span>}
      </div>
      <p className="room-card-meta">
        {editing > 0
          ? people.map((p) => p.name).join(', ')
          : doc.lastOpened
          ? `You opened it ${timeAgo(doc.lastOpened, now)}`
          : 'Not opened on this browser yet'}
      </p>
      <div className="room-card-foot">
        <People people={people} />
        <span className="room-card-open">
          Open room <ArrowRight size={13} strokeWidth={2} />
        </span>
      </div>
    </button>
  );
}

// Table of rooms with star / trash actions (restore / delete in the trash)
function RoomTable({ rooms, peopleIn, now, inTrash, onOpen, onRoomChange, empty }) {
  if (rooms.length === 0) return <p className="home-empty room-table-empty">{empty}</p>;
  return (
    <div className="room-table" role="table" aria-label="Rooms">
      <div className="room-table-row room-table-headrow" role="row">
        <span role="columnheader">Room</span>
        <span role="columnheader">Status</span>
        <span role="columnheader">From</span>
        <span role="columnheader">{inTrash ? 'Removed' : 'Last opened'}</span>
        <span role="columnheader" className="sr-only">
          Actions
        </span>
      </div>
      {rooms.map((doc) => {
        const people = peopleIn.get(doc.id) || [];
        return (
          <div className="room-table-row" role="row" key={doc.id}>
            <span role="cell" className="room-table-room">
              <button type="button" className="room-table-open" onClick={() => onOpen(doc.id)}>
                <span className="room-table-icon" aria-hidden="true">
                  <FileText size={15} strokeWidth={1.75} />
                </span>
                <span className="room-table-titles">
                  <span className="room-table-title">{doc.title}</span>
                  <span className="room-card-id">{doc.id}</span>
                </span>
              </button>
            </span>
            <span role="cell">
              {people.length > 0 ? (
                <span className="room-table-live">
                  <People people={people} />
                  <span className="badge badge-live">{people.length} editing</span>
                </span>
              ) : (
                <span className="room-table-muted">—</span>
              )}
            </span>
            <span role="cell">
              <span className="badge badge-muted">{originOf(doc)}</span>
            </span>
            <span role="cell" className="room-table-muted">
              {inTrash ? timeAgo(doc.trashedAt, now) : timeAgo(doc.lastOpened, now)}
            </span>
            <span role="cell" className="room-table-actions">
              {inTrash ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => onRoomChange(doc.id, 'restore')}
                    aria-label={`Restore ${doc.title}`}
                  >
                    <RotateCcw size={13} strokeWidth={1.9} /> Restore
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost btn-danger"
                    onClick={() => onRoomChange(doc.id, 'delete')}
                    aria-label={`Delete ${doc.title} from this browser`}
                  >
                    Delete
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`icon-btn icon-btn-sm ${doc.starred ? 'is-starred' : ''}`}
                    onClick={() => onRoomChange(doc.id, 'star')}
                    aria-pressed={!!doc.starred}
                    aria-label={doc.starred ? `Unstar ${doc.title}` : `Star ${doc.title}`}
                  >
                    <Star size={14} strokeWidth={1.9} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-sm"
                    onClick={() => onRoomChange(doc.id, 'trash')}
                    aria-label={`Move ${doc.title} to trash`}
                  >
                    <Trash2 size={14} strokeWidth={1.9} />
                  </button>
                </>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function Dashboard({
  documents,
  serverUrl,
  siteId,
  userName,
  userColor,
  themePreference,
  onThemeChange,
  section = 'home',
  onSection,
  onOpenRoom,
  onCreateRoom,
  onUploadRoom,
  onJoinRoom,
  onRoomChange,
  uploadingName = null,
  error = null,
  onDismissError,
}) {
  const [query, setQuery] = useState('');
  const [joinError, setJoinError] = useState(null);
  const [allFilter, setAllFilter] = useState('all'); // 'all' | 'created' | 'shared'
  const searchRef = useRef(null);
  const fileRef = useRef(null);
  const now = Date.now();

  const active = useMemo(() => activeRooms(documents), [documents]);
  const docIds = useMemo(() => active.map((d) => d.id), [active]);
  const { rooms: live, online } = useRoomsStatus(serverUrl, docIds);
  const peopleIn = useMemo(() => {
    const map = new Map();
    for (const room of live) map.set(room.docId, room.people || []);
    return map;
  }, [live]);

  const byId = useMemo(() => new Map(active.map((d) => [d.id, d])), [active]);
  const liveDocs = live.filter((r) => byId.has(r.docId)).map((r) => byId.get(r.docId));
  const cards = liveDocs.length > 0 ? liveDocs : recentRooms(active, CARD_COUNT);
  const created = createdRooms(documents);
  const shared = sharedRooms(documents);
  const starred = starredRooms(documents);
  const trash = trashedRooms(documents);
  const counts = { all: active.length, shared: shared.length, starred: starred.length, trash: trash.length };
  const activity = buildActivity(active, live, { now, selfSiteId: siteId, limit: 12 });
  const results = query.trim() ? filterRooms(active, query) : null;

  const lists = {
    all: { all: recentRooms(active), created: recentRooms(created), shared: recentRooms(shared) }[allFilter],
    shared: recentRooms(shared),
    starred: recentRooms(starred),
    trash,
  };

  const joinTyped = () => {
    const id = query.trim();
    if (!id) {
      setJoinError(null);
      searchRef.current?.focus();
      return;
    }
    if (!ROOM_ID.test(id)) {
      setJoinError(`"${id}" is not a room id. Use 1-64 letters, digits, "-" or "_".`);
      return;
    }
    setJoinError(null);
    onJoinRoom(id);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    if (results && results.length === 1) onOpenRoom(results[0].id);
    else if (results && results.length === 0) joinTyped();
  };

  const handleFile = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) onUploadRoom(file);
  };

  const title = section === 'home' ? 'Your rooms' : SECTIONS[section].label;
  const subtitle =
    section === 'home' ? 'Pick up a document, see who is editing, or start a new room.' : SECTION_HINT[section];

  return (
    <div className="home">
      <aside className="home-nav" aria-label="Home navigation">
        <div className="brand home-brand">
          <img className="brand-mark" src="/logo-64.png" alt="" width="22" height="22" />
          <span className="brand-name">CollabPad</span>
        </div>

        <nav className="home-nav-main" aria-label="Rooms">
          {Object.entries(SECTIONS).map(([key, { label, icon: Icon }]) => (
            <button
              key={key}
              type="button"
              className={`home-nav-item ${section === key ? 'is-active' : ''}`}
              aria-current={section === key ? 'page' : undefined}
              onClick={() => onSection(key)}
            >
              <Icon size={15} strokeWidth={1.75} />
              <span className="home-nav-label">{label}</span>
              {key !== 'home' && counts[key] > 0 && <span className="home-nav-count">{counts[key]}</span>}
            </button>
          ))}
        </nav>

        {starred.length > 0 && (
          <div className="home-nav-section">
            <h2 className="home-nav-heading">Starred rooms</h2>
            <ul>
              {starred.map((d, i) => (
                <li key={d.id}>
                  <button type="button" className="home-nav-item" onClick={() => onOpenRoom(d.id)} title={d.title}>
                    <span
                      className="home-nav-dot"
                      style={{ background: COLLAB_COLORS[i % COLLAB_COLORS.length] }}
                      aria-hidden="true"
                    />
                    <span className="home-nav-label">{d.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="home-nav-user">
          <Avatar name={userName} color={userColor} />
          <div className="home-nav-user-text">
            <span className="home-nav-user-name">{userName}</span>
            <span className="home-nav-user-sub">This browser</span>
          </div>
        </div>
      </aside>

      <main className="home-main">
        <header className="home-head">
          <div>
            <h1 className="home-title">{title}</h1>
            <p className="home-subtitle">{subtitle}</p>
          </div>
          <div className="home-actions">
            <form className="search home-search" role="search" onSubmit={handleSearchSubmit}>
              <Search size={14} strokeWidth={1.9} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setJoinError(null);
                }}
                placeholder="Search rooms or paste a room id"
                aria-label="Search rooms or paste a room id"
              />
            </form>
            <button type="button" className="btn btn-secondary" onClick={joinTyped}>
              <LogIn size={14} strokeWidth={1.9} />
              Join by id
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => fileRef.current?.click()}
              disabled={!!uploadingName}
              data-tip={ACCEPTED_HINT}
            >
              <Upload size={14} strokeWidth={1.9} />
              {uploadingName ? 'Reading…' : 'Upload'}
            </button>
            <input ref={fileRef} type="file" hidden onChange={handleFile} aria-label="Upload a file as a new room" />
            <button type="button" className="btn btn-primary" onClick={onCreateRoom}>
              <Plus size={15} strokeWidth={2} />
              New room
            </button>
          </div>
        </header>

        {(joinError || error) && (
          <div className="banner home-banner" role="alert">
            <span>{joinError || error}</span>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              onClick={() => {
                setJoinError(null);
                if (onDismissError) onDismissError();
              }}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {results && (
          <section className="home-section" aria-label="Search results">
            <h2 className="home-section-title">
              {results.length} {results.length === 1 ? 'room' : 'rooms'} match “{query.trim()}”
            </h2>
            {results.length === 0 ? (
              <p className="home-empty">
                No room here has that name. If it is a room id, press <strong>Join by id</strong>.
              </p>
            ) : (
              <ul className="home-results">
                {results.map((d) => (
                  <li key={d.id}>
                    <button type="button" className="home-result" onClick={() => onOpenRoom(d.id)}>
                      <FileText size={15} strokeWidth={1.75} />
                      <span className="home-result-title">{d.title}</span>
                      <span className="home-result-id">{d.id}</span>
                      <span className="home-result-time">{timeAgo(d.lastOpened, now)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {section === 'home' ? (
          <>
            <section className="home-section" aria-labelledby="home-live">
              <h2 className="home-section-title" id="home-live">
                {liveDocs.length > 0 ? (
                  <>
                    <span className="live-dot" aria-hidden="true" /> Live now
                    <span className="home-section-hint">Rooms with people editing right now</span>
                  </>
                ) : (
                  <>
                    Jump back in
                    <span className="home-section-hint">
                      {online ? 'No one is editing right now. Your latest rooms:' : 'Connecting to the server…'}
                    </span>
                  </>
                )}
              </h2>
              <div className="room-cards">
                {cards.map((doc) => (
                  <RoomCard key={doc.id} doc={doc} people={peopleIn.get(doc.id) || []} now={now} onOpen={onOpenRoom} />
                ))}
              </div>
            </section>

            <div className="home-row">
              <section className="panel-card" aria-labelledby="home-activity">
                <h2 className="panel-card-title" id="home-activity">Recent activity</h2>
                {activity.length === 0 ? (
                  <p className="home-empty">Rooms you open or create show up here.</p>
                ) : (
                  <ul className="activity-list">
                    {activity.map((item) => (
                      <li key={item.key} className="activity-item">
                        <Avatar
                          name={item.who === 'You' ? userName : item.who}
                          color={item.who === 'You' ? userColor : colorFor(item.siteId)}
                          size="sm"
                        />
                        <span className="activity-text">
                          <strong>{item.who}</strong> {item.verb}{' '}
                          <button type="button" className="link-btn" onClick={() => onOpenRoom(item.docId)}>
                            {item.title}
                          </button>
                        </span>
                        <span className="activity-id">{item.docId}</span>
                        <span className={`activity-time ${item.live ? 'is-live' : ''}`}>
                          {item.live ? 'now' : timeAgo(item.at, now)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="panel-card" aria-labelledby="home-account">
                <h2 className="panel-card-title" id="home-account">Your account</h2>
                <div className="account-who">
                  <Avatar name={userName} color={userColor} size="lg" />
                  <div>
                    <div className="account-name">{userName}</div>
                    <div className="account-sub">Guest on this browser · sign-in comes later</div>
                  </div>
                </div>
                <div className="account-stats">
                  <button type="button" className="account-stat" onClick={() => onSection('all')}>
                    <span className="account-stat-label">Rooms you made</span>
                    <span className="account-stat-value">{created.length}</span>
                  </button>
                  <button type="button" className="account-stat" onClick={() => onSection('shared')}>
                    <span className="account-stat-label">Shared with you</span>
                    <span className="account-stat-value">{shared.length}</span>
                  </button>
                </div>
                <div className="account-row">
                  <span>Theme</span>
                  <div className="segmented" role="group" aria-label="Theme">
                    {[
                      ['light', 'Light', Sun],
                      ['dark', 'Dark', Moon],
                      ['system', 'System', Monitor],
                    ].map(([value, label, Icon]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={themePreference === value}
                        onClick={() => onThemeChange(value)}
                      >
                        <Icon size={13} strokeWidth={1.9} />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          </>
        ) : (
          <section className="home-section" aria-label={SECTIONS[section].label}>
            {section === 'all' && (
              <div className="segmented home-filter" role="group" aria-label="Show">
                {[
                  ['all', 'All'],
                  ['created', 'Created here'],
                  ['shared', 'Shared with me'],
                ].map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={allFilter === value} onClick={() => setAllFilter(value)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <RoomTable
              rooms={lists[section]}
              peopleIn={peopleIn}
              now={now}
              inTrash={section === 'trash'}
              onOpen={onOpenRoom}
              onRoomChange={onRoomChange}
              empty={EMPTY[section === 'all' ? allFilter : section]}
            />
          </section>
        )}
      </main>
    </div>
  );
}
