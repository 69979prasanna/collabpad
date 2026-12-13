import { describe, it, expect } from 'vitest';
import {
  classifyFile,
  extensionOf,
  importFile,
  ImportError,
  looksBinary,
  normalizeText,
  MAX_UPLOAD_CHARS,
} from './fileImport';

const file = (name, content) => new File([content], name);

describe('classifyFile', () => {
  it('routes PDF and Word to their extractors', () => {
    expect(classifyFile(file('a.PDF', ''))).toBe('pdf');
    expect(classifyFile(file('report.docx', ''))).toBe('docx');
  });

  it('treats text, markdown and any code file as text', () => {
    for (const name of ['a.txt', 'README.md', 'main.py', 'App.jsx', 'lib.rs', 'Makefile', 'x.kt', '.env.example']) {
      expect(classifyFile(file(name, ''))).toBe('text');
    }
  });

  it('refuses old .doc and known binary formats with a helpful message', () => {
    expect(() => classifyFile(file('old.doc', ''))).toThrow(/\.docx/);
    expect(() => classifyFile(file('photo.png', ''))).toThrow(ImportError);
    expect(() => classifyFile(file('archive.zip', ''))).toThrow(/can't be imported/);
  });
});

describe('text helpers', () => {
  it('extensionOf ignores dotfiles without an extension', () => {
    expect(extensionOf('.gitignore')).toBe('');
    expect(extensionOf('a.tar.GZ')).toBe('gz');
  });

  it('normalizes line endings and drops a BOM (the textarea has no \\r)', () => {
    expect(normalizeText('﻿a\r\nb\rc\n')).toBe('a\nb\nc\n');
  });

  it('spots binary content', () => {
    expect(looksBinary('plain text')).toBe(false);
    expect(looksBinary('PK\0\x03')).toBe(true);
    expect(looksBinary('�'.repeat(5) + 'abc')).toBe(true);
  });
});

describe('importFile', () => {
  it('reads a code file as text with its name as the title', async () => {
    const out = await importFile(file('main.py', 'print("hi")\r\n'));
    expect(out).toEqual({ text: 'print("hi")\n', title: 'main.py', fileName: 'main.py' });
  });

  it('rejects empty, binary and too-long files', async () => {
    await expect(importFile(file('empty.txt', '  \n'))).rejects.toThrow(/empty/);
    await expect(importFile(file('blob.txt', new Uint8Array([0, 1, 2, 3])))).rejects.toThrow(/text file/);
    await expect(importFile(file('big.md', 'x'.repeat(MAX_UPLOAD_CHARS + 1)))).rejects.toThrow(/limit/);
  });

  it('accepts a file exactly at the limit', async () => {
    const out = await importFile(file('max.txt', 'x'.repeat(MAX_UPLOAD_CHARS)));
    expect(out.text).toHaveLength(MAX_UPLOAD_CHARS);
  });
});
