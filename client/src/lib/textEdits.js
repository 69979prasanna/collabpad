// client/src/lib/textEdits.js
// Pure text commands for the editor toolbar. Every command takes the current
// text and selection and returns { splices, selection } (or null when there is
// nothing to do). A splice is { from, to, insert } in offsets of the ORIGINAL
// text; splices never overlap. Small, local splices (instead of rewriting a
// whole block) keep concurrent edits from other people intact once they become
// CRDT operations.

/** Apply splices to a string (used by tests and for previews). */
export function applySplicesToText(text, splices) {
  let out = text;
  for (const s of [...splices].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, s.from) + s.insert + out.slice(s.to);
  }
  return out;
}

/** Where `pos` (an offset in the original text) ends up after the splices. */
export function mapPos(pos, splices, stickToEnd = false) {
  let shift = 0;
  for (const s of [...splices].sort((a, b) => a.from - b.from)) {
    if (s.to < pos || (s.to === pos && (s.from < pos || stickToEnd))) {
      shift += s.insert.length - (s.to - s.from);
    } else if (s.from < pos) {
      // pos was inside a replaced range: move it to the end of the insert
      return s.from + shift + s.insert.length;
    }
  }
  return pos + shift;
}

function lineStartAt(text, pos) {
  return text.lastIndexOf('\n', pos - 1) + 1;
}

/** Start offsets of every line touched by the selection. */
export function selectedLineStarts(text, start, end) {
  // A selection ending right at a line start does not include that line
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const starts = [lineStartAt(text, start)];
  for (let i = text.indexOf('\n', starts[0]); i !== -1 && i < last; i = text.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return starts;
}

function lineAt(text, startOfLine) {
  const nl = text.indexOf('\n', startOfLine);
  return text.slice(startOfLine, nl === -1 ? text.length : nl);
}

function withSelection(splices, start, end) {
  if (!splices.length) return null;
  return {
    splices,
    selection: { start: mapPos(start, splices, start === end), end: mapPos(end, splices, true) },
  };
}

// ------------------------------------------------------------ Inline marks

/**
 * Wrap or unwrap the selection with a Markdown marker (** for bold, _ for
 * italic, ~~ for strikethrough, ` for code). With no selection the word at the
 * caret is used; outside a word an empty pair is inserted around the caret.
 */
export function toggleInline(text, start, end, marker) {
  const m = marker.length;
  // Already wrapped just outside the selection: unwrap
  if (
    start >= m &&
    text.slice(start - m, start) === marker &&
    text.slice(end, end + m) === marker &&
    (start !== end || m > 1)
  ) {
    const splices = [
      { from: start - m, to: start, insert: '' },
      { from: end, to: end + m, insert: '' },
    ];
    return { splices, selection: { start: start - m, end: end - m } };
  }
  // The selection itself includes the markers: unwrap
  const sel = text.slice(start, end);
  if (sel.length >= 2 * m && sel.startsWith(marker) && sel.endsWith(marker)) {
    const splices = [
      { from: start, to: start + m, insert: '' },
      { from: end - m, to: end, insert: '' },
    ];
    return { splices, selection: { start, end: end - 2 * m } };
  }

  let from = start;
  let to = end;
  if (from === to) {
    const isWord = (ch) => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
    while (isWord(text[from - 1])) from--;
    while (isWord(text[to])) to++;
  }
  // Keep surrounding whitespace outside the markers ("**word** " not "**word **")
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;

  const splices = [
    { from, to: from, insert: marker },
    { from: to, to, insert: marker },
  ];
  if (from === to) {
    return { splices: [{ from, to, insert: marker + marker }], selection: { start: from + m, end: from + m } };
  }
  return { splices, selection: { start: from + m, end: to + m } };
}

// ------------------------------------------------------------ Line prefixes

const HEADING = /^(\s*)(#{1,6})[ \t]+/;
const LIST = /^(\s*)(?:[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)/;

/** Make the selected lines a heading (level 1–6) or plain text (level 0). */
export function setHeading(text, start, end, level) {
  const splices = [];
  for (const ls of selectedLineStarts(text, start, end)) {
    const line = lineAt(text, ls);
    const match = line.match(HEADING);
    const indent = match ? match[1].length : 0;
    const oldLen = match ? match[0].length - indent : 0;
    const prefix = level > 0 ? `${'#'.repeat(level)} ` : '';
    if (line.slice(indent, indent + oldLen) === prefix) continue;
    if (!prefix && !oldLen) continue;
    splices.push({ from: ls + indent, to: ls + indent + oldLen, insert: prefix });
  }
  return withSelection(splices, start, end);
}

/** Heading level (0 = normal) of the line holding the caret. */
export function headingLevelAt(text, pos) {
  const match = lineAt(text, lineStartAt(text, pos)).match(HEADING);
  return match ? match[2].length : 0;
}

function listKindOf(line) {
  const m = line.match(LIST);
  if (!m) return null;
  const marker = m[0].slice(m[1].length);
  if (/\[[ xX]\]/.test(marker)) return 'check';
  if (/^\d/.test(marker)) return 'number';
  return 'bullet';
}

/**
 * Toggle bullets ("- "), numbering ("1. ") or a checklist ("- [ ] ") on the
 * selected lines. If every non-empty line already has that kind it is removed;
 * otherwise any other list marker is replaced. Blank lines are skipped.
 */
export function toggleList(text, start, end, kind) {
  const starts = selectedLineStarts(text, start, end).filter((ls) => lineAt(text, ls).trim() !== '');
  if (!starts.length) {
    // Empty line: just start a list here
    const ls = lineStartAt(text, start);
    const insert = kind === 'number' ? '1. ' : kind === 'check' ? '- [ ] ' : '- ';
    return withSelection([{ from: ls, to: ls, insert }], start, end);
  }
  const removing = starts.every((ls) => listKindOf(lineAt(text, ls)) === kind);
  const splices = [];
  let n = 1;
  for (const ls of starts) {
    const line = lineAt(text, ls);
    const m = line.match(LIST);
    const indent = (m ? m[1] : line.match(/^\s*/)[0]).length;
    const oldLen = m ? m[0].length - indent : 0;
    let insert = '';
    if (!removing) {
      insert = kind === 'number' ? `${n++}. ` : kind === 'check' ? '- [ ] ' : '- ';
    }
    if (line.slice(indent, indent + oldLen) === insert) continue;
    splices.push({ from: ls + indent, to: ls + indent + oldLen, insert });
  }
  return withSelection(splices, start, end);
}

/** List kind of the line holding the caret: 'bullet' | 'number' | 'check' | null. */
export function listKindAt(text, pos) {
  return listKindOf(lineAt(text, lineStartAt(text, pos)));
}

/** Indent unit used by the document: a tab, or 2 or 4 spaces (default 2). */
export function detectIndent(text) {
  let tabs = 0;
  let two = 0;
  let four = 0;
  for (const line of text.split('\n', 2000)) {
    if (line.startsWith('\t')) tabs++;
    else {
      const n = line.match(/^ */)[0].length;
      if (n && line.trim()) {
        if (n % 4 === 0) four++;
        else if (n % 2 === 0) two++;
      }
    }
  }
  if (tabs > two + four) return '\t';
  return four > two * 2 ? '    ' : '  ';
}

/** Indent (dir = 1) or outdent (dir = -1) the selected lines by one unit. */
export function indentLines(text, start, end, dir, unit = detectIndent(text)) {
  const splices = [];
  for (const ls of selectedLineStarts(text, start, end)) {
    const line = lineAt(text, ls);
    if (dir > 0) {
      if (line.trim() === '' && start !== end) continue;
      splices.push({ from: ls, to: ls, insert: unit });
    } else {
      let remove = 0;
      if (line.startsWith('\t')) remove = 1;
      else remove = Math.min(line.match(/^ */)[0].length, unit === '\t' ? 4 : unit.length);
      if (remove) splices.push({ from: ls, to: ls + remove, insert: '' });
    }
  }
  return withSelection(splices, start, end);
}

// -------------------------------------------------------------------- Find

const MAX_MATCHES = 5000;

/** All matches of a plain-text query: [{ start, end }]. */
export function findMatches(text, query, { matchCase = false, wholeWord = false } = {}) {
  if (!query) return [];
  const hay = matchCase ? text : text.toLowerCase();
  const needle = matchCase ? query : query.toLowerCase();
  const isWord = (ch) => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
  const out = [];
  for (let i = hay.indexOf(needle); i !== -1 && out.length < MAX_MATCHES; i = hay.indexOf(needle, i + needle.length)) {
    if (wholeWord && (isWord(text[i - 1]) || isWord(text[i + needle.length]))) continue;
    out.push({ start: i, end: i + needle.length });
  }
  return out;
}

/** Splices that replace every match. */
export function replaceAllSplices(matches, replacement) {
  return matches.map((m) => ({ from: m.start, to: m.end, insert: replacement }));
}
