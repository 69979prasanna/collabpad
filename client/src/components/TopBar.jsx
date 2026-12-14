// client/src/components/TopBar.jsx
// Top navigation: sidebar toggles, brand, workspace breadcrumb with the editable
// title, sync state, people in the room, theme switcher and Share.
import React from 'react';
import {
  PanelLeft,
  PanelRight,
  Sun,
  Moon,
  Monitor,
  UserPlus,
  ChevronRight,
} from 'lucide-react';
import { Menu, MenuItem } from './Menu';
import { AvatarStack, TitleInput } from './Primitives';

const STATUS = {
  online: { text: 'Synced', aria: 'Connected' },
  connecting: { text: 'Connecting', aria: 'Connecting...' },
  offline: { text: 'Offline', aria: 'Disconnected' },
};

const THEME_ICON = { light: Sun, dark: Moon, system: Monitor };

export function TopBar({
  onHome,
  roomName,
  docTitle,
  onRenameDoc,
  connectionStatus,
  queuedCount = 0,
  people,
  onOpenShare,
  themePreference,
  onThemeChange,
  isLeftOpen,
  onToggleLeft,
  isRightOpen,
  onToggleRight,
}) {
  const status = STATUS[connectionStatus] || STATUS.offline;
  const statusDetail =
    connectionStatus === 'offline' && queuedCount > 0
      ? `${queuedCount} edit${queuedCount === 1 ? '' : 's'} waiting to sync`
      : connectionStatus === 'online'
      ? 'All changes are shared with the room'
      : connectionStatus === 'connecting'
      ? 'Connecting to the collaboration server'
      : 'Not connected. Edits are kept and sent when the connection returns';
  const ThemeIcon = THEME_ICON[themePreference] || Monitor;
  const peopleLabel = `${people.length} ${people.length === 1 ? 'person' : 'people'} in this document`;

  return (
    <header className="topbar">
      <div className="topbar-start">
        <button
          type="button"
          className={`icon-btn ${isLeftOpen ? 'is-active' : ''}`}
          onClick={onToggleLeft}
          aria-label={isLeftOpen ? 'Hide documents sidebar' : 'Show documents sidebar'}
          aria-expanded={isLeftOpen}
          data-tip={`${isLeftOpen ? 'Hide' : 'Show'} sidebar · Ctrl B`}
        >
          <PanelLeft size={17} strokeWidth={1.75} />
        </button>

        <button type="button" className="brand brand-link" onClick={onHome} aria-label="Home" data-tip="Home · all rooms">
          <img className="brand-mark" src="/logo-64.png" alt="" width="22" height="22" />
          <span className="brand-name">CollabPad</span>
        </button>

        <nav className="breadcrumb" aria-label="Breadcrumb">
          <button type="button" className="breadcrumb-workspace breadcrumb-link" onClick={onHome}>
            Home
          </button>
          <ChevronRight size={14} className="breadcrumb-sep" aria-hidden="true" />
          {roomName && (
            <>
              <span className="breadcrumb-room">{roomName}</span>
              {docTitle != null && <ChevronRight size={14} className="breadcrumb-sep" aria-hidden="true" />}
            </>
          )}
          {docTitle != null && <TitleInput className="breadcrumb-title" value={docTitle} onCommit={onRenameDoc} />}
        </nav>
      </div>

      <div className="topbar-end">
        <div
          className={`sync-pill sync-${connectionStatus}`}
          role="status"
          aria-label={`Status: ${status.aria}`}
          data-tip={statusDetail}
          tabIndex={0}
        >
          <span className="sync-dot" aria-hidden="true" />
          <span className="sync-text">{status.text}</span>
        </div>

        <AvatarStack people={people} onClick={onToggleRight} label={peopleLabel} />

        <Menu
          label="Theme"
          trigger={<ThemeIcon size={16} strokeWidth={1.75} />}
          triggerProps={{ 'data-tip': 'Theme' }}
        >
          {[
            ['light', 'Light', Sun],
            ['dark', 'Dark', Moon],
            ['system', 'System', Monitor],
          ].map(([value, label, Icon]) => (
            <MenuItem
              key={value}
              icon={<Icon size={15} strokeWidth={1.75} />}
              checked={themePreference === value}
              onClick={() => onThemeChange(value)}
            >
              {label}
            </MenuItem>
          ))}
        </Menu>

        <button type="button" className="btn btn-primary btn-share" onClick={onOpenShare}>
          <UserPlus size={15} strokeWidth={1.9} />
          <span className="btn-share-text">Share</span>
        </button>

        <button
          type="button"
          className={`icon-btn ${isRightOpen ? 'is-active' : ''}`}
          onClick={onToggleRight}
          aria-label={isRightOpen ? 'Hide people panel' : 'Show people panel'}
          aria-expanded={isRightOpen}
          data-tip={`${isRightOpen ? 'Hide' : 'Show'} people & activity · Ctrl .`}
        >
          <PanelRight size={17} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
