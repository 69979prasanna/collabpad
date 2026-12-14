// Unit tests for downloads: format choice, file names, and the .docx writer.
// Each generated Word file is read back with mammoth (the same library the app
// uses to import .docx uploads), so these prove the files are valid Word files.
import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { baseName, buildDocx, buildExport, buildPdf, docxStyleFor, exportFormats, extensionOf, zipStore } from './exportFile.js';

const read = (bytes) => mammoth.extractRawText({ buffer: Buffer.from(bytes) }).then((r) => r.value);
const html = (bytes) => mammoth.convertToHtml({ buffer: Buffer.from(bytes) }).then((r) => r.value);

describe('names and formats', () => {
  it('reads extensions and base names', () => {
    expect(extensionOf('Hello.java')).toBe('java');
    expect(extensionOf('.env')).toBe('');
    expect(extensionOf('Release notes')).toBe('');
    expect(baseName('Hello.java', 'java')).toBe('Hello');
    expect(baseName('notes.md')).toBe('notes');
    expect(baseName('Release v2.0')).toBe('Release v2.0');
    expect(baseName('a/b:c?')).toBe('a b c');
    expect(baseName('')).toBe('document');
  });

  it('offers the original format only when the server gave a file type', () => {
    expect(exportFormats('').map((f) => f.id)).toEqual(['docx', 'txt']);
    expect(exportFormats(undefined).map((f) => f.id)).toEqual(['docx', 'txt']);
    expect(exportFormats('Not a type!').map((f) => f.id)).toEqual(['docx', 'txt']);
    const java = exportFormats('java');
    expect(java.map((f) => f.id)).toEqual(['docx', 'txt', 'original']);
    expect(java[2].label).toBe('Original format (.java)');
  });

  it('names downloads after the document', async () => {
    const text = 'class Hello {}';
    expect(buildExport(text, 'original', 'Hello.java', 'java').filename).toBe('Hello.java');
    expect(buildExport(text, 'original', 'Greeting', 'java').filename).toBe('Greeting.java');
    expect(buildExport(text, 'txt', 'Hello.java', 'java').filename).toBe('Hello.txt');
    expect(buildExport(text, 'docx', 'Hello.java', 'java').filename).toBe('Hello.docx');
    expect(buildExport(text, 'txt', 'Release notes').filename).toBe('Release notes.txt');
    expect(await buildExport(text, 'original', 'Hello.java', 'java').blob.text()).toBe(text);
  });

  it('lays out code verbatim and Markdown as formatted text', () => {
    expect(docxStyleFor('Hello.java', 'java')).toEqual({ markdown: false, monospace: true });
    expect(docxStyleFor('README.md')).toEqual({ markdown: true, monospace: false });
    expect(docxStyleFor('Notes')).toEqual({ markdown: true, monospace: false });
    expect(docxStyleFor('plain.txt')).toEqual({ markdown: false, monospace: false });
    // With a server-given type, the type decides
    expect(docxStyleFor('Notes', 'md')).toEqual({ markdown: true, monospace: false });
    expect(docxStyleFor('Cheat sheet', 'pdf')).toEqual({ markdown: false, monospace: false });
    expect(docxStyleFor('data', 'csv')).toEqual({ markdown: false, monospace: true });
  });
});

describe('buildDocx', () => {
  it('keeps every line of a code file, including indentation and symbols', async () => {
    const code = 'public class Hello {\n\tpublic static void main(String[] a) {\n\t\tif (a.length < 1 && true) {}\n\t}\n}\n';
    const text = await read(buildDocx(code, { monospace: true }));
    expect(text.replace(/\n\n/g, '\n').trim()).toBe(code.trim());
  });

  it('turns Markdown headings and marks into Word formatting', async () => {
    const out = await html(buildDocx('# Title\n## Part\nSome **bold**, _italic_ and `code`.\n- item', { markdown: true }));
    expect(out).toContain('<h1>Title</h1>');
    expect(out).toContain('<h2>Part</h2>');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>italic</em>');
    expect(out).toContain('• item');
  });

  it('survives characters XML cannot hold and an empty document', async () => {
    expect(await read(buildDocx('a\u0001b <&> "q"'))).toContain('ab <&> "q"');
    expect((await read(buildDocx(''))).trim()).toBe('');
  });

  it('writes a well-formed ZIP', () => {
    const zip = zipStore([['a.txt', new TextEncoder().encode('hi')]]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 22 + 10, true)).toBe(1);
  });
});

// Read a PDF back with pdf.js (the library the app uses to import PDFs):
// one string per page, rows joined by newlines.
async function pdfPages(bytes) {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  const pdf = await task.promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    pages.push(items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join(''));
  }
  await task.destroy();
  return pages;
}

describe('original formats beyond code', () => {
  it('offers the original format for every accepted file type', () => {
    for (const type of ['pdf', 'docx', 'md', 'txt', 'csv']) {
      const formats = exportFormats(type);
      expect(formats.map((f) => f.id)).toEqual(['docx', 'txt', 'original']);
      expect(formats[2].label).toBe(`Original format (.${type})`);
    }
  });

  it('downloads a .pdf document as a real PDF', async () => {
    const out = buildExport('#include<reg51.h>\nvoid delay()', 'original', '4TH EXP CHEAT.pdf', 'pdf');
    expect(out.filename).toBe('4TH EXP CHEAT.pdf');
    expect(out.blob.type).toBe('application/pdf');
    const bytes = new Uint8Array(await out.blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe('%PDF-1.4');
    const [page] = await pdfPages(bytes);
    expect(page).toContain('#include<reg51.h>');
    expect(page).toContain('void delay()');
  });

  it('downloads a .docx document as a Word file and other types as text', async () => {
    const docx = buildExport('Hello from Word', 'original', 'Letter.docx', 'docx');
    expect(docx.filename).toBe('Letter.docx');
    expect(await read(await docx.blob.arrayBuffer())).toContain('Hello from Word');
    const md = buildExport('# Notes', 'original', 'notes.md', 'md');
    expect(md.filename).toBe('notes.md');
    expect(await md.blob.text()).toBe('# Notes');
  });

  it('PDFs keep special characters, wrap long lines and add pages', async () => {
    const lines = ['Tabs\tand (parens) \\ backslash', 'Caf\u00e9 \u2013 \u201cquoted\u201d \u20ac5', 'emoji \u{1F600} ok', 'x'.repeat(200)];
    for (let i = 0; i < 70; i++) lines.push(`line ${i}`);
    const bytes = buildPdf(lines.join('\n'));
    // Tabs become four spaces; ( ) and \\ are escaped in the PDF itself
    expect(new TextDecoder('latin1').decode(bytes)).toContain('(Tabs    and \\(parens\\) \\\\ backslash) Tj');
    const pages = await pdfPages(bytes);
    expect(pages.length).toBe(2);
    expect(pages[0]).toMatch(/Tabs\s+and \(parens\) \\ backslash/);
    expect(pages[0]).toContain('Caf\u00e9 \u2013 \u201cquoted\u201d \u20ac5');
    expect(pages[0]).toContain('emoji ? ok');
    expect(pages[0]).toContain('x'.repeat(80) + '\n' + 'x'.repeat(80));
    expect(pages[1]).toContain('line 69');
  });

  it('an empty document is still a valid one-page PDF', async () => {
    expect((await pdfPages(buildPdf(''))).length).toBe(1);
  });
});
