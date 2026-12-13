// client/src/lib/exportFile.js
// Download the document as Word (.docx), plain text (.txt), or in its
// original format: the extension of the uploaded file (.java, .pdf, .md, ...).
//
// Whether a document has an original format is decided by the server: it
// checks the extension of the uploaded file (stored with the room) or, for
// other documents, of the document's name (e.g. "main.cpp"), and answers with
// a `fileType` for every kind of file CollabPad accepts. The client never
// guesses it.
//
// The .docx and .pdf are built here without any library. A Word file is a ZIP
// archive of a few XML parts: code files keep every line verbatim in a
// monospace font; Markdown documents get real Word headings and bold / italic
// / strikethrough / code formatting from the Markdown the toolbar writes. A
// PDF holds the text as typed, in a monospace font, wrapped to the page.

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MIME = 'application/pdf';

const FILE_TYPE = /^[a-z0-9+_-]{1,12}$/;
const MARKDOWN = new Set(['md', 'markdown', 'mdown', 'mkd']);
// Prose formats: laid out in Word as ordinary paragraphs, not as code
const PROSE = new Set(['txt', 'text', 'pdf', 'docx']);
// Document extensions dropped from the title when naming a download
const DOC_EXTENSIONS = new Set(['txt', 'text', 'docx', 'doc', 'pdf', ...MARKDOWN]);

export function extensionOf(name) {
  const m = /\.([A-Za-z0-9+_-]{1,10})$/.exec((name || '').trim());
  return m && m.index > 0 ? m[1].toLowerCase() : '';
}

/** A server-provided file type, or '' if missing or malformed. */
function cleanType(fileType) {
  return typeof fileType === 'string' && FILE_TYPE.test(fileType) ? fileType : '';
}

/**
 * Download name without its extension, safe for every OS. Only the document's
 * own file type or a document extension (.txt, .md, .docx, .pdf) is removed, so
 * a title such as "Release v2.0" keeps its dots.
 */
export function baseName(title, fileType = '') {
  const clean = (title || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim();
  const ext = extensionOf(clean);
  const drop = ext && (ext === cleanType(fileType) || DOC_EXTENSIONS.has(ext));
  const base = drop ? clean.slice(0, -(ext.length + 1)).trim() : clean;
  return base || 'document';
}

/**
 * The download formats: Word and plain text always, plus the original format
 * whenever the server gave the document a file type.
 */
export function exportFormats(fileType) {
  const type = cleanType(fileType);
  const formats = [
    { id: 'docx', ext: 'docx', label: 'Word document', hint: '.docx · opens in Word and Google Docs' },
    { id: 'txt', ext: 'txt', label: 'Plain text', hint: '.txt' },
  ];
  if (type) {
    formats.push({ id: 'original', ext: type, label: `Original format (.${type})`, hint: `.${type} · the document's own file type` });
  }
  return formats;
}

/** How the Word export lays out the document. */
export function docxStyleFor(title, fileType = '') {
  const type = cleanType(fileType);
  if (MARKDOWN.has(type)) return { markdown: true, monospace: false };
  if (PROSE.has(type)) return { markdown: false, monospace: false };
  if (type) return { markdown: false, monospace: true }; // code and data
  const ext = extensionOf(title);
  if (!ext || MARKDOWN.has(ext)) return { markdown: true, monospace: false };
  return { markdown: false, monospace: false };
}

/** { blob, filename } for downloading `text` as 'docx' | 'txt' | 'original'. */
export function buildExport(text, formatId, title, fileType = '') {
  const base = baseName(title, fileType);
  if (formatId === 'docx') {
    return {
      blob: new Blob([buildDocx(text, docxStyleFor(title, fileType))], { type: DOCX_MIME }),
      filename: `${base}.docx`,
    };
  }
  const ext = formatId === 'original' ? cleanType(fileType) || 'txt' : 'txt';
  if (ext === 'docx') return buildExport(text, 'docx', title, fileType);
  if (ext === 'pdf') {
    return { blob: new Blob([buildPdf(text)], { type: PDF_MIME }), filename: `${base}.pdf` };
  }
  return { blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), filename: `${base}.${ext}` };
}

// -------------------------------------------------------------------- PDF

const PAGE = { width: 595, height: 842, margin: 56 }; // A4 in points
const FONT_SIZE = 10;
const LEADING = 13;
const CHAR_WIDTH = FONT_SIZE * 0.6; // every Courier glyph is 600/1000 em wide
const COLUMNS = Math.floor((PAGE.width - 2 * PAGE.margin) / CHAR_WIDTH);
const ROWS = Math.floor((PAGE.height - 2 * PAGE.margin) / LEADING);

// Unicode characters that WinAnsiEncoding (the standard fonts' encoding)
// places in 0x80-0x9F; Latin-1 (0xA0-0xFF) maps to itself.
const WIN_ANSI = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a],
  [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92],
  [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c],
  [0x017e, 0x9e], [0x0178, 0x9f],
]);

/** One byte per character; characters the font can't show become "?". */
function winAnsiBytes(line) {
  const out = [];
  for (const ch of line) {
    const c = ch.codePointAt(0);
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff)) out.push(c);
    else out.push(WIN_ANSI.get(c) ?? 0x3f);
  }
  return out;
}

/** Split a line into rows of at most COLUMNS characters, preferring spaces. */
function wrapLine(line) {
  const chars = Array.from(line.replace(/\t/g, '    '));
  const rows = [];
  while (chars.length > COLUMNS) {
    let cut = chars.lastIndexOf(' ', COLUMNS);
    if (cut <= 0) cut = COLUMNS;
    rows.push(chars.splice(0, cut).join(''));
    if (chars[0] === ' ') chars.shift();
  }
  rows.push(chars.join(''));
  return rows;
}

/** A PDF string literal: bytes with \\, ( and ) escaped. */
function pdfString(bytes) {
  let s = '(';
  for (const b of bytes) {
    if (b === 0x5c || b === 0x28 || b === 0x29) s += '\\' + String.fromCharCode(b);
    else s += String.fromCharCode(b);
  }
  return s + ')';
}

/**
 * Build a PDF (Uint8Array) of `text`: Courier 10 pt on A4 pages, every line
 * kept, long lines wrapped. Uses only the standard Courier font, so nothing
 * is embedded and every PDF reader can show it.
 */
export function buildPdf(text) {
  const rows = String(text).replace(/\r\n?/g, '\n').split('\n').flatMap(wrapLine);
  const pages = [];
  for (let i = 0; i < rows.length; i += ROWS) pages.push(rows.slice(i, i + ROWS));
  if (!pages.length) pages.push(['']);

  // Objects: 1 catalog, 2 page tree, 3 font, then a page and its content per page
  const objects = [];
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  pages.forEach((pageRows, i) => {
    const top = PAGE.height - PAGE.margin - FONT_SIZE;
    let content = `BT /F1 ${FONT_SIZE} Tf ${LEADING} TL ${PAGE.margin} ${top} Td\n`;
    pageRows.forEach((row, n) => {
      content += `${n ? 'T* ' : ''}${pdfString(winAnsiBytes(row))} Tj\n`;
    });
    content += 'ET';
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });

  // Every string above is one byte per character (0-255), so offsets are lengths
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i);
  return bytes;
}

// ------------------------------------------------------------------- Word

// Characters XML 1.0 can't hold (Word refuses the file if they appear)
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g;

function xmlEscape(s) {
  return s
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// One run of text; tabs become Word tabs so code indentation survives
function run(text, fmt = {}) {
  if (!text) return '';
  const props = [
    fmt.bold ? '<w:b/>' : '',
    fmt.italic ? '<w:i/>' : '',
    fmt.strike ? '<w:strike/>' : '',
    fmt.code ? '<w:rStyle w:val="InlineCode"/>' : '',
  ].join('');
  const rPr = props ? `<w:rPr>${props}</w:rPr>` : '';
  const parts = text.split('\t');
  const body = parts
    .map((part, i) => `${i ? '<w:tab/>' : ''}${part ? `<w:t xml:space="preserve">${xmlEscape(part)}</w:t>` : ''}`)
    .join('');
  return `<w:r>${rPr}${body}</w:r>`;
}

const INLINE =
  /(`+)([\s\S]*?)\1|\*\*(?=\S)([\s\S]*?\S)\*\*|__(?=\S)([\s\S]*?\S)__|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*]*?[^\s*])\*|(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/u;

// Markdown inline marks to formatted runs (nested marks combine)
function inlineRuns(text, fmt = {}) {
  let out = '';
  let rest = text;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) {
      out += run(rest, fmt);
      break;
    }
    out += run(rest.slice(0, m.index), fmt);
    if (m[1] !== undefined) out += run(m[2], { ...fmt, code: true });
    else if (m[3] !== undefined || m[4] !== undefined) out += inlineRuns(m[3] ?? m[4], { ...fmt, bold: true });
    else if (m[5] !== undefined) out += inlineRuns(m[5], { ...fmt, strike: true });
    else out += inlineRuns(m[6] ?? m[7], { ...fmt, italic: true });
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

function paragraph(style, runs) {
  const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${pPr}${runs}</w:p>`;
}

function documentBody(text, { markdown, monospace }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (!markdown) {
    const style = monospace ? 'Code' : null;
    return lines.map((line) => paragraph(style, run(line))).join('');
  }
  const out = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(paragraph('Code', run(line)));
      continue;
    }
    const heading = /^\s*(#{1,6})[ \t]+(.*?)[ \t#]*$/.exec(line);
    if (heading) {
      out.push(paragraph(`Heading${Math.min(heading[1].length, 3)}`, inlineRuns(heading[2])));
      continue;
    }
    const check = /^(\s*)[-*+][ \t]+\[([ xX])\][ \t]+(.*)$/.exec(line);
    if (check) {
      out.push(paragraph(null, run(`${check[1]}${check[2] === ' ' ? '☐' : '☒'} `) + inlineRuns(check[3])));
      continue;
    }
    const bullet = /^(\s*)[-*+][ \t]+(.*)$/.exec(line);
    if (bullet) {
      out.push(paragraph(null, run(`${bullet[1]}• `) + inlineRuns(bullet[2])));
      continue;
    }
    out.push(paragraph(null, inlineRuns(line)));
  }
  return out.join('');
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function stylesXml(monospace) {
  const bodyFont = monospace ? 'Consolas' : 'Calibri';
  const heading = (id, name, size) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${id.slice(-1) - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${W_NS}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${bodyFont}" w:hAnsi="${bodyFont}" w:cs="${bodyFont}" w:eastAsia="${bodyFont}"/><w:sz w:val="${monospace ? 20 : 22}"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="${monospace ? 0 : 120}" w:line="${monospace ? 240 : 276}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    heading('Heading1', 'heading 1', 36) +
    heading('Heading2', 'heading 2', 30) +
    heading('Heading3', 'heading 3', 26) +
    `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/>` +
    `<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas" w:eastAsia="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:customStyle="1" w:styleId="InlineCode"><w:name w:val="Inline Code"/>` +
    `<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F1F1F3"/></w:rPr></w:style>` +
    `</w:styles>`
  );
}

/** A minimal, valid .docx (Office Open XML) holding `text`. */
export function buildDocx(text, { markdown = false, monospace = false } = {}) {
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${W_NS}"><w:body>${documentBody(text, { markdown, monospace }) || '<w:p/>'}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`;
  const files = [
    [
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
        `</Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `</Relationships>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    ],
    ['word/document.xml', documentXml],
    ['word/styles.xml', stylesXml(monospace)],
  ];
  const encoder = new TextEncoder();
  return zipStore(files.map(([name, content]) => [name, encoder.encode(content)]));
}

// -------------------------------------------------------------------- ZIP

let CRC_TABLE = null;
function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A ZIP archive with every entry stored uncompressed (all Word needs). */
export function zipStore(entries) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  // 1980-01-01 00:00, the earliest DOS date: keeps output byte-for-byte stable
  const DOS_TIME = 0;
  const DOS_DATE = 0x21;

  for (const [name, data] of entries) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true); // version made by
    dir.setUint16(6, 20, true); // version needed
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, DOS_TIME, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);

    offset += 30 + nameBytes.length + data.length;
  }

  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let pos = 0;
  for (const c of all) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
