// client/src/lib/markdown.jsx
// A small Markdown renderer for the preview pane. It builds React elements
// directly (never HTML strings), so document text can't inject markup or
// script. Supported: headings, paragraphs, bold, italic, strikethrough,
// inline code, fenced code blocks, bullet / numbered / check lists (nested by
// indentation), block quotes, horizontal rules and links (http, https, mailto
// and in-page anchors only).
import React from 'react';

const INLINE =
  /(`+)([\s\S]*?)\1|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])|\[([^\]\n]+)\]\(([^)\s]+)\)/u;

export function safeHref(href) {
  return /^(https?:\/\/|mailto:|#)/i.test(href) ? href : null;
}

export function renderInline(text, key = 'i') {
  const out = [];
  let rest = text;
  let n = 0;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out.push(rest);
      break;
    }
    if (m.index > 0) out.push(rest.slice(0, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) out.push(<code key={k}>{m[2]}</code>);
    else if (m[3] !== undefined) out.push(<strong key={k}>{renderInline(m[3], k)}</strong>);
    else if (m[4] !== undefined) out.push(<strong key={k}>{renderInline(m[4], k)}</strong>);
    else if (m[5] !== undefined) out.push(<del key={k}>{renderInline(m[5], k)}</del>);
    else if (m[6] !== undefined) out.push(<em key={k}>{renderInline(m[6], k)}</em>);
    else if (m[7] !== undefined) out.push(<em key={k}>{renderInline(m[7], k)}</em>);
    else {
      const href = safeHref(m[9]);
      out.push(
        href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(m[8], k)}
          </a>
        ) : (
          m[0]
        )
      );
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])[ \t]+(?:\[([ xX])\][ \t]+)?(.*)$/;

function indentWidth(ws) {
  return ws.replace(/\t/g, '    ').length;
}

// Parse consecutive list lines into a nested tree
function buildList(items, key) {
  const root = { children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const item of items) {
    while (stack.length > 1 && item.indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].node;
    const node = { ...item, children: [] };
    parent.children.push(node);
    stack.push({ indent: item.indent, node });
  }
  const renderLevel = (nodes, k) => {
    const ordered = /^\d/.test(nodes[0].marker);
    const Tag = ordered ? 'ol' : 'ul';
    const start = ordered ? parseInt(nodes[0].marker, 10) : undefined;
    return (
      <Tag key={k} start={start !== 1 ? start : undefined} className={nodes.some((x) => x.check) ? 'md-checklist' : undefined}>
        {nodes.map((x, i) => (
          <li key={i} className={x.check ? 'md-check' : undefined}>
            {x.check && <input type="checkbox" checked={x.check === 'x'} readOnly disabled aria-label={x.check === 'x' ? 'Done' : 'Not done'} />}
            {renderInline(x.text, `${k}-${i}`)}
            {x.children.length > 0 && renderLevel(x.children, `${k}-${i}-c`)}
          </li>
        ))}
      </Tag>
    );
  };
  return renderLevel(root.children, key);
}

export function renderMarkdown(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `b${key++}`;

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      blocks.push(
        <pre key={k} data-lang={fence[2] || undefined}>
          <code>{body.join('\n')}</code>
        </pre>
      );
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})[ \t]+(.*?)[ \t#]*$/);
    if (heading) {
      const Tag = `h${heading[1].length}`;
      blocks.push(<Tag key={k}>{renderInline(heading[2], k)}</Tag>);
      i++;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={k} />);
      i++;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ''));
      blocks.push(<blockquote key={k}>{renderMarkdown(body.join('\n'))}</blockquote>);
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const items = [];
      while (i < lines.length && LIST_ITEM.test(lines[i])) {
        const m = lines[i].match(LIST_ITEM);
        items.push({
          indent: indentWidth(m[1]),
          marker: m[2],
          check: m[3] === undefined ? null : m[3].toLowerCase(),
          text: m[4],
        });
        i++;
      }
      blocks.push(buildList(items, k));
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(#{1,6}[ \t]|```|~~~|>)/.test(lines[i]) &&
      !LIST_ITEM.test(lines[i])
    ) {
      para.push(lines[i++].trim());
    }
    blocks.push(<p key={k}>{renderInline(para.join(' '), k)}</p>);
  }
  return blocks;
}
