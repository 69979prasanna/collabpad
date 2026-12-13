// client/src/lib/fileImport.js
// Turns an uploaded file into plain text for a new document.
// Text, Markdown and source files are read directly; PDF and Word (.docx) text
// is extracted in the browser. The PDF and Word libraries are loaded only when
// such a file is uploaded, so they do not slow down opening the editor.

// Must match MAX_UPLOAD_CHARS in server_py/main.py (UTF-16 code units).
export const MAX_UPLOAD_CHARS = 50_000;
// Upper bound on the file itself (a PDF can be large and still hold little text).
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export const ACCEPTED_HINT = 'PDF, Word (.docx), text, Markdown or code';

// Formats that are definitely not text. Anything else is tried as UTF-8 text,
// so every programming-language file works without listing its extension.
// Keep in step with UNSUPPORTED_EXTENSIONS in server_py/file_types.py, which
// also refuses these (and .doc).
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'avif',
  'mp3', 'wav', 'ogg', 'flac', 'mp4', 'mov', 'avi', 'mkv', 'webm',
  'zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz', 'tar',
  'exe', 'dll', 'so', 'dylib', 'bin', 'class', 'jar', 'pyc', 'o', 'obj', 'wasm',
  'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pages', 'key', 'numbers',
  'sqlite', 'db', 'woff', 'woff2', 'ttf', 'otf', 'psd', 'ai', 'sketch', 'fig',
]);

export class ImportError extends Error {}

export function extensionOf(name) {
  const dot = (name || '').lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** 'pdf' | 'docx' | 'text', or throws ImportError for formats we cannot read. */
export function classifyFile(file) {
  const ext = extensionOf(file.name);
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'doc') {
    throw new ImportError('Old Word files (.doc) are not supported. Save it as .docx and upload again.');
  }
  if (BINARY_EXTENSIONS.has(ext)) {
    throw new ImportError(`.${ext} files can't be imported. Upload a ${ACCEPTED_HINT} file.`);
  }
  return 'text';
}

/** Editor-safe text: no BOM, \n line endings (the textarea drops \r), no NULs. */
export function normalizeText(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

/** True if decoded content looks like a binary file rather than text. */
export function looksBinary(text) {
  if (text.includes('\0')) return true;
  if (!text.length) return false;
  let replacements = 0;
  for (const ch of text) if (ch === '�') replacements++;
  return replacements / text.length > 0.01;
}

async function readPdf(file) {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    task.destroy();
    throw new ImportError(
      err?.name === 'PasswordException'
        ? 'This PDF is password-protected. Remove the password and upload again.'
        : 'This PDF could not be read. It may be damaged.'
    );
  }
  const pages = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      let page = '';
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        page += item.str + (item.hasEOL ? '\n' : '');
      }
      pages.push(page.trim());
    }
  } finally {
    await task.destroy(); // frees the worker
  }
  const text = pages.join('\n\n').trim();
  if (!text) {
    throw new ImportError('No text was found in this PDF. Scanned PDFs (images of pages) are not supported.');
  }
  return text;
}

async function readDocx(file) {
  const mammoth = await import('mammoth');
  try {
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return value;
  } catch {
    throw new ImportError('This Word file could not be read. It may be damaged.');
  }
}

/**
 * Read a File into { text, title }. Throws ImportError with a message that
 * can be shown to the user.
 */
export async function importFile(file) {
  if (!file) throw new ImportError('No file was selected.');
  if (file.size > MAX_FILE_BYTES) {
    throw new ImportError(`This file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
  }
  const kind = classifyFile(file);

  let text;
  if (kind === 'pdf') text = await readPdf(file);
  else if (kind === 'docx') text = await readDocx(file);
  else {
    text = await file.text();
    if (looksBinary(text)) {
      throw new ImportError(`"${file.name}" doesn't look like a text file. Upload a ${ACCEPTED_HINT} file.`);
    }
  }

  text = normalizeText(text);
  if (!text.trim()) throw new ImportError(`"${file.name}" is empty.`);
  if (text.length > MAX_UPLOAD_CHARS) {
    throw new ImportError(
      `"${file.name}" has ${text.length.toLocaleString()} characters; the limit is ${MAX_UPLOAD_CHARS.toLocaleString()}.`
    );
  }
  // fileName goes to the server, which checks its extension and keeps it as
  // the format the document can later be downloaded in
  return { text, title: file.name.slice(0, 120), fileName: file.name.slice(0, 255) };
}
