#!/usr/bin/env node
/**
 * Zero-dependency pure Node.js PDF 1.4 generator for IRIDIUM663 QUANT LAB Developer Guide.
 * Reads ./developer_guide.md and writes ./IRIDIUM663_Developer_Guide.pdf.
 *
 * Features:
 * - Two-pass layout for exact clickable Table of Contents (/Link + /Dest) and PDF /Outlines bookmarks
 * - Running headers, footers, and "Page X of Y" numbering
 * - Standard PDF Type 1 fonts (Helvetica / Courier) with accurate width metrics & WinAnsi encoding
 * - Styled callout boxes, zebra-striped tables with repeating headers, inline bold/italic/code, code blocks
 * - 4 native PDF vector diagrams (architecture, dataflow, roll_holdout, equity_dual_basis)
 *
 * Usage: node build_guide_pdf.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INPUT_MD = path.join(__dirname, 'developer_guide.md');
const OUTPUT_PDF = path.join(__dirname, 'IRIDIUM663_Developer_Guide.pdf');

// --- Page Geometry (US Letter: 612 x 792 pt) ---
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN_L = 46;
const MARGIN_R = 46;
const MARGIN_T = 56;
const MARGIN_B = 50;
const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R; // 520 pt
const TOP_Y = PAGE_H - MARGIN_T;
const BOT_Y = MARGIN_B;

// --- Palette (RGB 0..1) ---
const C = {
  navy: [0.06, 0.09, 0.16],       // #0F172A
  navyMid: [0.12, 0.16, 0.24],    // #1E293B
  slate: [0.28, 0.34, 0.43],      // #475569
  muted: [0.42, 0.47, 0.55],      // #64748B
  border: [0.80, 0.84, 0.88],     // #CBD5E1
  borderSoft: [0.89, 0.91, 0.94], // #E2E8F0
  zebra: [0.965, 0.975, 0.985],   // #F6F8FB
  codeBg: [0.945, 0.955, 0.97],   // #F1F4F9
  codeInlineBg: [0.91, 0.93, 0.96],
  white: [1, 1, 1],
  amber: [0.85, 0.47, 0.02],      // #D97706
  amberSoft: [1.0, 0.97, 0.92],
  cyan: [0.01, 0.52, 0.78],       // #0284C7
  cyanSoft: [0.93, 0.98, 1.0],
  indigo: [0.31, 0.27, 0.90],     // #4F46E5
  indigoSoft: [0.95, 0.95, 1.0],
  emerald: [0.02, 0.59, 0.41],    // #059669
  emeraldSoft: [0.92, 0.99, 0.96],
  rose: [0.78, 0.11, 0.28],       // #BE123C
  roseSoft: [1.0, 0.94, 0.95],
  violet: [0.43, 0.16, 0.85],     // #6D28D9
  violetSoft: [0.96, 0.94, 1.0],
};

// --- WinAnsi Character Mapping for PDF Type 1 Fonts ---
const UNICODE_TO_WINANSI = {
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2026: 0x85, // …
  0x00b7: 0xb7, // ·
  0x00d7: 0xd7, // ×
  0x00b1: 0xb1, // ±
  0x00a2: 0xa2, // ¢
  0x00b9: 0xb9, // ¹
  0x00b2: 0xb2, // ²
  0x00b3: 0xb3, // ³
  0x00e9: 0xe9, // é
  0x00f3: 0xf3, // ó
};

const UNICODE_TO_ASCII_FALLBACK = {
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '▲': '^',
  '▼': 'v',
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
  '≈': '~',
  '√': 'sqrt',
  'Σ': 'SUM',
  'Φ': 'Phi',
  'γ': 'gamma',
  'μ': 'mu',
  'σ': 'sigma',
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '⁴': '^4',
  '⁻': '-',
  '✓': '[ok]',
};

function sanitizeText(input) {
  let out = '';
  for (const ch of String(input ?? '')) {
    if (UNICODE_TO_ASCII_FALLBACK[ch]) {
      out += UNICODE_TO_ASCII_FALLBACK[ch];
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === 0x09) out += '  ';
    else if (code >= 0x20 && code <= 0x7e) out += ch;
    else if (UNICODE_TO_WINANSI[code] !== undefined) out += ch;
    else if (code >= 0xa0 && code <= 0xff) out += ch;
    else out += ' ';
  }
  return out;
}

function pdfEscapeBytes(str) {
  const s = sanitizeText(str);
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0);
    const b = code <= 0x7f ? code : (UNICODE_TO_WINANSI[code] ?? (code <= 0xff ? code : 0x3f));
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out += '\\' + String.fromCharCode(b);
    } else if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else {
      out += '\\' + b.toString(8).padStart(3, '0');
    }
  }
  return out;
}

// --- Approximate Helvetica / Courier Metrics (in ems) ---
const HELV_WIDTHS = {
  ' ': 0.278, '!': 0.278, '"': 0.355, '#': 0.556, '$': 0.556, '%': 0.889, '&': 0.667, "'": 0.191,
  '(': 0.333, ')': 0.333, '*': 0.389, '+': 0.584, ',': 0.278, '-': 0.333, '.': 0.278, '/': 0.278,
  '0': 0.556, '1': 0.556, '2': 0.556, '3': 0.556, '4': 0.556, '5': 0.556, '6': 0.556, '7': 0.556,
  '8': 0.556, '9': 0.556, ':': 0.278, ';': 0.278, '<': 0.584, '=': 0.584, '>': 0.584, '?': 0.556,
  '@': 1.015, 'A': 0.667, 'B': 0.667, 'C': 0.722, 'D': 0.722, 'E': 0.667, 'F': 0.611, 'G': 0.778,
  'H': 0.722, 'I': 0.278, 'J': 0.500, 'K': 0.667, 'L': 0.556, 'M': 0.833, 'N': 0.722, 'O': 0.778,
  'P': 0.667, 'Q': 0.778, 'R': 0.722, 'S': 0.667, 'T': 0.611, 'U': 0.722, 'V': 0.667, 'W': 0.944,
  'X': 0.667, 'Y': 0.667, 'Z': 0.611, '[': 0.278, '\\': 0.278, ']': 0.278, '^': 0.469, '_': 0.556,
  '`': 0.333, 'a': 0.556, 'b': 0.556, 'c': 0.500, 'd': 0.556, 'e': 0.556, 'f': 0.278, 'g': 0.556,
  'h': 0.556, 'i': 0.222, 'j': 0.222, 'k': 0.500, 'l': 0.222, 'm': 0.833, 'n': 0.556, 'o': 0.556,
  'p': 0.556, 'q': 0.556, 'r': 0.333, 's': 0.500, 't': 0.278, 'u': 0.556, 'v': 0.500, 'w': 0.722,
  'x': 0.500, 'y': 0.500, 'z': 0.500, '{': 0.334, '|': 0.260, '}': 0.334, '~': 0.584,
  '—': 1.000, '–': 0.556, '·': 0.278, '•': 0.350, '×': 0.584, '±': 0.584, '¢': 0.556, '…': 1.000,
  '²': 0.333, '³': 0.333, '¹': 0.333, '“': 0.333, '”': 0.333, '‘': 0.222, '’': 0.222,
};

function measureText(text, fontKey, size) {
  const s = sanitizeText(text);
  if (fontKey === 'F4' || fontKey === 'F5') {
    return s.length * size * 0.60;
  }
  const boldMul = fontKey === 'F2' ? 1.08 : 1.0;
  let w = 0;
  for (const ch of s) {
    const base = HELV_WIDTHS[ch] ?? 0.556;
    w += (fontKey === 'F2' && ch === ' ') ? Math.max(base, 0.31) : base;
  }
  return w * size * boldMul;
}

// --- Inline Markdown Parser (**bold**, *italic*, `code`) ---
function parseInline(raw) {
  const s = sanitizeText(raw);
  const runs = [];
  let i = 0;
  let buf = '';
  const flush = (style) => {
    if (buf) {
      runs.push({ text: buf, style });
      buf = '';
    }
  };
  while (i < s.length) {
    if (s[i] === '`') {
      const end = s.indexOf('`', i + 1);
      if (end !== -1) {
        flush('normal');
        runs.push({ text: s.slice(i + 1, end), style: 'code' });
        i = end + 1;
        continue;
      }
    }
    if (s.startsWith('**', i)) {
      const end = s.indexOf('**', i + 2);
      if (end !== -1) {
        flush('normal');
        const inner = s.slice(i + 2, end);
        // Handle backtick inside bold cleanly
        if (inner.includes('`')) {
          const sub = parseInline(inner);
          for (const r of sub) runs.push({ text: r.text, style: r.style === 'code' ? 'codebold' : 'bold' });
        } else {
          runs.push({ text: inner, style: 'bold' });
        }
        i = end + 2;
        continue;
      }
    }
    if (s[i] === '*' && s[i + 1] !== ' ' && s[i + 1] !== '*') {
      const end = s.indexOf('*', i + 1);
      if (end !== -1 && s[end - 1] !== ' ') {
        flush('normal');
        runs.push({ text: s.slice(i + 1, end), style: 'italic' });
        i = end + 1;
        continue;
      }
    }
    buf += s[i++];
  }
  flush('normal');
  return runs;
}

function styleToFont(style, baseBold = false) {
  if (style === 'code') return { font: 'F4', scale: 0.90, isCode: true };
  if (style === 'codebold') return { font: 'F5', scale: 0.90, isCode: true };
  if (style === 'bold') return { font: 'F2', scale: 1.0, isCode: false };
  if (style === 'italic') return { font: 'F3', scale: 1.0, isCode: false };
  return { font: baseBold ? 'F2' : 'F1', scale: 1.0, isCode: false };
}

// Wrap styled runs into lines fitting maxW
function wrapRuns(runs, maxW, size, baseBold = false) {
  // Split into tokens preserving spaces cleanly
  const tokens = [];
  for (const r of runs) {
    const f = styleToFont(r.style, baseBold);
    const fSize = size * f.scale;
    if (f.isCode) {
      // Keep expressions & identifiers intact; only split on whitespace or '/' if very long
      const parts = r.text.length > 34
        ? r.text.split(/(\s+|\/)/g).filter(Boolean)
        : [r.text];
      parts.forEach((p, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === parts.length - 1;
        tokens.push({
          text: p,
          font: f.font,
          size: fSize,
          isCode: true,
          isSpace: false,
          codePadL: isFirst ? 2.0 : 0,
          codePadR: isLast ? 2.0 : 0,
        });
      });
    } else {
      const parts = r.text.split(/(\s+)/);
      for (const p of parts) {
        if (!p) continue;
        tokens.push({
          text: p,
          font: f.font,
          size: fSize,
          isCode: false,
          isSpace: /^\s+$/.test(p),
          codePadL: 0,
          codePadR: 0,
        });
      }
    }
  }

  const lines = [];
  let cur = [];
  let curW = 0;

  const pushLine = () => {
    while (cur.length > 0 && cur[cur.length - 1].isSpace) {
      curW -= cur[cur.length - 1].w;
      cur.pop();
    }
    lines.push({ tokens: cur, width: curW });
    cur = [];
    curW = 0;
  };

  for (const tok of tokens) {
    const pad = tok.isCode ? ((tok.codePadL ?? 0) + (tok.codePadR ?? 0)) : 0;
    const w = measureText(tok.text, tok.font, tok.size) + pad;
    if (tok.isSpace && cur.length === 0) continue;
    if (cur.length > 0 && curW + w > maxW && !tok.isSpace) {
      pushLine();
    }
    // Force split ultra-long single word
    if (w > maxW && cur.length === 0) {
      let chunk = '';
      for (const ch of tok.text) {
        const cw = measureText(chunk + ch, tok.font, tok.size) + pad;
        if (chunk.length > 0 && cw > maxW) {
          cur.push({ ...tok, text: chunk, w: measureText(chunk, tok.font, tok.size) + pad });
          curW = cur[0].w;
          pushLine();
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      if (chunk) {
        const lw = measureText(chunk, tok.font, tok.size) + pad;
        cur.push({ ...tok, text: chunk, w: lw });
        curW = lw;
      }
    } else {
      cur.push({ ...tok, w });
      curW += w;
    }
  }
  if (cur.length > 0) pushLine();
  return lines.length > 0 ? lines : [{ tokens: [], width: 0 }];
}

function wrapMonoLines(text, maxW, size) {
  const s = sanitizeText(text);
  const charW = size * 0.60;
  const maxChars = Math.max(20, Math.floor(maxW / charW));
  if (s.length <= maxChars) return [s];
  const out = [];
  let rem = s;
  while (rem.length > maxChars) {
    let brk = rem.lastIndexOf(' ', maxChars);
    if (brk < maxChars * 0.5) brk = maxChars;
    out.push(rem.slice(0, brk));
    rem = rem.slice(brk).replace(/^ /, '');
  }
  if (rem.length > 0) out.push(rem);
  return out;
}

// --- Markdown Block Parser ---
function parseMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  // Skip front title header block (used by Cover Page)
  const meta = { title: 'IRIDIUM663 QUANT LAB', subtitle: 'Developer Guide', items: [] };
  while (i < lines.length && lines[i].trim() !== '---') {
    const ln = lines[i].trim();
    if (ln.startsWith('# ')) meta.title = ln.slice(2).trim();
    else if (ln.startsWith('**Subtitle:**')) meta.subtitle = ln.replace('**Subtitle:**', '').trim();
    else if (ln.startsWith('**') && ln.includes(':**')) {
      const idx = ln.indexOf(':**');
      meta.items.push({ k: ln.slice(2, idx).trim(), v: ln.slice(idx + 3).trim() });
    } else if (ln.startsWith('> ')) {
      meta.note = ln.slice(2).replace(/^\*\*NOTE:\*\*\s*/i, '').trim();
    }
    i++;
  }
  if (i < lines.length && lines[i].trim() === '---') i++;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) { i++; continue; }
    if (trimmed === '---') { i++; continue; }

    // Fenced code or diagram block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (lang.startsWith('diagram:')) {
        const kind = lang.slice('diagram:'.length).trim();
        const titleLine = body.find((l) => l.trim().startsWith('title:'));
        blocks.push({
          type: 'diagram',
          kind,
          title: titleLine ? titleLine.replace(/^title:\s*/, '').trim() : kind,
        });
      } else {
        blocks.push({ type: 'code', lang: lang || 'text', lines: body });
      }
      continue;
    }

    // Headings
    if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', text: trimmed.slice(2).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', text: trimmed.slice(3).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', text: trimmed.slice(4).trim() });
      i++;
      continue;
    }

    // Callout / blockquote
    if (trimmed.startsWith('> ')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'callout', lines: qLines });
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const splitRow = (r) => {
        const inner = r.trim().replace(/^\|/, '').replace(/\|$/, '');
        const cells = [];
        let cur = '';
        let inCode = false;
        for (let k = 0; k < inner.length; k++) {
          const ch = inner[k];
          if (ch === '`') inCode = !inCode;
          if (ch === '|' && !inCode) {
            cells.push(cur.trim());
            cur = '';
          } else {
            cur += ch;
          }
        }
        cells.push(cur.trim());
        return cells;
      };
      const headers = splitRow(trimmed);
      const aligns = splitRow(lines[i + 1]).map((a) =>
        a.startsWith(':') && a.endsWith(':') ? 'center' : a.endsWith(':') ? 'right' : 'left'
      );
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, aligns, rows });
      continue;
    }

    // Unordered / Ordered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items = [];
      while (i < lines.length) {
        const lt = lines[i].trim();
        if (!lt) break;
        const mBullet = lt.match(/^[-*]\s+(.*)$/);
        const mNum = lt.match(/^(\d+)\.\s+(.*)$/);
        if (mBullet) {
          items.push({ marker: '•', text: mBullet[1], indent: /^ {2,}[-*]/.test(lines[i]) ? 1 : 0 });
          i++;
        } else if (mNum) {
          items.push({ marker: mNum[1] + '.', text: mNum[2], indent: 0 });
          i++;
        } else if (items.length > 0 && /^\s{2,}/.test(lines[i])) {
          items[items.length - 1].text += ' ' + lt;
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Skip italic fallback caption right under diagrams (rendered cleanly inside PDF vector diagram instead)
    if (trimmed.startsWith('*(Text fallback:') && trimmed.endsWith(')*')) {
      i++;
      continue;
    }

    // Paragraph
    const pLines = [trimmed];
    i++;
    while (i < lines.length) {
      const nt = lines[i].trim();
      if (
        !nt || nt === '---' || nt.startsWith('#') || nt.startsWith('```') ||
        nt.startsWith('>') || nt.startsWith('|') ||
        /^[-*]\s+/.test(nt) || /^\d+\.\s+/.test(nt)
      ) break;
      pLines.push(nt);
      i++;
    }
    blocks.push({ type: 'p', text: pLines.join(' ') });
  }

  return { meta, blocks };
}

// --- PDF Drawing Context ---
class PageCanvas {
  constructor(pageNum, chapterLabel) {
    this.pageNum = pageNum;
    this.chapterLabel = chapterLabel;
    this.ops = [];
    this.links = []; // { rect: [x1,y1,x2,y2], destId }
  }
  rgb(c, stroke = false) {
    this.ops.push(`${c[0].toFixed(3)} ${c[1].toFixed(3)} ${c[2].toFixed(3)} ${stroke ? 'RG' : 'rg'}`);
  }
  lw(w) { this.ops.push(`${w.toFixed(2)} w`); }
  dash(arr = [], phase = 0) { this.ops.push(`[${arr.join(' ')}] ${phase} d`); }
  rect(x, y, w, h, mode = 'f') {
    this.ops.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${mode}`);
  }
  line(x1, y1, x2, y2) {
    this.ops.push(`${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }
  roundRect(x, y, w, h, r = 4, fill = null, stroke = null, strokeW = 0.7) {
    const k = 0.55228475;
    const ox = r * k;
    const p = [];
    p.push(`${(x + r).toFixed(2)} ${y.toFixed(2)} m`);
    p.push(`${(x + w - r).toFixed(2)} ${y.toFixed(2)} l`);
    p.push(`${(x + w - r + ox).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + r - ox).toFixed(2)} ${(x + w).toFixed(2)} ${(y + r).toFixed(2)} c`);
    p.push(`${(x + w).toFixed(2)} ${(y + h - r).toFixed(2)} l`);
    p.push(`${(x + w).toFixed(2)} ${(y + h - r + ox).toFixed(2)} ${(x + w - r + ox).toFixed(2)} ${(y + h).toFixed(2)} ${(x + w - r).toFixed(2)} ${(y + h).toFixed(2)} c`);
    p.push(`${(x + r).toFixed(2)} ${(y + h).toFixed(2)} l`);
    p.push(`${(x + r - ox).toFixed(2)} ${(y + h).toFixed(2)} ${x.toFixed(2)} ${(y + h - r + ox).toFixed(2)} ${x.toFixed(2)} ${(y + h - r).toFixed(2)} c`);
    p.push(`${x.toFixed(2)} ${(y + r).toFixed(2)} l`);
    p.push(`${x.toFixed(2)} ${(y + r - ox).toFixed(2)} ${(x + r - ox).toFixed(2)} ${y.toFixed(2)} ${(x + r).toFixed(2)} ${y.toFixed(2)} c`);
    if (fill && stroke) {
      this.rgb(fill, false); this.rgb(stroke, true); this.lw(strokeW);
      this.ops.push(p.join(' ') + ' B');
    } else if (fill) {
      this.rgb(fill, false);
      this.ops.push(p.join(' ') + ' f');
    } else if (stroke) {
      this.rgb(stroke, true); this.lw(strokeW);
      this.ops.push(p.join(' ') + ' S');
    }
  }
  arrow(x1, y1, x2, y2, color = C.slate, width = 1.1, both = false) {
    this.rgb(color, true); this.rgb(color, false); this.lw(width);
    this.line(x1, y1, x2, y2);
    const drawHead = (ax, ay, bx, by) => {
      const ang = Math.atan2(by - ay, bx - ax);
      const len = 5.2;
      const p1x = bx - len * Math.cos(ang - 0.42);
      const p1y = by - len * Math.sin(ang - 0.42);
      const p2x = bx - len * Math.cos(ang + 0.42);
      const p2y = by - len * Math.sin(ang + 0.42);
      this.ops.push(`${bx.toFixed(2)} ${by.toFixed(2)} m ${p1x.toFixed(2)} ${p1y.toFixed(2)} l ${p2x.toFixed(2)} ${p2y.toFixed(2)} l f`);
    };
    drawHead(x1, y1, x2, y2);
    if (both) drawHead(x2, y2, x1, y1);
  }
  text(x, y, str, font = 'F1', size = 9.5, color = C.navy, align = 'left') {
    const s = sanitizeText(str);
    if (!s) return;
    let tx = x;
    if (align === 'center') tx = x - measureText(s, font, size) / 2;
    else if (align === 'right') tx = x - measureText(s, font, size);
    this.rgb(color, false);
    this.ops.push(`BT /${font} ${size.toFixed(2)} Tf ${tx.toFixed(2)} ${y.toFixed(2)} Td (${pdfEscapeBytes(s)}) Tj ET`);
  }
  drawWrappedLine(x, y, lineObj, color = C.navy, onDark = false) {
    let cx = x;
    for (const tok of lineObj.tokens) {
      if (tok.isCode) {
        if (onDark) {
          this.text(cx + (tok.codePadL ?? 0), y, tok.text, 'F5', tok.size, C.white);
        } else {
          this.roundRect(cx, y - 2.0, tok.w, tok.size + 3.4, 1.5, C.codeInlineBg, null);
          this.text(cx + (tok.codePadL ?? 0), y, tok.text, tok.font, tok.size, C.navyMid);
        }
      } else if (!tok.isSpace) {
        this.text(cx, y, tok.text, tok.font, tok.size, color);
      }
      cx += tok.w;
    }
  }
}

// --- Native Vector Diagram Renderers ---
function drawDiagram(page, kind, title, x, topY, width) {
  const boxH =
    kind === 'architecture' ? 236 :
    kind === 'dataflow' ? 168 :
    kind === 'roll_holdout' ? 178 : 168;
  const botY = topY - boxH;

  // Outer card frame
  page.roundRect(x, botY, width, boxH, 6, C.white, C.border, 0.9);
  // Header strip
  page.roundRect(x, topY - 22, width, 22, 4, C.navy, null);
  page.rect(x, topY - 22, width, 6, 'f');
  page.text(x + 12, topY - 14.5, 'DIAGRAM  |  ' + title.toUpperCase(), 'F2', 7.8, C.white);

  if (kind === 'architecture') {
    const colW = 148;
    const gap = 22;
    const y0 = botY + 18;
    const hCol = 180;
    const c1 = x + 16;
    const c2 = c1 + colW + gap;
    const c3 = c2 + colW + gap;

    // Column 1: Browser
    page.roundRect(c1, y0, colW, hCol, 5, C.indigoSoft, C.indigo, 0.9);
    page.text(c1 + colW / 2, y0 + hCol - 15, 'BROWSER (CLIENT)', 'F2', 8.0, C.indigo, 'center');
    const bItems = [
      { t: 'React 19 UI + 3 Desks', s: 'Futures | CFD | Equities' },
      { t: 'WorkspaceContext', s: 'State, Kill Switch, Snapshots' },
      { t: 'Web Worker', s: 'quantWorker.ts (BT/MC/Opt)' },
      { t: 'IndexedDB v2', s: 'bars, artifacts, snapshots' },
      { t: 'localStorage (13 keys)', s: 'meta, holdout locks, journal' },
    ];
    bItems.forEach((it, idx) => {
      const by = y0 + hCol - 48 - idx * 29;
      page.roundRect(c1 + 8, by, colW - 16, 24, 3, C.white, C.border, 0.6);
      page.text(c1 + 13, by + 13, it.t, 'F2', 6.9, C.navy);
      page.text(c1 + 13, by + 4.5, it.s, 'F1', 6.0, C.muted);
    });

    // Column 2: Express Server
    page.roundRect(c2, y0, colW, hCol, 5, C.amberSoft, C.amber, 0.9);
    page.text(c2 + colW / 2, y0 + hCol - 15, 'EXPRESS SERVER (server.ts)', 'F2', 7.6, C.amber, 'center');
    const sItems = [
      { t: 'PORT 3000 | HOST 127.0.0.1', s: 'Vite dev middleware / dist/' },
      { t: '/api/databento/*', s: 'Spending cap + key redaction' },
      { t: '/api/alpaca/* + /live/*', s: 'SIP/IEX bars, read-only fills' },
      { t: '/api/dukascopy & /mt5/*', s: 'Bid/ask pulls & Python bridge' },
      { t: '/api/strategies/translate', s: 'Gemini JSON schema (store:false)' },
    ];
    sItems.forEach((it, idx) => {
      const by = y0 + hCol - 48 - idx * 29;
      page.roundRect(c2 + 8, by, colW - 16, 24, 3, C.white, C.border, 0.6);
      page.text(c2 + 13, by + 13, it.t, 'F2', 6.6, C.navy);
      page.text(c2 + 13, by + 4.5, it.s, 'F1', 6.0, C.muted);
    });

    // Column 3: External / Disk
    page.roundRect(c3, y0, colW, hCol, 5, C.emeraldSoft, C.emerald, 0.9);
    page.text(c3 + colW / 2, y0 + hCol - 15, 'EXTERNAL APIS & DISK', 'F2', 7.6, C.emerald, 'center');
    const eItems = [
      { t: 'Databento / Alpaca', s: 'Historical REST + Live WS' },
      { t: 'Dukascopy / Yahoo v8', s: 'Free CFD bid/ask & delayed' },
      { t: 'Gemini API (@google/genai)', s: 'Plain English -> Spec fields' },
      { t: 'Python Bridges (scripts/)', s: 'mt5_pull.py | databento_live' },
      { t: 'Server Disk Caches', s: '.databento / .alpaca / .duka' },
    ];
    eItems.forEach((it, idx) => {
      const by = y0 + hCol - 48 - idx * 29;
      page.roundRect(c3 + 8, by, colW - 16, 24, 3, C.white, C.border, 0.6);
      page.text(c3 + 13, by + 13, it.t, 'F2', 6.6, C.navy);
      page.text(c3 + 13, by + 4.5, it.s, 'F1', 6.0, C.muted);
    });

    // Arrows between columns
    page.arrow(c1 + colW + 2, y0 + 115, c2 - 2, y0 + 115, C.slate, 1.2, true);
    page.text(c1 + colW + gap / 2, y0 + 123, 'REST', 'F2', 5.8, C.slate, 'center');
    page.arrow(c1 + colW + 2, y0 + 68, c2 - 2, y0 + 68, C.cyan, 1.2, false);
    page.text(c1 + colW + gap / 2, y0 + 76, 'SSE', 'F2', 5.8, C.cyan, 'center');

    page.arrow(c2 + colW + 2, y0 + 115, c3 - 2, y0 + 115, C.slate, 1.2, true);
    page.text(c2 + colW + gap / 2, y0 + 123, 'HTTPS', 'F2', 5.6, C.slate, 'center');
    page.arrow(c2 + colW + 2, y0 + 68, c3 - 2, y0 + 68, C.emerald, 1.2, true);
    page.text(c2 + colW + gap / 2, y0 + 76, 'I/O', 'F2', 5.8, C.emerald, 'center');

    // Bottom security banner
    page.text(x + width / 2, botY + 7, 'API keys never leave Express. Read-only live/fill feeds (orderPlacementEnabled: false).', 'F3', 6.8, C.muted, 'center');
  }

  else if (kind === 'dataflow') {
    const steps = [
      { n: '1', t: 'Download', s: 'server.ts REST\n+ key auth', c: C.cyan, bg: C.cyanSoft },
      { n: '2', t: 'Disk Cache', s: '.databento /\n.alpaca-cache', c: C.emerald, bg: C.emeraldSoft },
      { n: '3', t: 'IndexedDB', s: 'dataset_bars\n+ fingerprint', c: C.indigo, bg: C.indigoSoft },
      { n: '4', t: 'Gate & Split', s: 'dataGate.ts\n+ Holdout lock', c: C.amber, bg: C.amberSoft },
      { n: '5', t: 'Worker Loop', s: 'quantWorker.ts\nbacktestEngine', c: C.navyMid, bg: C.zebra },
      { n: '6', t: 'Fill & Fees', s: 'next_bar_open\nint-cent ledger', c: C.rose, bg: C.roseSoft },
      { n: '7', t: 'Daily Stats', s: 'CME 17:00 ET\nPSR / DSR', c: C.violet, bg: C.violetSoft },
      { n: '8', t: 'Persist & UI', s: 'run_artifacts\nAnalyticsView', c: C.emerald, bg: C.emeraldSoft },
    ];
    const bw = 112;
    const bh = 50;
    const gapX = 14;
    const startX = x + 16;
    const row1Y = topY - 84;
    const row2Y = topY - 150;

    steps.forEach((st, idx) => {
      const r = idx < 4 ? 0 : 1;
      const col = idx < 4 ? idx : 7 - idx; // snake layout 1->2->3->4 down to 5->6->7->8
      const sx = startX + col * (bw + gapX);
      const sy = r === 0 ? row1Y : row2Y;
      page.roundRect(sx, sy, bw, bh, 4, st.bg, st.c, 0.9);
      page.roundRect(sx + 5, sy + bh - 17, 15, 13, 2, st.c, null);
      page.text(sx + 12.5, sy + bh - 13, st.n, 'F2', 7.0, C.white, 'center');
      page.text(sx + 25, sy + bh - 13.5, st.t, 'F2', 8.0, C.navy);
      const ls = st.s.split('\n');
      page.text(sx + 8, sy + 18.5, ls[0], 'F1', 6.8, C.slate);
      page.text(sx + 8, sy + 9.0, ls[1], 'F1', 6.8, C.slate);
    });

    // Horizontal arrows Row 1 (L->R)
    for (let c = 0; c < 3; c++) {
      const ax = startX + c * (bw + gapX) + bw + 1;
      page.arrow(ax, row1Y + bh / 2, ax + gapX - 2, row1Y + bh / 2, C.slate, 1.0);
    }
    // Down arrow 4 -> 5
    const x4 = startX + 3 * (bw + gapX) + bw / 2;
    page.arrow(x4, row1Y - 1, x4, row2Y + bh + 1, C.amber, 1.2);
    // Horizontal arrows Row 2 (R->L)
    for (let c = 3; c > 0; c--) {
      const ax = startX + c * (bw + gapX) - 1;
      page.arrow(ax, row2Y + bh / 2, ax - gapX + 2, row2Y + bh / 2, C.slate, 1.0);
    }
  }

  else if (kind === 'roll_holdout') {
    const mid = x + width / 2;
    // Left half: Futures Roll
    page.roundRect(x + 12, botY + 14, width / 2 - 18, 128, 4, C.zebra, C.border, 0.7);
    page.text(x + 22, topY - 40, 'A. SAME-TIMESTAMP FUTURES ROLL', 'F2', 7.3, C.navy);

    // Axis lines
    const axL = x + 28, axR = mid - 20;
    const txRoll = (axL + axR) / 2;
    page.rgb(C.border, true); page.lw(0.8);
    page.line(axL, botY + 38, axR, botY + 38);
    // Dashed roll timestamp line
    page.dash([3, 2], 0);
    page.rgb(C.amber, true); page.lw(1.0);
    page.line(txRoll, botY + 38, txRoll, topY - 52);
    page.dash([], 0);
    page.text(txRoll, botY + 26, 't_roll (EXACT SAME TS)', 'F2', 6.1, C.amber, 'center');

    // Old contract (ESZ4) solid slate
    page.rgb(C.slate, true); page.lw(1.6);
    page.line(axL, botY + 56, txRoll, botY + 66);
    page.roundRect(txRoll - 4, botY + 62, 8, 8, 4, C.slate, null);
    page.text(axL + 4, botY + 46, 'Old: ESZ4 (oldPrice)', 'F2', 6.2, C.slate);

    // Back-adjusted prior history (dashed indigo)
    page.dash([2.5, 2], 0);
    page.rgb(C.indigo, true); page.lw(1.3);
    page.line(axL, botY + 88, txRoll, botY + 98);
    page.dash([], 0);
    page.text(axL + 4, botY + 104, 'Adjusted (+priceDiff)', 'F3', 6.1, C.indigo);

    // New contract (ESH5) solid emerald
    page.rgb(C.emerald, true); page.lw(1.6);
    page.line(txRoll, botY + 98, axR, botY + 112);
    page.roundRect(txRoll - 4, botY + 94, 8, 8, 4, C.emerald, null);
    page.text(txRoll + 7, botY + 116, 'New: ESH5', 'F2', 6.2, C.emerald);
    page.text(txRoll + 7, botY + 107, '(newPrice)', 'F1', 6.0, C.emerald);

    // Gap arrow
    page.arrow(txRoll + 2, botY + 68, txRoll + 2, botY + 93, C.amber, 0.9, true);
    page.text(txRoll + 9, botY + 78, 'diff = new - old', 'F2', 5.8, C.amber);

    // Right half: Sealed Holdout
    const rx = mid + 6;
    const rw = width / 2 - 18;
    page.roundRect(rx, botY + 14, rw, 128, 4, C.zebra, C.border, 0.7);
    page.text(rx + 10, topY - 40, 'B. SEALED HOLDOUT CUTOFF', 'F2', 7.3, C.navy);

    // Timeline bar
    const barY = botY + 76;
    const barH = 26;
    const barX = rx + 14;
    const barW = rw - 28;
    const isW = barW * 0.72;
    const hoW = barW - isW;

    page.roundRect(barX, barY, isW, barH, 3, C.emeraldSoft, C.emerald, 0.9);
    page.text(barX + isW / 2, barY + 10.5, 'IS / Research Bars (Allowed)', 'F2', 6.8, C.emerald, 'center');

    page.roundRect(barX + isW, barY, hoW, barH, 3, C.roseSoft, C.rose, 0.9);
    page.text(barX + isW + hoW / 2, barY + 13.5, 'SEALED', 'F2', 6.2, C.rose, 'center');
    page.text(barX + isW + hoW / 2, barY + 5.5, 'holdout%', 'F1', 5.8, C.rose, 'center');

    // Cutoff line
    page.rgb(C.rose, true); page.lw(1.8);
    page.line(barX + isW, barY - 12, barX + isW, barY + barH + 10);
    page.text(barX + isW, barY + barH + 14, 'Cutoff', 'F2', 6.2, C.rose, 'center');

    page.text(rx + 14, botY + 46, 'Sliced off BEFORE indicators, adjustment,', 'F1', 6.6, C.slate);
    page.text(rx + 14, botY + 35, 'warmup, and trade simulation begin.', 'F1', 6.6, C.slate);
    page.text(rx + 14, botY + 22, 'Missing either roll leg -> Hard STOP.', 'F2', 6.5, C.amber);
  }

  else if (kind === 'equity_dual_basis') {
    const padX = x + 22;
    const splitX = x + width / 2;
    // Left box: Raw
    page.roundRect(padX, botY + 28, 178, 100, 4, C.amberSoft, C.amber, 0.9);
    page.text(padX + 89, botY + 112, 'RAW TRADED PRICE BASIS', 'F2', 7.4, C.amber, 'center');
    page.rgb(C.amber, true); page.lw(1.6);
    page.line(padX + 18, botY + 86, padX + 85, botY + 86);
    page.line(padX + 85, botY + 86, padX + 85, botY + 54);
    page.line(padX + 85, botY + 54, padX + 160, botY + 54);
    page.text(padX + 20, botY + 92, 'Pre-split $400', 'F1', 6.4, C.navy);
    page.text(padX + 90, botY + 43, 'Post 4:1 $100', 'F1', 6.4, C.navy);
    page.text(padX + 89, botY + 33, 'Fills | Stops | Sizing | $5 Filter', 'F2', 6.1, C.slate, 'center');

    // Center conversion arrow
    page.arrow(padX + 182, botY + 86, padX + width - 44 - 182, botY + 86, C.navy, 1.3, true);
    page.roundRect(splitX - 58, botY + 62, 116, 19, 3, C.navy, null);
    page.text(splitX, botY + 68.5, 'toRawPx = adjPx / factor', 'F5', 6.2, C.white, 'center');
    page.text(splitX, botY + 94, '4:1 split + div factor', 'F3', 6.4, C.muted, 'center');

    // Right box: Backward-adjusted
    const rx = x + width - 22 - 178;
    page.roundRect(rx, botY + 28, 178, 100, 4, C.indigoSoft, C.indigo, 0.9);
    page.text(rx + 89, botY + 112, 'BACKWARD-ADJUSTED BASIS', 'F2', 7.4, C.indigo, 'center');
    page.rgb(C.indigo, true); page.lw(1.6);
    page.line(rx + 18, botY + 64, rx + 85, botY + 64);
    page.line(rx + 85, botY + 64, rx + 160, botY + 68);
    page.text(rx + 20, botY + 71, 'Scaled $100', 'F1', 6.4, C.navy);
    page.text(rx + 98, botY + 74, 'Post $100', 'F1', 6.4, C.navy);
    page.text(rx + 89, botY + 33, 'SMA | RSI | custom_code Indicators', 'F2', 6.1, C.slate, 'center');

    page.text(x + width / 2, botY + 12, 'Zero fake -75% crash on splits; cash-in-lieu & short dividends reconciled to < $0.01.', 'F3', 6.8, C.muted, 'center');
  }

  return boxH;
}

// --- Callout Style Resolver ---
function calloutStyle(firstLine) {
  const u = firstLine.toUpperCase();
  if (u.includes('WARNING')) return { label: 'WARNING', accent: C.amber, bg: C.amberSoft };
  if (u.includes('RECONSTRUCTED')) return { label: 'RECONSTRUCTED HISTORY', accent: C.violet, bg: C.violetSoft };
  if (u.includes('UNTESTED')) return { label: 'UNTESTED / NOT COVERED', accent: C.rose, bg: C.roseSoft };
  if (u.includes('GLOSSARY')) return { label: 'PLAIN-ENGLISH DEFINITION', accent: C.emerald, bg: C.emeraldSoft };
  return { label: 'NOTE', accent: C.indigo, bg: C.indigoSoft };
}

// --- Cover Page ---
function buildCoverPage(meta) {
  const p = new PageCanvas(0, '');
  // Full top hero navy band
  p.rgb(C.navy, false);
  p.rect(0, PAGE_H - 320, PAGE_W, 320, 'f');

  // Subtle geometric grid accent in upper right
  p.rgb([0.14, 0.20, 0.30], true);
  p.lw(0.5);
  for (let gx = 370; gx <= PAGE_W; gx += 24) p.line(gx, PAGE_H - 320, gx, PAGE_H);
  for (let gy = PAGE_H - 320; gy <= PAGE_H; gy += 24) p.line(370, gy, PAGE_W, gy);
  // Stylized rising equity curve motif (vector line)
  const curvePts = [
    [382, PAGE_H - 255], [408, PAGE_H - 242], [430, PAGE_H - 258],
    [458, PAGE_H - 210], [486, PAGE_H - 218], [516, PAGE_H - 165],
    [546, PAGE_H - 178], [576, PAGE_H - 118], [600, PAGE_H - 102],
  ];
  p.rgb(C.amber, true);
  p.lw(2.2);
  for (let k = 1; k < curvePts.length; k++) {
    p.line(curvePts[k - 1][0], curvePts[k - 1][1], curvePts[k][0], curvePts[k][1]);
  }
  p.rgb(C.cyan, true);
  p.lw(1.1);
  p.dash([4, 3], 0);
  p.line(382, PAGE_H - 235, 600, PAGE_H - 150);
  p.dash([], 0);

  // Amber bar under navy hero
  p.rgb(C.amber, false);
  p.rect(0, PAGE_H - 326, PAGE_W, 6, 'f');

  // Kicker badge
  p.roundRect(MARGIN_L, PAGE_H - 112, 168, 20, 3, C.amber, null);
  p.text(MARGIN_L + 84, PAGE_H - 105, 'TECHNICAL HANDBOOK', 'F2', 8.0, C.navy, 'center');

  // Title
  p.text(MARGIN_L, PAGE_H - 160, 'IRIDIUM663', 'F2', 36, C.white);
  p.text(MARGIN_L, PAGE_H - 200, 'QUANT LAB', 'F2', 36, C.amber);
  p.text(MARGIN_L, PAGE_H - 234, 'Developer Guide', 'F1', 22, [0.85, 0.89, 0.94]);

  // Subtitle wrapped
  const subLines = wrapRuns(parseInline(meta.subtitle), 340, 10.5);
  let sy = PAGE_H - 264;
  for (const ln of subLines) {
    p.text(MARGIN_L, sy, ln.tokens.map((t) => t.text).join(''), 'F1', 10.5, [0.70, 0.76, 0.84]);
    sy -= 15;
  }

  // Metadata card on white lower half
  const cardTop = 398;
  const cardH = 178;
  p.roundRect(MARGIN_L, cardTop - cardH, CONTENT_W, cardH, 6, C.zebra, C.border, 0.9);
  p.text(MARGIN_L + 20, cardTop - 24, 'CODEBASE SNAPSHOT & DOCUMENT METADATA', 'F2', 8.5, C.slate);
  p.rgb(C.border, true); p.lw(0.7);
  p.line(MARGIN_L + 20, cardTop - 32, MARGIN_L + CONTENT_W - 20, cardTop - 32);

  let my = cardTop - 54;
  for (const item of meta.items) {
    p.text(MARGIN_L + 20, my, item.k, 'F2', 8.8, C.navy);
    const vLines = wrapRuns(parseInline(item.v), 320, 8.8);
    for (const vl of vLines) {
      p.drawWrappedLine(MARGIN_L + 178, my, vl, C.slate);
      my -= 13.5;
    }
    my -= 6;
  }

  // Three pillars summary boxes
  const pTop = 186;
  const pW = (CONTENT_W - 24) / 3;
  const pillars = [
    { t: '12 Chapters', s: 'Screens, stack, architecture, history, engines, metrics, APIs, tests, Git & recipes', c: C.amber },
    { t: '100% Grounded', s: 'Every citation verified directly against src/, server/, scripts/ & package.json', c: C.cyan },
    { t: 'Honest Flags', s: 'Reconstructed history, untested live APIs & caveats clearly marked throughout', c: C.emerald },
  ];
  pillars.forEach((pl, idx) => {
    const px = MARGIN_L + idx * (pW + 12);
    p.roundRect(px, pTop - 78, pW, 78, 5, C.white, C.border, 0.8);
    p.rgb(pl.c, false);
    p.rect(px, pTop - 4, pW, 4, 'f');
    p.text(px + 12, pTop - 24, pl.t, 'F2', 10.5, C.navy);
    const ls = wrapRuns(parseInline(pl.s), pW - 24, 7.8);
    let ly = pTop - 40;
    for (const ln of ls) {
      p.drawWrappedLine(px + 12, ly, ln, C.muted);
      ly -= 11;
    }
  });

  // Footer
  p.rgb(C.borderSoft, true); p.lw(0.7);
  p.line(MARGIN_L, 58, PAGE_W - MARGIN_R, 58);
  p.text(MARGIN_L, 42, 'Standalone documentation generated outside the application repository. No app code was modified.', 'F1', 7.8, C.muted);
  p.text(PAGE_W - MARGIN_R, 42, 'IRIDIUM663 QUANT LAB', 'F2', 7.8, C.navy, 'right');

  return p;
}

// --- Render Body Blocks (Pass 1 measures exact pages; Pass 2 renders TOC links with exact page numbers) ---
function layoutDocument(blocks, tocPageCount, prevAnchors = null) {
  const pages = [];
  const anchors = {}; // destId -> { pageIdx (0-based inside body), y, level, title }
  const outline = [];

  let curChapter = '';
  let page = null;
  let y = TOP_Y;

  const newPage = () => {
    const bodyPageNum = 1 + tocPageCount + pages.length + 1; // Cover=1, TOC=tocPageCount
    page = new PageCanvas(bodyPageNum, curChapter);
    pages.push(page);
    y = TOP_Y;
  };

  const ensureSpace = (neededH) => {
    if (!page || y - neededH < BOT_Y) newPage();
  };

  let destCounter = 0;

  for (const blk of blocks) {
    if (blk.type === 'h1') {
      curChapter = blk.text;
      newPage();
      const destId = `d${++destCounter}`;
      anchors[destId] = { pageIdx: pages.length - 1, y: PAGE_H, level: 1, title: blk.text };
      outline.push({ destId, level: 1, title: blk.text });

      // Parse "Chapter N — Title"
      const m = blk.text.match(/^(Chapter\s+\d+)\s*[—–-]\s*(.*)$/i);
      const kicker = m ? m[1].toUpperCase() : 'SECTION';
      const titleText = m ? m[2] : blk.text;

      // Chapter banner
      page.roundRect(MARGIN_L, y - 16, 76, 15, 2, C.amberSoft, C.amber, 0.7);
      page.text(MARGIN_L + 38, y - 11.2, kicker, 'F2', 7.2, C.amber, 'center');
      y -= 36;

      const tLines = wrapRuns(parseInline(titleText), CONTENT_W, 17.5, true);
      for (const tl of tLines) {
        page.text(MARGIN_L, y, tl.tokens.map((t) => t.text).join(''), 'F2', 17.5, C.navy);
        y -= 22;
      }
      page.rgb(C.amber, false);
      page.rect(MARGIN_L, y + 6, 46, 2.5, 'f');
      page.rgb(C.border, true);
      page.lw(0.6);
      page.line(MARGIN_L + 50, y + 7.2, PAGE_W - MARGIN_R, y + 7.2);
      y -= 10;
      continue;
    }

    if (blk.type === 'h2') {
      ensureSpace(44);
      y -= 10;
      const destId = `d${++destCounter}`;
      anchors[destId] = { pageIdx: pages.length - 1, y: y + 14, level: 2, title: blk.text };
      outline.push({ destId, level: 2, title: blk.text });
      const lines = wrapRuns(parseInline(blk.text), CONTENT_W, 12.0, true);
      for (const ln of lines) {
        page.drawWrappedLine(MARGIN_L, y, ln, C.navyMid);
        y -= 15.5;
      }
      page.rgb(C.borderSoft, true); page.lw(0.7);
      page.line(MARGIN_L, y + 6, PAGE_W - MARGIN_R, y + 6);
      y -= 6;
      continue;
    }

    if (blk.type === 'h3') {
      ensureSpace(32);
      y -= 6;
      const lines = wrapRuns(parseInline(blk.text), CONTENT_W, 10.0, true);
      for (const ln of lines) {
        page.drawWrappedLine(MARGIN_L, y, ln, C.amber);
        y -= 13.5;
      }
      y -= 2;
      continue;
    }

    if (blk.type === 'p') {
      const lines = wrapRuns(parseInline(blk.text), CONTENT_W, 8.9);
      const lineH = 12.8;
      ensureSpace(Math.min(lines.length, 2) * lineH + 6);
      for (const ln of lines) {
        if (y - lineH < BOT_Y) newPage();
        page.drawWrappedLine(MARGIN_L, y, ln, C.navy);
        y -= lineH;
      }
      y -= 5;
      continue;
    }

    if (blk.type === 'list') {
      const lineH = 12.4;
      for (const item of blk.items) {
        const ind = 14 + item.indent * 12;
        const lines = wrapRuns(parseInline(item.text), CONTENT_W - ind, 8.7);
        ensureSpace(lineH * Math.min(lines.length, 2));
        page.text(MARGIN_L + item.indent * 12 + 2, y, item.marker, 'F2', 8.7, C.amber);
        for (const ln of lines) {
          if (y - lineH < BOT_Y) newPage();
          page.drawWrappedLine(MARGIN_L + ind, y, ln, C.navy);
          y -= lineH;
        }
        y -= 2.2;
      }
      y -= 4;
      continue;
    }

    if (blk.type === 'callout') {
      const st = calloutStyle(blk.lines[0] || '');
      const cleaned = blk.lines.map((l, idx) =>
        idx === 0 ? l.replace(/^\*\*(NOTE|WARNING|RECONSTRUCTED|UNTESTED|GLOSSARY)[^*]*\*\*\s*:?\s*/i, '') : l
      );
      const fullText = cleaned.join(' ').trim();
      const bodyLines = wrapRuns(parseInline(fullText), CONTENT_W - 26, 8.35);
      const boxH = 21 + bodyLines.length * 11.7;
      ensureSpace(Math.min(boxH, 160));
      page.roundRect(MARGIN_L, y - boxH + 4, CONTENT_W, boxH, 3, st.bg, null);
      page.rgb(st.accent, false);
      page.rect(MARGIN_L, y - boxH + 4, 3.5, boxH, 'f');
      page.text(MARGIN_L + 12, y - 9, st.label, 'F2', 7.2, st.accent);
      let cy = y - 21.5;
      for (const ln of bodyLines) {
        page.drawWrappedLine(MARGIN_L + 12, cy, ln, C.navy);
        cy -= 11.7;
      }
      y -= boxH + 5;
      continue;
    }

    if (blk.type === 'code') {
      const fontSize = 7.4;
      const lineH = 10.2;
      const wrapped = [];
      for (const cl of blk.lines) {
        for (const wl of wrapMonoLines(cl, CONTENT_W - 22, fontSize)) wrapped.push(wl);
      }
      const boxH = 20 + wrapped.length * lineH;
      ensureSpace(Math.min(boxH, 180));
      page.roundRect(MARGIN_L, y - boxH + 4, CONTENT_W, boxH, 4, C.codeBg, C.border, 0.7);
      page.roundRect(MARGIN_L + CONTENT_W - 44, y - 10, 38, 11, 2, C.navyMid, null);
      page.text(MARGIN_L + CONTENT_W - 25, y - 7.3, blk.lang.toUpperCase(), 'F2', 6.0, C.white, 'center');
      let cy = y - 13;
      for (const wl of wrapped) {
        page.text(MARGIN_L + 11, cy, wl, 'F4', fontSize, C.navyMid);
        cy -= lineH;
      }
      y -= boxH + 7;
      continue;
    }

    if (blk.type === 'diagram') {
      const needed = blk.kind === 'architecture' ? 244 : blk.kind === 'dataflow' ? 176 : 186;
      ensureSpace(needed);
      y -= 4;
      const h = drawDiagram(page, blk.kind, blk.title, MARGIN_L, y, CONTENT_W);
      y -= h + 10;
      continue;
    }

    if (blk.type === 'table') {
      const cols = blk.headers.length;
      const colPad = 6;
      // Weight column widths by natural max text length (clamped reasonably)
      const rawLens = blk.headers.map((h, ci) => {
        let m = h.replace(/[`*]/g, '').length;
        for (const r of blk.rows) {
          const cell = (r[ci] ?? '').replace(/[`*]/g, '');
          m = Math.max(m, Math.min(cell.length, 46));
        }
        return Math.max(7, Math.sqrt(m) * 4.5 + (m > 28 ? 5 : 0));
      });
      // Special tight width for pure numeric/short columns like Count / Key / Code
      blk.headers.forEach((h, ci) => {
        if (/^(count|key|step|phase)$/i.test(h.trim())) rawLens[ci] = Math.min(rawLens[ci], 10);
      });
      const sumL = rawLens.reduce((a, b) => a + b, 0);
      const colWs = rawLens.map((l) => (l / sumL) * CONTENT_W);

      const fontSize = cols >= 5 ? 7.35 : 7.85;
      const lineH = cols >= 5 ? 9.9 : 10.6;

      const measureRow = (cells, isHdr = false) => {
        const wrappedCells = cells.map((c, ci) =>
          wrapRuns(parseInline(c ?? ''), colWs[ci] - colPad * 2, fontSize, isHdr)
        );
        const maxLines = Math.max(1, ...wrappedCells.map((wc) => wc.length));
        return { wrappedCells, h: maxLines * lineH + 7 };
      };

      const drawHeader = () => {
        const hdr = measureRow(blk.headers, true);
        page.rgb(C.navyMid, false);
        page.rect(MARGIN_L, y - hdr.h, CONTENT_W, hdr.h, 'f');
        let cx = MARGIN_L;
        hdr.wrappedCells.forEach((wc, ci) => {
          let ty = y - lineH - 1.5;
          for (const ln of wc) {
            const al = blk.aligns[ci] || 'left';
            const tx =
              al === 'center' ? cx + (colWs[ci] - ln.width) / 2 :
              al === 'right' ? cx + colWs[ci] - colPad - ln.width :
              cx + colPad;
            page.drawWrappedLine(tx, ty, ln, C.white, true);
            ty -= lineH;
          }
          cx += colWs[ci];
        });
        y -= hdr.h;
      };

      ensureSpace(44);
      y -= 3;
      drawHeader();

      blk.rows.forEach((r, ri) => {
        const rm = measureRow(r, false);
        if (y - rm.h < BOT_Y) {
          newPage();
          drawHeader();
        }
        const bg = ri % 2 === 1 ? C.zebra : C.white;
        page.rgb(bg, false);
        page.rect(MARGIN_L, y - rm.h, CONTENT_W, rm.h, 'f');
        page.rgb(C.borderSoft, true); page.lw(0.5);
        page.line(MARGIN_L, y - rm.h, MARGIN_L + CONTENT_W, y - rm.h);
        let cx = MARGIN_L;
        rm.wrappedCells.forEach((wc, ci) => {
          let ty = y - lineH - 1.5;
          for (const ln of wc) {
            const al = blk.aligns[ci] || 'left';
            const tx =
              al === 'center' ? cx + (colWs[ci] - ln.width) / 2 :
              al === 'right' ? cx + colWs[ci] - colPad - ln.width :
              cx + colPad;
            page.drawWrappedLine(tx, ty, ln, C.navy);
            ty -= lineH;
          }
          cx += colWs[ci];
        });
        y -= rm.h;
      });
      // Outer bottom border
      page.rgb(C.border, true); page.lw(0.8);
      page.line(MARGIN_L, y, MARGIN_L + CONTENT_W, y);
      y -= 9;
      continue;
    }
  }

  return { pages, anchors, outline };
}

// --- Build Clickable Table of Contents Pages ---
function buildTocPages(outline, anchors, tocStartPageNum, maxPagesHint = 2) {
  const tocPages = [];
  let page = new PageCanvas(tocStartPageNum, 'Table of Contents');
  tocPages.push(page);
  let y = TOP_Y;

  const drawTocHeading = () => {
    page.roundRect(MARGIN_L, y - 14, 60, 14, 2, C.amberSoft, C.amber, 0.7);
    page.text(MARGIN_L + 30, y - 9.8, 'CONTENTS', 'F2', 7.0, C.amber, 'center');
    y -= 31;
    page.text(MARGIN_L, y, 'Table of Contents', 'F2', 17.5, C.navy);
    y -= 8;
    page.rgb(C.amber, false); page.rect(MARGIN_L, y, 48, 2.2, 'f');
    page.rgb(C.border, true); page.lw(0.6); page.line(MARGIN_L + 52, y + 1.1, PAGE_W - MARGIN_R, y + 1.1);
    y -= 13;
    page.text(MARGIN_L, y, 'Click any chapter or section below to jump directly to that page.', 'F3', 7.8, C.muted);
    y -= 14;
  };

  drawTocHeading();

  for (const item of outline) {
    const isH1 = item.level === 1;
    const rowH = isH1 ? 12.2 : 8.95;
    if (y - rowH < BOT_Y + 2) {
      page = new PageCanvas(tocStartPageNum + tocPages.length, 'Table of Contents');
      tocPages.push(page);
      y = TOP_Y;
      page.text(MARGIN_L, y, 'Table of Contents (continued)', 'F2', 11.5, C.slate);
      y -= 18;
    }

    const target = anchors[item.destId];
    const targetPageNum = target ? 1 + maxPagesHint + target.pageIdx + 1 : 0;
    const indent = isH1 ? 0 : 14;
    const font = isH1 ? 'F2' : 'F1';
    const size = isH1 ? 8.3 : 7.25;
    const color = isH1 ? C.navy : C.slate;

    const cleanTitle = sanitizeText(item.title.replace(/[`*]/g, ''));
    const maxTitleW = CONTENT_W - indent - 42;
    let displayTitle = cleanTitle;
    while (measureText(displayTitle, font, size) > maxTitleW && displayTitle.length > 8) {
      displayTitle = displayTitle.slice(0, -2) + '...';
    }

    if (isH1) y -= 2.5;
    page.text(MARGIN_L + indent, y, displayTitle, font, size, color);

    const numStr = String(targetPageNum);
    const numW = measureText(numStr, isH1 ? 'F2' : 'F1', size);
    page.text(PAGE_W - MARGIN_R, y, numStr, isH1 ? 'F2' : 'F1', size, isH1 ? C.amber : C.muted, 'right');

    // Dotted leader
    const titleEnd = MARGIN_L + indent + measureText(displayTitle, font, size) + 6;
    const numStart = PAGE_W - MARGIN_R - numW - 6;
    if (numStart > titleEnd + 8) {
      const dotW = measureText('.', 'F1', 7.5) + 1.8;
      let dx = titleEnd;
      let dots = '';
      while (dx < numStart) { dots += '.'; dx += dotW; }
      page.rgb(C.border, true);
      page.dash([0.7, 2.8], 0);
      page.lw(0.6);
      page.line(titleEnd, y + 1.5, numStart, y + 1.5);
      page.dash([], 0);
    }

    // Clickable link rectangle!
    page.links.push({
      rect: [MARGIN_L + indent - 2, y - 3, PAGE_W - MARGIN_R + 2, y + size + 2],
      destId: item.destId,
    });

    y -= rowH;
  }

  return tocPages;
}

// --- Add Running Header & Footer ---
function decorateChrome(page, totalPages) {
  // Header hairline
  page.rgb(C.borderSoft, true); page.lw(0.6);
  page.line(MARGIN_L, PAGE_H - 34, PAGE_W - MARGIN_R, PAGE_H - 34);
  page.text(MARGIN_L, PAGE_H - 28, 'IRIDIUM663 QUANT LAB', 'F2', 7.2, C.amber);
  page.text(MARGIN_L + 98, PAGE_H - 28, '|  Developer Guide', 'F1', 7.2, C.muted);
  if (page.chapterLabel) {
    const lbl = sanitizeText(page.chapterLabel);
    const shortLbl = lbl.length > 52 ? lbl.slice(0, 50) + '...' : lbl;
    page.text(PAGE_W - MARGIN_R, PAGE_H - 28, shortLbl, 'F1', 7.2, C.muted, 'right');
  }

  // Footer hairline
  page.rgb(C.borderSoft, true); page.lw(0.6);
  page.line(MARGIN_L, 36, PAGE_W - MARGIN_R, 36);
  page.text(MARGIN_L, 24, 'Owner & Student Developer Manual  |  Read-Only Codebase Audit (No App Code Modified)', 'F1', 7.0, C.muted);
  page.text(PAGE_W - MARGIN_R, 24, `Page ${page.pageNum} of ${totalPages}`, 'F2', 7.5, C.navy, 'right');
}

// --- Assemble Raw PDF 1.4 Binary ---
function writePdf(allPages, bodyPageOffset, anchors, outline, outPath) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length; // 1-based PDF object number
  };

  // Reserve slots 1=Catalog, 2=Pages, 3..7=Fonts
  const catalogId = addObj('');
  const pagesId = addObj('');
  const f1 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f3 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
  const f4 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const f5 = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');

  const pageObjIds = [];
  const pageAnnotIds = [];

  for (let pi = 0; pi < allPages.length; pi++) {
    const pg = allPages[pi];
    const stream = pg.ops.join('\n');
    const streamId = addObj(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    const pid = addObj(''); // placeholder filled after annots created
    pageObjIds.push(pid);
    pageAnnotIds.push({ pid, streamId, links: pg.links });
  }

  // Create destination objects & link annotations now that all pageObjIds exist
  const destArrayStr = (destId) => {
    const a = anchors[destId];
    if (!a) return `[${pageObjIds[0]} 0 R /Fit]`;
    const targetPid = pageObjIds[bodyPageOffset + a.pageIdx];
    return `[${targetPid} 0 R /XYZ 0 ${Math.min(PAGE_H, a.y).toFixed(2)} null]`;
  };

  for (const info of pageAnnotIds) {
    const annotRefs = [];
    for (const ln of info.links) {
      const [x1, y1, x2, y2] = ln.rect;
      const aid = addObj(
        `<< /Type /Annot /Subtype /Link /Rect [${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}] ` +
        `/Border [0 0 0] /Dest ${destArrayStr(ln.destId)} >>`
      );
      annotRefs.push(`${aid} 0 R`);
    }
    const annotsEntry = annotRefs.length > 0 ? ` /Annots [${annotRefs.join(' ')}]` : '';
    objects[info.pid - 1] =
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R /F4 ${f4} 0 R /F5 ${f5} 0 R >> >> ` +
      `/Contents ${info.streamId} 0 R${annotsEntry} >>`;
  }

  // Build hierarchical PDF Outlines (bookmarks sidebar: Chapters -> H2 sections)
  const chapters = [];
  let curCh = null;
  for (const it of outline) {
    if (it.level === 1) {
      curCh = { ...it, children: [] };
      chapters.push(curCh);
    } else if (curCh) {
      curCh.children.push(it);
    }
  }

  const outlinesId = addObj('');
  const chIds = chapters.map(() => addObj(''));
  let totalVisible = 0;

  chapters.forEach((ch, ci) => {
    const oid = chIds[ci];
    const prev = ci > 0 ? ` /Prev ${chIds[ci - 1]} 0 R` : '';
    const next = ci < chapters.length - 1 ? ` /Next ${chIds[ci + 1]} 0 R` : '';
    const kidIds = ch.children.map(() => addObj(''));
    ch.children.forEach((kid, ki) => {
      const kPrev = ki > 0 ? ` /Prev ${kidIds[ki - 1]} 0 R` : '';
      const kNext = ki < ch.children.length - 1 ? ` /Next ${kidIds[ki + 1]} 0 R` : '';
      objects[kidIds[ki] - 1] =
        `<< /Title (${pdfEscapeBytes(kid.title)}) /Parent ${oid} 0 R${kPrev}${kNext} /Dest ${destArrayStr(kid.destId)} >>`;
    });
    const childEntry = kidIds.length > 0
      ? ` /First ${kidIds[0]} 0 R /Last ${kidIds[kidIds.length - 1]} 0 R /Count -${kidIds.length}`
      : '';
    objects[oid - 1] =
      `<< /Title (${pdfEscapeBytes(ch.title)}) /Parent ${outlinesId} 0 R${prev}${next}${childEntry} /Dest ${destArrayStr(ch.destId)} >>`;
    totalVisible += 1;
  });

  if (chIds.length > 0) {
    objects[outlinesId - 1] =
      `<< /Type /Outlines /First ${chIds[0]} 0 R /Last ${chIds[chIds.length - 1]} 0 R /Count ${totalVisible} >>`;
  } else {
    objects[outlinesId - 1] = `<< /Type /Outlines /Count 0 >>`;
  }

  const infoId = addObj(
    `<< /Title (IRIDIUM663 QUANT LAB - Developer Guide) ` +
    `/Author (IRIDIUM663 Read-Only Codebase Audit) ` +
    `/Subject (Owner & Student Developer Manual) ` +
    `/Creator (build_guide_pdf.mjs - pure Node.js PDF 1.4 generator) >>`
  );

  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>`;

  objects[catalogId - 1] =
    `<< /Type /Catalog /Pages ${pagesId} 0 R /Outlines ${outlinesId} 0 R /PageMode /UseOutlines >>`;

  // Serialize with exact byte offsets
  const chunks = ['%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'];
  const offsets = [0];
  let bytePos = Buffer.byteLength(chunks[0], 'latin1');

  objects.forEach((body, idx) => {
    offsets.push(bytePos);
    const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(entry);
    bytePos += Buffer.byteLength(entry, 'latin1');
  });

  const xrefOffset = bytePos;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  chunks.push(xref);
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  );

  fs.writeFileSync(outPath, Buffer.from(chunks.join(''), 'latin1'));
}

// --- Main Build Pipeline ---
const md = fs.readFileSync(INPUT_MD, 'utf8');
const { meta, blocks } = parseMarkdown(md);

// Pass 1: estimate TOC page count & render body
const pass1 = layoutDocument(blocks, 2);
const tocProbe = buildTocPages(pass1.outline, pass1.anchors, 2, 2);
const tocPageCount = tocProbe.length;

// Pass 2: final exact body layout with exact TOC page count & final page numbers
const finalBody = layoutDocument(blocks, tocPageCount);
const coverPage = buildCoverPage(meta);
const tocPages = buildTocPages(finalBody.outline, finalBody.anchors, 2, tocPageCount);

const allPages = [coverPage, ...tocPages, ...finalBody.pages];
const totalPages = allPages.length;

// Decorate headers/footers on all pages except cover (index 0)
for (let i = 1; i < allPages.length; i++) {
  decorateChrome(allPages[i], totalPages);
}

writePdf(allPages, 1 + tocPages.length, finalBody.anchors, finalBody.outline, OUTPUT_PDF);

const stat = fs.statSync(OUTPUT_PDF);
console.log(
  `Built ${OUTPUT_PDF}\n` +
  `Pages: ${totalPages} (Cover: 1, TOC: ${tocPages.length}, Body: ${finalBody.pages.length})\n` +
  `Bookmarks/Links: ${finalBody.outline.length}\n` +
  `Size: ${(stat.size / 1024).toFixed(1)} KB`
);
