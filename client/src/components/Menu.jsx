// client/src/components/Menu.jsx
// Accessible dropdown menu: a trigger button plus a role="menu" popover.
// Arrow keys / Home / End move between items, Escape and outside clicks close it
// and return focus to the trigger.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export function Menu({
  label,
  trigger,
  triggerClassName = 'icon-btn',
  triggerProps = {},
  align = 'end',
  children,
  open: controlledOpen,
  onOpenChange,
  menuClassName = '',
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = useCallback(
    (next) => {
      if (onOpenChange) onOpenChange(next);
      if (controlledOpen === undefined) setUncontrolledOpen(next);
    },
    [onOpenChange, controlledOpen]
  );
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  // Place the menu with fixed positioning next to its trigger so scrolling or
  // clipped containers (the sidebars) never cut it off; flip up near the bottom.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) {
      setPos(null);
      return;
    }
    const b = buttonRef.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = b.bottom + gap;
    if (top + m.height > vh - 8 && b.top - gap - m.height > 8) top = b.top - gap - m.height;
    let left = align === 'start' ? b.left : b.right - m.width;
    left = Math.max(8, Math.min(left, vw - m.width - 8));
    setPos({ top, left });
  }, [open, align]);

  const items = () =>
    menuRef.current
      ? Array.from(menuRef.current.querySelectorAll('[role^="menuitem"]:not([disabled])'))
      : [];

  // Focus the first item when the menu opens
  useEffect(() => {
    if (!open) return undefined;
    const first = items()[0];
    if (first) first.focus({ preventScroll: true });
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    // A fixed menu would drift from its trigger on scroll or resize: close it
    const onScroll = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus && buttonRef.current) buttonRef.current.focus();
  };

  const onMenuKeyDown = (e) => {
    const list = items();
    const index = list.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(index + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(index - 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  // Clicking an item closes the menu (items run their own onClick first)
  const onMenuClick = (e) => {
    if (e.target.closest('[role^="menuitem"]')) close();
  };

  return (
    <div className="menu-root" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        {...triggerProps}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={menuRef}
          className={`menu ${menuClassName}`}
          style={pos ? { top: pos.top, left: pos.left } : { opacity: 0, top: 0, left: 0 }}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          onClick={onMenuClick}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon, children, hint, danger = false, checked, ...props }) {
  const role = checked === undefined ? 'menuitem' : 'menuitemradio';
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      className={`menu-item ${danger ? 'menu-item-danger' : ''}`}
      tabIndex={-1}
      {...props}
    >
      {icon && <span className="menu-item-icon">{icon}</span>}
      <span className="menu-item-text">
        <span className="menu-item-label">{children}</span>
        {hint && <span className="menu-item-hint">{hint}</span>}
      </span>
      {checked && <span className="menu-item-check" aria-hidden="true" />}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}
