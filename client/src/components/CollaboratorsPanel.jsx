// client/src/components/CollaboratorsPanel.jsx
// Right sidebar: who is in this document right now, and what recently happened.
// Everything shown comes from the socket hook (presence, cursors, activity).
import React from 'react';
import { X } from 'lucide-react';
import { Avatar } from './Primitives';

const PRESENCE = {
  editing: { label: 'Typing', tone: 'editing' },
  idle: { label: 'Idle', tone: 'idle' },
  online: { label: 'Viewing', tone: 'online' },
};

export function CollaboratorsPanel({
  collaborators,
  currentSiteId,
  currentUserName,
  currentUserColor,
  activityFeed,
  isOpen,
  isDrawer,
  onClose,
}) {
  return (
    <aside
      className={`sidebar sidebar-right ${isOpen ? 'is-open' : 'is-closed'} ${isDrawer ? 'is-drawer' : ''}`}
      aria-label="People and activity"
      aria-hidden={!isOpen || undefined}
      inert={!isOpen ? '' : undefined}
    >
      <div className="sidebar-inner">
        <div className="panel-header">
          <h2 className="panel-title">In this document</h2>
          <span className="nav-section-count">{collaborators.length + 1}</span>
          <button
            type="button"
            className="icon-btn icon-btn-sm panel-close"
            onClick={onClose}
            aria-label="Hide people panel"
          >
            <X size={16} />
          </button>
        </div>

        <ul className="people-list">
          <li className="collaborator-card">
            <Avatar name={currentUserName} color={currentUserColor} />
            <div className="person-text">
              <span className="person-name">
                {currentUserName}
                <span className="person-you">You</span>
              </span>
              <span className="collab-site">Site ID: #{currentSiteId}</span>
            </div>
            <span className="presence presence-online" aria-label="Online" />
          </li>

          {collaborators.map((c) => {
            const p = PRESENCE[c.status] || PRESENCE.online;
            const name = c.name || `User ${c.siteId}`;
            return (
              <li key={c.siteId} className="collaborator-card">
                <Avatar name={name} color={c.color} />
                <div className="person-text">
                  <span className="person-name">{name}</span>
                  <span className="collab-site">Site ID: #{c.siteId}</span>
                </div>
                <span className={`presence-label presence-label-${p.tone}`}>{p.label}</span>
              </li>
            );
          })}
        </ul>

        {collaborators.length === 0 && (
          <p className="panel-hint">
            You're the only one here. Share the invite link to edit together.
          </p>
        )}

        <div className="panel-header panel-header-sub">
          <h2 className="panel-title">Activity</h2>
        </div>

        <ol className="activity">
          {activityFeed.length === 0 ? (
            <li className="activity-empty">Nothing yet. Edits and arrivals show up here.</li>
          ) : (
            activityFeed.map((item) => (
              <li key={item.id} className={`activity-item activity-${item.type}`}>
                <span className="activity-dot" aria-hidden="true" />
                <div className="activity-body">
                  <span className="activity-text">
                    {item.message}
                    {item.count > 1 && <span className="activity-count"> · {item.count} changes</span>}
                  </span>
                  <time className="activity-time">{item.time}</time>
                </div>
              </li>
            ))
          )}
        </ol>
      </div>
    </aside>
  );
}
