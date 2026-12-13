// client/src/components/Ribbon.jsx
// The formatting toolbar above the document. Purely presentational: every
// button calls back into DocumentPane, which turns it into text edits (and so
// into ordinary CRDT operations that sync to everyone in the room).
// Buttons keep focus in the editor (mousedown is not allowed to blur it), so
// the selection the command applies to is never lost.
import React from 'react';
import {
  Undo2,
  Redo2,
  Scissors,
  Copy,
  ClipboardPaste,
  Bold,
  Italic,
  Strikethrough,
  Code,
  ChevronDown,
  List,
  ListOrdered,
  ListTodo,
  Outdent,
  Indent,
  Pilcrow,
  Search,
  Replace,
  TextSelect,
  Mic,
  MicOff,
  SpellCheck,
  WrapText,
  Hash,
  Eye,
  Download,
  FileText,
  FileType2,
  FileCode2,
} from 'lucide-react';
import { Menu, MenuItem, MenuSeparator } from './Menu';

const ICON = { size: 16, strokeWidth: 1.75 };

export const FONTS = {
  mono: { label: 'Mono', css: 'var(--font-mono)' },
  sans: { label: 'Sans', css: 'var(--font-ui)' },
  serif: { label: 'Serif', css: 'var(--font-serif)' },
};
export const FONT_SIZES = [12, 13, 13.5, 14, 15, 16, 18, 20];
const STYLES = ['Normal text', 'Heading 1', 'Heading 2', 'Heading 3'];
const PREVIEW = [
  ['off', 'Editor only'],
  ['split', 'Editor and preview'],
  ['only', 'Preview only'],
];

const keepFocus = (e) => e.preventDefault();

function Tool({ icon: Icon, label, shortcut, onClick, pressed, disabled, className = '' }) {
  return (
    <button
      type="button"
      className={`icon-btn ribbon-btn ${className}`}
      aria-label={label}
      aria-keyshortcuts={shortcut ? shortcut.replace(/\s/g, '') : undefined}
      aria-pressed={pressed}
      data-tip={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      <Icon {...ICON} />
    </button>
  );
}

function Group({ label, children }) {
  return (
    <div className="ribbon-group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function Ribbon({
  canUndo,
  canRedo,
  hasSelection,
  editingDisabled,
  headingLevel,
  listKind,
  prefs,
  onPrefs,
  dictation,
  findOpen,
  downloadFormats = [],
  onCommand,
}) {
  const off = editingDisabled;
  const run = (name, arg) => () => onCommand(name, arg);

  return (
    <div className="ribbon" role="toolbar" aria-label="Formatting" aria-orientation="horizontal">
      <div className="ribbon-inner">
        <Group label="History">
          <Tool icon={Undo2} label="Undo" shortcut="Ctrl+Z" disabled={off || !canUndo} onClick={run('undo')} />
          <Tool icon={Redo2} label="Redo" shortcut="Ctrl+Y" disabled={off || !canRedo} onClick={run('redo')} />
        </Group>

        <Group label="Clipboard">
          <Tool icon={Scissors} label="Cut" shortcut="Ctrl+X" disabled={off || !hasSelection} onClick={run('cut')} />
          <Tool icon={Copy} label="Copy" shortcut="Ctrl+C" disabled={off || !hasSelection} onClick={run('copy')} />
          <Tool icon={ClipboardPaste} label="Paste" shortcut="Ctrl+V" disabled={off} onClick={run('paste')} />
        </Group>

        <Group label="Font (your view only)">
          <select
            className="ribbon-select"
            aria-label="Font, changes only your view"
            data-tip="Font (only changes your view)"
            value={prefs.font in FONTS ? prefs.font : 'mono'}
            onChange={(e) => onPrefs({ font: e.target.value })}
          >
            {Object.entries(FONTS).map(([value, f]) => (
              <option key={value} value={value}>
                {f.label}
              </option>
            ))}
          </select>
          <select
            className="ribbon-select ribbon-select-size"
            aria-label="Font size, changes only your view"
            data-tip="Font size (only changes your view)"
            value={FONT_SIZES.includes(prefs.fontSize) ? prefs.fontSize : 13.5}
            onChange={(e) => onPrefs({ fontSize: Number(e.target.value) })}
          >
            {FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </Group>

        <Group label="Markdown formatting">
          <Tool icon={Bold} label="Bold" disabled={off} onClick={run('inline', '**')} />
          <Tool icon={Italic} label="Italic" disabled={off} onClick={run('inline', '_')} />
          <Tool icon={Strikethrough} label="Strikethrough" disabled={off} onClick={run('inline', '~~')} />
          <Tool icon={Code} label="Inline code" disabled={off} onClick={run('inline', '`')} />
          <Menu
            label="Paragraph style"
            align="start"
            triggerClassName="ribbon-menu-btn"
            triggerProps={{
              'data-tip': 'Paragraph style',
              disabled: off,
              onMouseDown: keepFocus,
            }}
            trigger={
              <>
                <span className="ribbon-menu-label">{STYLES[headingLevel] || `Heading ${headingLevel}`}</span>
                <ChevronDown size={14} strokeWidth={1.75} />
              </>
            }
          >
            {STYLES.map((label, level) => (
              <MenuItem
                key={label}
                checked={headingLevel === level}
                hint={level ? `${'#'.repeat(level)} at the start of the line` : undefined}
                onClick={() => onCommand('heading', level)}
              >
                {label}
              </MenuItem>
            ))}
          </Menu>
        </Group>

        <Group label="Paragraph">
          <Tool icon={List} label="Bulleted list" pressed={listKind === 'bullet'} disabled={off} onClick={run('list', 'bullet')} />
          <Tool icon={ListOrdered} label="Numbered list" pressed={listKind === 'number'} disabled={off} onClick={run('list', 'number')} />
          <Tool icon={ListTodo} label="Checklist" pressed={listKind === 'check'} disabled={off} onClick={run('list', 'check')} />
          <Tool icon={Outdent} label="Decrease indent" shortcut="Ctrl+[" disabled={off} onClick={run('indent', -1)} />
          <Tool icon={Indent} label="Increase indent" shortcut="Ctrl+]" disabled={off} onClick={run('indent', 1)} />
          <Tool
            icon={Pilcrow}
            label="Show formatting marks"
            pressed={Boolean(prefs.showMarks)}
            disabled={off}
            onClick={() => onPrefs({ showMarks: !prefs.showMarks })}
          />
        </Group>

        <Group label="Editing">
          <Tool icon={Search} label="Find" shortcut="Ctrl+F" pressed={findOpen === 'find'} disabled={off} onClick={run('find')} />
          <Tool icon={Replace} label="Replace" shortcut="Ctrl+H" pressed={findOpen === 'replace'} disabled={off} onClick={run('replace')} />
          <Tool icon={TextSelect} label="Select all" shortcut="Ctrl+A" disabled={off} onClick={run('selectAll')} />
        </Group>

        <Group label="Voice and proofing">
          <Tool
            icon={dictation.listening ? MicOff : Mic}
            label={
              !dictation.supported
                ? "Dictation isn't available in this browser"
                : dictation.listening
                ? 'Stop dictating'
                : "Dictate (your browser's speech service turns speech into text)"
            }
            className={dictation.listening ? 'is-recording' : ''}
            pressed={dictation.listening}
            disabled={off || !dictation.supported}
            onClick={run('dictate')}
          />
          <Tool
            icon={SpellCheck}
            label="Check spelling"
            pressed={Boolean(prefs.spellcheck)}
            onClick={() => onPrefs({ spellcheck: !prefs.spellcheck })}
          />
        </Group>

        <Group label="View">
          <Tool icon={WrapText} label="Wrap long lines" pressed={prefs.wrap} onClick={() => onPrefs({ wrap: !prefs.wrap })} />
          <Tool
            icon={Hash}
            label="Line numbers"
            pressed={prefs.lineNumbers}
            onClick={() => onPrefs({ lineNumbers: !prefs.lineNumbers })}
          />
          <Menu
            label="Markdown preview"
            align="end"
            triggerProps={{ 'data-tip': 'Markdown preview', onMouseDown: keepFocus }}
            triggerClassName={`icon-btn ribbon-btn ${prefs.preview && prefs.preview !== 'off' ? 'is-on' : ''}`}
            trigger={<Eye {...ICON} />}
          >
            {PREVIEW.map(([value, label]) => (
              <MenuItem key={value} checked={(prefs.preview || 'off') === value} onClick={() => onPrefs({ preview: value })}>
                {label}
              </MenuItem>
            ))}
            <MenuSeparator />
            <div className="menu-note">Shows headings, lists and **bold** text as formatted. The file itself stays plain text.</div>
          </Menu>
          <Menu
            label="Download"
            align="end"
            triggerProps={{ 'data-tip': 'Download', onMouseDown: keepFocus }}
            triggerClassName="icon-btn ribbon-btn"
            trigger={<Download {...ICON} />}
          >
            {downloadFormats.map((f) => (
              <MenuItem
                key={f.id}
                icon={f.id === 'docx' ? <FileType2 size={15} strokeWidth={1.75} /> : f.id === 'txt' ? <FileText size={15} strokeWidth={1.75} /> : <FileCode2 size={15} strokeWidth={1.75} />}
                hint={f.hint}
                onClick={() => onCommand('download', f.id)}
              >
                {f.label}
              </MenuItem>
            ))}
          </Menu>
        </Group>
      </div>
    </div>
  );
}
