// Unit tests for downloads: format choice, file names, and the .docx writer.
// Each generated Word file is read back with mammoth (the same library the app
// uses to import .docx uploads), so these prove the files are valid Word files.
import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth';
import { baseName, buildDocx, buildExport, docxStyleFor, exportFormats, extensionOf, zipStore } from './exportFile.js';

const read = (bytes) => mammoth.extractRawText({ buffer: Buffer.from(bytes) }).then((r) => r.value);
const html = (bytes) => mammoth.convertToHtml({ buffer: Buffer.from(bytes) }).then((r) => r.value);

describe('names and formats', () => {
  it('reads extensions and base names', () => {
    expect(extensionOf('Hello.java')).toBe('java');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('.env')).toBe('');
    expect(extensionOf('Release notes')).toBe('');
    expect(baseName('Hello.java')).toBe('Hello');
    expect(baseName('a/b:c?.py')).toBe('a b c');
    expect(baseName('')).toBe('document');
  });

  it('offers Word and text always, and the original format for code files', () => {
    expect(exportFormats('Notes').map((f) => f.id)).toEqual(['docx', 'txt']);
    expect(exportFormats('report.pdf').map((f) => f.id)).toEqual(['docx', 'txt']);
    expect(exportFormats('plain.txt').map((f) => f.id)).toEqual(['docx', 'txt']);
    for (const name of ['Main.java', 'app.py', 'main.c', 'x.cpp', 'go.mod', 'README.md']) {
      const original = exportFormats(name).find((f) => f.id === 'original');
      expect(original.ext).toBe(extensionOf(name));
    }
  });

  it('names downloads after the document', async () => {
    const text = 'class Hello {}';
    expect(buildExport(text, 'original', 'Hello.java').filename).toBe('Hello.java');
    expect(buildExport(text, 'txt', 'Hello.java').filename).toBe('Hello.txt');
    expect(buildExport(text, 'docx', 'Hello.java').filename).toBe('Hello.docx');
    expect(buildExport(text, 'txt', 'Release notes').filename).toBe('Release notes.txt');
    const original = buildExport(text, 'original', 'Hello.java').blob;
    expect(await original.text()).toBe(text);
  });

  it('lays out code verbatim and Markdown as formatted text', () => {
    expect(docxStyleFor('Main.java')).toEqual({ markdown: false, monospace: true });
    expect(docxStyleFor('README.md')).toEqual({ markdown: true, monospace: false });
    expect(docxStyleFor('Notes')).toEqual({ markdown: true, monospace: false });
    expect(docxStyleFor('plain.txt')).toEqual({ markdown: false, monospace: false });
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
