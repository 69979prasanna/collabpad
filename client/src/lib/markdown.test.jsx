// Unit tests for the Markdown preview renderer.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMarkdown, safeHref } from './markdown.jsx';

const html = (md) => renderToStaticMarkup(<>{renderMarkdown(md)}</>);

describe('renderMarkdown', () => {
  it('renders headings, paragraphs and inline marks', () => {
    expect(html('# Title\n\nSome **bold**, _italic_, ~~gone~~ and `code`.')).toBe(
      '<h1>Title</h1><p>Some <strong>bold</strong>, <em>italic</em>, <del>gone</del> and <code>code</code>.</p>'
    );
  });

  it('does not treat snake_case as italic', () => {
    expect(html('use snake_case_name here')).toBe('<p>use snake_case_name here</p>');
  });

  it('renders nested lists and checklists', () => {
    expect(html('- a\n  - b\n- c')).toBe('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
    expect(html('1. one\n2. two')).toBe('<ol><li>one</li><li>two</li></ol>');
    expect(html('- [x] done\n- [ ] todo')).toContain('checked=""');
  });

  it('keeps code blocks verbatim', () => {
    expect(html('```js\nconst a = **b**;\n```')).toBe('<pre data-lang="js"><code>const a = **b**;</code></pre>');
  });

  it('renders quotes and rules', () => {
    expect(html('> quoted\n\n---')).toBe('<blockquote><p>quoted</p></blockquote><hr/>');
  });

  it('escapes HTML in the document instead of rendering it', () => {
    const out = html('<img src=x onerror=alert(1)> <script>bad()</script>');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script&gt;');
  });

  it('only links safe URLs', () => {
    expect(html('[site](https://example.com)')).toBe(
      '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a></p>'
    );
    expect(html('[x](javascript:alert(1))')).not.toContain('<a');
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,hi')).toBeNull();
    expect(safeHref('mailto:someone@example.com')).toBe('mailto:someone@example.com');
  });
});
