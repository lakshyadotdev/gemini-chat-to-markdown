// ==UserScript==
// @name         Gemini Chat → Markdown
// @namespace    https://github.com/lakshyadotdev/gemini-chat-to-markdown
// @version      1.0.0
// @description  Export a Gemini conversation to a single Markdown file with images embedded, and code blocks, tables, lists and math preserved.
// @author       lakshyadotdev
// @license      MIT
// @homepageURL  https://github.com/lakshyadotdev/gemini-chat-to-markdown
// @supportURL   https://github.com/lakshyadotdev/gemini-chat-to-markdown/issues
// @updateURL    https://raw.githubusercontent.com/lakshyadotdev/gemini-chat-to-markdown/main/gemini-chat-to-markdown.user.js
// @downloadURL  https://raw.githubusercontent.com/lakshyadotdev/gemini-chat-to-markdown/main/gemini-chat-to-markdown.user.js
// @icon         data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="%231e1f20"/><path d="M16 6v13m0 0-5-5m5 5 5-5M8 23h16" fill="none" stroke="%238ab4f8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
// @match        https://gemini.google.com/*
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      googleusercontent.com
// @connect      *.googleusercontent.com
// @connect      lh3.googleusercontent.com
// @connect      *.gstatic.com
// @connect      *.ggpht.com
// @connect      gemini.google.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  const SETTINGS_KEY = 'gemini-md.settings.v2';

  const LIMITS = {
    maxImageBytes: 1.5 * 1024 * 1024,
    maxTotalImageBytes: 10 * 1024 * 1024,
    maxImageSide: 1024,
    imageQuality: 0.78,
    maxInlineDataUrlChars: 4096,
    maxImages: 80,
    loadTimeoutMs: 45000,
    stepDelayMs: 240,
  };

  const settings = Object.assign(
    { embedImages: false, autoLoad: true },
    readJSON(SETTINGS_KEY) || {},
  );

  // Only these hosts may be contacted for image bytes. Anything else keeps its
  // plain URL in the Markdown — the script never fetches arbitrary origins.
  const IMAGE_HOST_ALLOWLIST = [
    /^gemini\.google\.com$/i,
    /(^|\.)googleusercontent\.com$/i,
    /(^|\.)gstatic\.com$/i,
    /(^|\.)ggpht\.com$/i,
  ];

  const BLOCK_TAGS = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CENTER', 'DD', 'DETAILS', 'DIALOG', 'DIV',
    'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4',
    'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
    'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
    'CHAT-MESSAGE', 'CODE-BLOCK', 'MARKDOWN-MAIN-PANEL', 'MESSAGE-CONTENT', 'MODEL-RESPONSE',
    'RESPONSE-ELEMENT', 'TABLE-BLOCK', 'USER-QUERY', 'SINGLE-IMAGE',
    'GENERATED-IMAGE', 'IMAGE-CONTAINER', 'ATTACHMENT-CONTAINER',
  ]);

  const INLINE_TAGS = new Set([
    'A', 'ABBR', 'B', 'BDI', 'BDO', 'BR', 'CITE', 'CODE', 'DATA', 'DEL', 'DFN', 'EM', 'FONT',
    'I', 'IMG', 'INS', 'KBD', 'LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG',
    'SUB', 'SUP', 'TIME', 'U', 'VAR',
  ]);

  const SKIP_SELECTOR = [
    'script', 'style', 'noscript', 'template', 'svg', 'path', 'mat-icon',
    'mat-progress-spinner', 'mat-tooltip-component', 'input', 'textarea', 'select',
    '.cdk-visually-hidden', '.mat-mdc-tooltip', '.mat-mdc-button-touch-target',
    '.code-block-decoration .buttons', '[data-test-id="copy-button"]',
    '.response-footer', '.response-footer-container', '.sources-list', '.source-footnote',
    'source-footnote', '.citation-marker', '.citation-container', '.response-status',
    'model-thoughts', '.thoughts', '.thinking', '.thinking-content', '.thoughts-container',
    '.spark-thinking-steps', '[data-testid="spark-thinking-steps"]',
    '[data-testid="spark-thinking-steps-header"]',
    '[data-testid="chat-response-action-bar"]', '[data-testid="user-turn-actions"]',
    '[data-testid="user-prompt-collapse-toggle"]', '[data-testid="response-language-live-region"]',
    '[data-testid="table-more-options-button"]', '[data-hide-from-message-actions]',
    '.avatar', '.profile-picture', '.user-avatar', '[aria-hidden="true"]',
    '[data-test-id="thumb-up"]', '[data-test-id="thumb-down"]', '[data-test-id="regenerate"]',
    '.message-actions', '.response-actions', '.button-container',
    'follow-up', '.follow-up-container', '.table-footer', '.table-block .table-footer',
  ].join(',');

  const state = {
    busy: false,
    host: null,
    shadow: null,
    panel: null,
    gearButton: null,
    saveButton: null,
    copyButton: null,
    activeButton: null,
    toastEl: null,
    toastTimer: null,
    embedInput: null,
    autoLoadInput: null,
  };

  // ---------------------------------------------------------------- settings

  function readJSON(key) {
    try {
      if (typeof GM_getValue === 'function') {
        const stored = GM_getValue(key, null);
        if (stored !== null && stored !== undefined) {
          return typeof stored === 'string' ? JSON.parse(stored) : stored;
        }
      }
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSettings() {
    const serialized = JSON.stringify(settings);
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(SETTINGS_KEY, serialized);
        return;
      }
      localStorage.setItem(SETTINGS_KEY, serialized);
    } catch {
      /* storage can be unavailable */
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ------------------------------------------------------------ md rendering

  function createRenderState() {
    return { images: new Map(), bySrc: new Map(), nextId: 0 };
  }

  function isElement(node) {
    return node && node.nodeType === 1;
  }

  /** Buttons only act as UI chrome unless they wrap an image (Gemini does this for attachments). */
  function skipElement(el) {
    if (el.tagName === 'BUTTON') return !el.querySelector('img, picture');
    return el.matches(SKIP_SELECTOR);
  }

  function isBlockElement(el) {
    if (INLINE_TAGS.has(el.tagName)) return false;
    if (BLOCK_TAGS.has(el.tagName)) return true;
    let display = '';
    try {
      display = getComputedStyle(el).display || '';
    } catch {
      display = '';
    }
    return display === 'block' || display === 'flex' || display === 'grid'
      || display === 'list-item' || display === 'flow-root' || display === 'table';
  }

  function normalizeText(value) {
    return String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
  }

  function tidy(md) {
    let inFence = false;
    const lines = String(md || '')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => {
        if (/^\s*(```|~~~)/.test(line)) {
          inFence = !inFence;
          return line.replace(/[ \t]+$/, '');
        }
        if (inFence) return line;
        return line.replace(/[ \t]+$/, '').replace(/([^\s])[ \t]{2,}/g, '$1 ');
      });

    return lines.join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+/, '')
      .replace(/\n+$/, '')
      .trim();
  }

  /** Renders a node as Markdown, collecting images into the shared state. */
  function renderNode(node, ctx) {
    if (!node) return '';
    if (node.nodeType === 3) return normalizeText(node.nodeValue);
    if (node.nodeType !== 1) return '';

    const el = node;
    if (skipElement(el)) return '';
    if (isBlockElement(el)) return renderBlock(el, ctx);
    return renderInline(el, ctx);
  }

  /** Renders children, splitting inline runs from block children. */
  function renderChildren(el, ctx) {
    const out = [];
    let buffer = '';

    const flush = () => {
      const text = buffer.trim();
      if (text) out.push(text);
      buffer = '';
    };

    for (const child of Array.from(el.childNodes)) {
      if (isElement(child) && isBlockElement(child)) {
        if (!isVisible(child)) continue;
        flush();
        const block = renderBlock(child, ctx);
        if (block && block.trim()) out.push(block.trim());
      } else {
        buffer += renderNode(child, ctx);
      }
    }
    flush();

    return out.join('\n\n');
  }

  function renderBlock(el, ctx) {
    if (!el || skipElement(el)) return '';

    if (el.hasAttribute('data-math')) return renderDataMath(el, ctx);
    if (el.matches('.katex')) return renderKatex(el, ctx);
    if (el.matches('mjx-container')) return renderMathJax(el, ctx);
    if (el.tagName === 'MATH') return renderMathML(el, ctx);
    if (el.matches('[data-testid="code-block"]')) return renderCodeBlock(el, ctx);

    switch (el.tagName) {
      case 'H1':
      case 'H2':
      case 'H3':
      case 'H4':
      case 'H5':
      case 'H6': {
        const level = Math.min(6, Number(el.tagName[1]) + (ctx.headingShift || 0));
        const text = inlineChildren(el, ctx).trim();
        return text ? `${'#'.repeat(level)} ${text}` : '';
      }
      case 'P': {
        const text = inlineChildren(el, ctx).trim();
        return text;
      }
      case 'BR':
        return '<br>';
      case 'HR':
        return '---';
      case 'PRE':
        return renderPre(el, ctx);
      case 'CODE-BLOCK':
        return renderCodeBlock(el, ctx);
      case 'TABLE-BLOCK':
        return renderTable(el.querySelector('table') || el, ctx);
      case 'TABLE':
        return renderTable(el, ctx);
      case 'UL':
      case 'OL':
        return renderList(el, ctx);
      case 'BLOCKQUOTE': {
        const inner = renderChildren(el, ctx).trim();
        return inner ? inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n') : '';
      }
      case 'SUMMARY':
        return `**${inlineChildren(el, ctx).trim()}**`;
      case 'DL': {
        const parts = [];
        for (const child of Array.from(el.children)) {
          if (child.tagName === 'DT') parts.push(`**${inlineChildren(child, ctx).trim()}**`);
          else if (child.tagName === 'DD') parts.push(renderChildren(child, ctx).trim());
        }
        return parts.filter(Boolean).join('\n\n');
      }
      case 'FIGCAPTION': {
        const text = renderChildren(el, ctx).trim();
        return text ? `*${text}*` : '';
      }
      default:
        return renderChildren(el, ctx);
    }
  }

  const EMPHASIS_STYLES = {
    B: 'b', STRONG: 'b',
    I: 'i', EM: 'i',
    DEL: 's', S: 's', STRIKE: 's',
  };
  const EMPHASIS_MARKERS = { i: '*', b: '**', s: '~~' };
  const EMPHASIS_ORDER = ['i', 'b', 's'];
  const INLINE_ATOMIC_TAGS = new Set(['BR', 'IMG', 'A', 'CODE', 'KBD', 'SUP', 'SUB']);

  function styleKey(styles) {
    if (!styles) return '';
    let key = '';
    for (const name of EMPHASIS_ORDER) {
      if (styles[name]) key += name;
    }
    return key;
  }

  function pushRun(runs, styles, md) {
    if (!md) return;
    const key = styleKey(styles);
    const last = runs[runs.length - 1];
    if (last && last.key === key) {
      last.md += md;
    } else {
      runs.push({ styles, key, md });
    }
  }

  /**
   * Flattens inline children into styled runs. The new Gemini UI splits every
   * styled text range into adjacent <b>/<i> siblings around math spans, so
   * runs are merged by style before any emphasis markers are emitted.
   */
  function collectInlineRuns(container, ctx, styles, runs) {
    for (const child of Array.from(container.childNodes)) {
      if (child.nodeType === 3) {
        pushRun(runs, styles, normalizeText(child.nodeValue));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child;
      if (skipElement(el)) continue;

      const emphasis = EMPHASIS_STYLES[el.tagName];
      if (emphasis && !el.hasAttribute('data-math') && !el.matches('.katex, mjx-container') && el.tagName !== 'MATH') {
        const next = styles ? { ...styles } : {};
        next[emphasis] = true;
        collectInlineRuns(el, ctx, next, runs);
        continue;
      }

      if (el.hasAttribute('data-math') || el.matches('.katex, mjx-container') || el.tagName === 'MATH' || INLINE_ATOMIC_TAGS.has(el.tagName)) {
        pushRun(runs, styles, renderInline(el, ctx));
        continue;
      }

      collectInlineRuns(el, ctx, styles, runs);
    }
  }

  /** Emits Markdown for runs, nesting markers so style transitions stay valid. */
  function renderRuns(runs) {
    let out = '';
    let index = 0;
    while (index < runs.length) {
      const run = runs[index];
      const style = EMPHASIS_ORDER.find((name) => run.styles && run.styles[name]);
      if (!style) {
        out += run.md;
        index += 1;
        continue;
      }
      let end = index + 1;
      while (end < runs.length && runs[end].styles && runs[end].styles[style]) end += 1;
      const inner = runs.slice(index, end).map((item) => ({
        ...item,
        styles: item.styles ? { ...item.styles, [style]: false } : null,
      }));
      const content = renderRuns(inner);
      const wrapped = wrapInline(content, EMPHASIS_MARKERS[style]);
      out += wrapped || (content.trim() ? '' : content);
      index = end;
    }
    return out;
  }

  function inlineChildren(el, ctx) {
    const runs = [];
    collectInlineRuns(el, ctx, null, runs);
    return renderRuns(runs);
  }

  function renderInline(node, ctx) {
    if (!node) return '';
    if (node.nodeType === 3) return normalizeText(node.nodeValue);
    if (node.nodeType !== 1) return '';

    const el = node;
    if (skipElement(el)) return '';
    if (el.hasAttribute('data-math')) return renderDataMath(el, ctx);
    if (el.matches('.katex')) return renderKatex(el, ctx);
    if (el.matches('mjx-container')) return renderMathJax(el, ctx);
    if (el.tagName === 'MATH') return renderMathML(el, ctx);

    switch (el.tagName) {
      case 'BR':
        return '<br>';
      case 'IMG':
        return renderImage(el, ctx);
      case 'A':
        return renderLink(el, ctx);
      case 'STRONG':
      case 'B':
        return wrapInline(inlineChildren(el, ctx), '**');
      case 'EM':
      case 'I':
        return wrapInline(inlineChildren(el, ctx), '*');
      case 'DEL':
      case 'S':
      case 'STRIKE':
        return wrapInline(inlineChildren(el, ctx), '~~');
      case 'CODE':
        return renderInlineCode(el.textContent || '');
      case 'KBD':
        return renderInlineCode(el.textContent || '');
      case 'SUP':
      case 'SUB':
        return inlineChildren(el, ctx).trim();
      default:
        return inlineChildren(el, ctx);
    }
  }

  function alreadyWrapped(text, marker) {
    if (!text.startsWith(marker) || !text.endsWith(marker)) return false;
    if (text.length < marker.length * 2 + 1) return false;
    if (marker !== '*') return true;
    if (text.startsWith('***') && text.endsWith('***')) return true;
    const innerStart = text.slice(1);
    const innerEnd = text.slice(0, -1);
    return !innerStart.startsWith('*') && !innerEnd.endsWith('*');
  }

  function wrapInline(content, marker) {
    const raw = String(content || '');
    const text = raw.trim();
    if (!text) return '';
    if (alreadyWrapped(text, marker)) return raw;
    // Keep edge whitespace outside the markers so adjacent styled spans do not
    // collapse into invalid runs like "**a****b**" or "*a**b*".
    const lead = raw.match(/^\s*/)[0];
    const trail = raw.match(/\s*$/)[0];
    return `${lead}${marker}${text}${marker}${trail}`;
  }

  function renderInlineCode(raw) {
    const text = String(raw || '').replace(/\n/g, ' ').trim();
    if (!text) return '';
    const longest = (text.match(/`+/g) || []).reduce((max, run) => Math.max(max, run.length), 0);
    const fence = '`'.repeat(longest + 1);
    const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${text}${pad}${fence}`;
  }

  function renderCodeBlock(el, ctx) {
    const pre = el.querySelector('pre');
    if (!pre) return renderChildren(el, ctx);

    const codeEl = pre.querySelector('code') || pre;
    let text = String(codeEl.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
    if (!text.trim()) return '';

    let lang = '';
    const classNames = [codeEl.className, pre.className]
      .filter((value) => typeof value === 'string')
      .join(' ');
    const match = classNames.match(/language-([\w+#.-]+)/i);
    if (match) lang = match[1];

    if (!lang) {
      const labelEl = el.querySelector(
        '.code-block-decoration span, .code-block-header span, [class*="decoration"] span, [data-suppress-highlight-to-ask] > span',
      );
      let label = (labelEl?.textContent || '').trim();
      if (!label) {
        label = (el.querySelector('[role="region"][aria-label]')?.getAttribute('aria-label') || '').trim();
      }
      if (/^[a-z0-9+#._-]{1,15}$/i.test(label) && !/^copy$/i.test(label)) lang = label.toLowerCase();
    }

    const fence = text.includes('```') ? '````' : '```';
    return `${fence}${lang}\n${text}\n${fence}`;
  }

  function renderPre(el, ctx) {
    const codeEl = el.querySelector('code') || el;
    const text = String(codeEl.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
    if (!text.trim()) return '';
    let lang = '';
    const match = String(codeEl.className || el.className || '').match(/language-([\w+#.-]+)/i);
    if (match) lang = match[1];
    const fence = text.includes('```') ? '````' : '```';
    return `${fence}${lang}\n${text}\n${fence}`;
  }

  function renderTable(table, ctx) {
    if (!table || table.tagName !== 'TABLE') return '';
    const rows = Array.from(table.querySelectorAll('tr'))
      .map((tr) => {
        const cells = Array.from(tr.children).filter((cell) => /^(TD|TH)$/.test(cell.tagName));
        return cells.map((cell) => renderCell(cell, ctx));
      })
      .filter((cells) => cells.length > 0);

    if (rows.length === 0) return '';

    const width = Math.max(...rows.map((cells) => cells.length));
    const pad = (cells) => {
      const copy = cells.slice();
      while (copy.length < width) copy.push('');
      return copy;
    };

    const header = pad(rows[0]);
    const separator = new Array(width).fill('---');
    const body = rows.slice(1).map((cells) => `| ${pad(cells).join(' | ')} |`);

    return [
      `| ${header.join(' | ')} |`,
      `| ${separator.join(' | ')} |`,
      ...body,
    ].join('\n');
  }

  function renderCell(cell, ctx) {
    return renderBlock(cell, { ...ctx, inTable: true })
      .replace(/\n+/g, '<br>')
      .replace(/\|/g, '\\|')
      .trim();
  }

  function renderList(list, ctx) {
    const ordered = list.tagName === 'OL';
    const start = Number(list.getAttribute('start')) || 1;
    const items = Array.from(list.children).filter((child) => child.tagName === 'LI');
    const lines = [];

    items.forEach((li, index) => {
      const marker = ordered ? `${start + index}.` : '-';
      const { text, extraBlocks, nested } = renderListItem(li, ctx);
      const blockIndent = ' '.repeat(marker.length + 1);

      lines.push(`${marker} ${text || ''}`.trimEnd());
      for (const block of extraBlocks) {
        lines.push('');
        lines.push(indentLines(block, blockIndent));
      }
      for (const sub of nested) {
        lines.push(indentLines(renderList(sub, ctx), blockIndent));
      }
    });

    return lines.join('\n');
  }

  function renderListItem(li, ctx) {
    const nested = [];
    const inlineParts = [];
    const extraBlocks = [];
    let buffer = '';

    const flushInline = () => {
      const text = buffer.trim();
      if (text) {
        if (extraBlocks.length > 0) extraBlocks.push(text);
        else inlineParts.push(text);
      }
      buffer = '';
    };

    const pushText = (text) => {
      const value = String(text || '').trim();
      if (!value) return;
      if (extraBlocks.length > 0) extraBlocks.push(value);
      else inlineParts.push(value);
    };

    const pushBlock = (block, el) => {
      const value = String(block || '').trim();
      if (!value) return;
      const standalone = value.includes('\n')
        || Boolean(el && el.matches && el.matches(
          'PRE, CODE-BLOCK, TABLE, TABLE-BLOCK, BLOCKQUOTE, .math-block, MATH-BLOCK, [data-math], [data-testid="image-media-container"]',
        ));
      if (standalone) extraBlocks.push(value);
      else pushText(value);
    };

    // The new Gemini UI wraps each list item's content (paragraphs, nested
    // lists, math blocks, images) in nested layout divs. Descend through plain
    // wrapper divs so those children are classified like direct li children.
    const isWrapper = (el) => {
      if (el.tagName !== 'DIV') return false;
      let hasBlock = false;
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 3) {
          if ((child.nodeValue || '').trim()) return false;
        } else if (isElement(child)) {
          if (!isBlockElement(child)) return false;
          hasBlock = true;
        }
      }
      return hasBlock;
    };

    const walk = (container) => {
      for (const child of Array.from(container.childNodes)) {
        if (isElement(child) && (child.tagName === 'UL' || child.tagName === 'OL')) {
          flushInline();
          nested.push(child);
          continue;
        }
        if (isElement(child) && isBlockElement(child)) {
          if (isWrapper(child)) {
            flushInline();
            walk(child);
            continue;
          }
          if (child.tagName === 'P') {
            flushInline();
            pushText(inlineChildren(child, ctx));
            continue;
          }
          flushInline();
          pushBlock(renderBlock(child, ctx), child);
          continue;
        }
        buffer += renderNode(child, ctx);
      }
    };

    walk(li);
    flushInline();

    const text = inlineParts
      .join(' ')
      .replace(/\s*\n\s*/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    return { text, extraBlocks, nested };
  }

  function indentLines(text, prefix) {
    return String(text || '')
      .split('\n')
      .map((line) => (line ? prefix + line : line))
      .join('\n');
  }

  function renderLink(el, ctx) {
    const text = inlineChildren(el, ctx).trim();
    let href = el.getAttribute('href') || '';
    href = unwrapRedirect(href);

    if (!href || /^(javascript|data|blob):/i.test(href) || href === '#') return text;
    if (!text) return `<${href}>`;
    if (text === href) return `<${href}>`;

    const safe = /\s/.test(href) ? `<${href}>` : href;
    return `[${text}](${safe})`;
  }

  function unwrapRedirect(href) {
    try {
      const url = new URL(href, location.origin);
      const isGoogle = /(^|\.)google\.[a-z.]+$/i.test(url.hostname);
      if (isGoogle && url.pathname === '/url') {
        const target = url.searchParams.get('q') || url.searchParams.get('url');
        if (target) return target;
      }
      return url.href;
    } catch {
      return href;
    }
  }

  function imgSrc(el) {
    const direct = el.currentSrc || el.getAttribute('src') || el.src || '';
    if (direct) return direct;
    const lazy = el.getAttribute('data-src') || '';
    if (lazy) return lazy;
    const srcset = el.getAttribute('srcset') || '';
    const first = srcset.split(',')[0];
    return first ? first.trim().split(/\s+/)[0] : '';
  }

  /** Every URL that might hold the same picture, best first. */
  function imgSrcCandidates(el) {
    const container = el.closest('.image-container, single-image, generated-image, [data-testid="image-media-container"]');
    const fullSize = container?.getAttribute('data-full-size-image-uri')
      || container?.querySelector('[data-full-size-image-uri]')?.getAttribute('data-full-size-image-uri')
      || '';

    const candidates = [
      imgSrc(el),
      el.getAttribute('data-src') || '',
      (el.getAttribute('srcset') || '').split(',')[0]?.trim().split(/\s+/)[0] || '',
      fullSize,
    ];

    return candidates.filter((value, index) => value && candidates.indexOf(value) === index);
  }

  function imageAlt(el) {
    const alt = (el.getAttribute('alt') || '').replace(/^[,\s]+/, '').trim();
    if (alt.length > 3) return alt.replace(/[[\]\n\r]/g, ' ');

    const container = el.closest('.image-container, figure, single-image, generated-image, [data-testid="image-media-container"]');
    const caption = container?.querySelector('.caption, figcaption, .hero-caption');
    const text = (caption?.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) return text.slice(0, 160);

    const media = el.closest('[data-testid="image-media-container"]');
    if (media && media.parentElement) {
      for (const sibling of Array.from(media.parentElement.children)) {
        if (sibling === media) continue;
        const siblingText = (sibling.textContent || '').replace(/\s+/g, ' ').trim();
        if (siblingText) return siblingText.slice(0, 160);
      }
    }
    return 'image';
  }

  function isContentImage(el) {
    if (!el || el.tagName !== 'IMG') return false;
    if (el.closest('.avatar, .icon, .profile-picture, .user-avatar, mat-icon, .logo')) return false;

    const src = imgSrc(el);
    if (!src || /^data:image\/svg/i.test(src)) return false;
    if (/avatar|emoji|sprite|favicon|logo/i.test(String(el.className || '') + ' ' + (el.alt || ''))) return false;

    const box = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    if (box && box.width > 0 && box.width < 16) return false;
    return true;
  }

  function imageTokenFor(el, ctx) {
    const srcs = imgSrcCandidates(el);
    const src = srcs[0] || '';
    if (!src) return '';

    let token = ctx.state.bySrc.get(src);
    if (!token) {
      token = `\u0001IMG${ctx.state.nextId++}\u0001`;
      ctx.state.bySrc.set(src, token);
      ctx.state.images.set(token, { src, srcs, el, alt: imageAlt(el) });
    }
    if (ctx.seen) ctx.seen.add(el);
    return token;
  }

  function renderImage(el, ctx) {
    if (!isContentImage(el)) return '';
    return imageTokenFor(el, ctx);
  }

  /** Catches images the block walker never reached (button wrappers, siblings outside the markdown panel). */
  function appendStrayImages(node, md, ctx) {
    const extras = [];
    for (const img of Array.from(node.querySelectorAll('img'))) {
      if (ctx.seen.has(img)) continue;
      if (!isContentImage(img)) continue;
      const token = imageTokenFor(img, ctx);
      if (token) extras.push(token);
    }
    return extras.length ? `${md}\n\n${extras.join('\n\n')}`.trim() : md;
  }

  function formatMath(tex, display, ctx) {
    const clean = String(tex || '').trim();
    if (!clean) return '';
    if (ctx && ctx.inTable) {
      return `$${clean.replace(/\s*\n\s*/g, ' ')}$`;
    }
    return display ? `\n\n$$\n${clean}\n$$\n\n` : `$${clean}$`;
  }

  function renderDataMath(el, ctx) {
    const tex = (el.getAttribute('data-math') || '').trim();
    if (!tex) return '';
    const display = el.matches('.math-block, math-block, .katex-display')
      || Boolean(el.closest('.math-block, math-block, .katex-display'));
    return formatMath(tex, display, ctx);
  }

  function renderKatex(el, ctx) {
    const annotation = el.querySelector('annotation[encoding="application/x-tex"], annotation');
    const tex = (annotation?.textContent || '').trim()
      || (el.closest('[data-math]')?.getAttribute('data-math') || '').trim();
    const display = Boolean(el.closest('.katex-display, .math-block, math-block'));
    if (tex) return formatMath(tex, display, ctx);

    const math = el.querySelector('math');
    return math ? renderMathML(math, ctx) : '';
  }

  function renderMathJax(el, ctx) {
    const label = (el.getAttribute('aria-label') || '').trim();
    if (label && /[\\^_{]/.test(label)) return formatMath(label, false, ctx);
    const math = el.querySelector('math');
    return math ? renderMathML(math, ctx) : '';
  }

  function renderMathML(el, ctx) {
    const annotation = el.querySelector('annotation[encoding="application/x-tex"], annotation');
    const tex = (annotation?.textContent || '').trim()
      || String(el.textContent || '').replace(/\s+/g, ' ').trim();
    return tex ? formatMath(tex, false, ctx) : '';
  }

  /** Converts one message container into Markdown. */
  function renderMessage(node, ctx) {
    if (node.tagName === 'MODEL-RESPONSE') {
      const contents = Array.from(node.querySelectorAll('message-content'))
        .filter((content) => isVisible(content) && !content.closest('model-thoughts, .thoughts'));
      if (contents.length) {
        return tidy(contents.map((content) => renderBlock(content, ctx)).filter(Boolean).join('\n\n'));
      }
    }
    if (node.getAttribute('data-test-id') === 'model-response') {
      const host = node.querySelector('[data-inline-copy-host], [data-model-response-turn-id]');
      if (host) return tidy(renderBlock(host, ctx));
    }
    if (node.getAttribute('data-test-id') === 'user-query') {
      const content = node.querySelector('[data-testid="user-prompt-content"]');
      if (content) return tidy(renderBlock(content, ctx));
    }
    return tidy(renderBlock(node, ctx));
  }

  // ------------------------------------------------------- message discovery

  function detectRole(node) {
    if (node.tagName === 'USER-QUERY') return 'user';
    if (node.getAttribute('data-test-id') === 'user-query') return 'user';
    if (node.closest('user-query, .user-query, .query-text, [data-message-author-role="user"], [data-test-id="user-query"], [data-testid="user-prompt-bubble"]')) return 'user';
    if (node.tagName === 'MODEL-RESPONSE' || node.tagName === 'MESSAGE-CONTENT') return 'model';
    return 'model';
  }

  function isVisible(el) {
    if (el.hidden) return false;
    try {
      return getComputedStyle(el).display !== 'none';
    } catch {
      return true;
    }
  }

  function collectMessageNodes() {
    let nodes = Array.from(document.querySelectorAll(
      'section[data-test-id="user-query"], section[data-test-id="model-response"], user-query, model-response',
    ));

    if (nodes.length === 0) {
      nodes = Array.from(document.querySelectorAll('.conversation-turn, [data-message-author-role], .message-row, .chat-message'));
    }
    if (nodes.length === 0) {
      nodes = Array.from(document.querySelectorAll('.query-text, .markdown-main-panel'));
    }

    return nodes.filter((node) => isVisible(node) && !node.closest('model-thoughts, .thoughts, [data-testid="spark-thinking-steps"]'));
  }

  function messageSignature(role, node) {
    const text = normalizeText(node.textContent || '').trim().slice(0, 120);
    const images = Array.from(node.querySelectorAll('img')).slice(0, 3)
      .map((img) => img.getAttribute('src') || '')
      .join('|');
    return `${role}|${text}|${images}`;
  }

  /** Id assigned by Gemini to a turn, when it is specific to that turn. */
  function stableId(node) {
    const turn = node.closest('[data-turn-id]');
    if (turn) return turn.getAttribute('data-turn-id') || '';

    if (node.id) return node.id;

    let el = node.parentElement;
    for (let depth = 0; depth < 4 && el && el !== document.body; depth += 1, el = el.parentElement) {
      if (el.id) return el.id;
    }
    return '';
  }

  function snapshotInto(messages, renderState) {
    const occurrences = new Map();
    const nodes = collectMessageNodes();
    const ids = nodes.map((node) => stableId(node));
    const idCounts = new Map();
    for (const id of ids) {
      if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }

    nodes.forEach((node, index) => {
      const role = detectRole(node);
      const ctx = { state: renderState, headingShift: 2, seen: new Set() };
      const md = tidy(appendStrayImages(node, renderMessage(node, ctx), ctx));
      if (!md) return;

      const id = ids[index];
      let key;
      if (id && idCounts.get(id) === 1) {
        key = `id:${role}:${id}`;
      } else {
        const signature = messageSignature(role, node);
        const seen = (occurrences.get(signature) || 0) + 1;
        occurrences.set(signature, seen);
        key = `${signature}#${seen}`;
      }
      const previous = messages.get(key);
      if (!previous) {
        messages.set(key, { role, md });
      } else if (md.length > previous.md.length) {
        previous.md = md;
      }
    });
  }

  function parseTitle() {
    const candidates = [
      document.querySelector('[data-test-id="conversation-title"]'),
      document.querySelector('.conversation-title'),
    ];
    for (const el of candidates) {
      const text = normalizeText(el?.textContent || '').trim();
      if (text) return text;
    }

    const pageTitle = normalizeText(document.title || '')
      .replace(/\s*[-–—|]\s*Gemini.*$/i, '')
      .trim();
    if (pageTitle && !/^gemini$/i.test(pageTitle)) return pageTitle;

    return `Gemini chat ${new Date().toISOString().slice(0, 10)}`;
  }

  function parseModelName() {
    const el = document.querySelector('[data-test-id="model-name"], .model-name, .logo-pill-label-container');
    const text = normalizeText(el?.textContent || '').trim();
    if (text) return text;

    const modeButton = document.querySelector('[data-test-id="bard-mode-menu-button"]');
    if (modeButton) {
      const label = normalizeText(modeButton.getAttribute('aria-label') || '').trim();
      if (label) return label.replace(/^Selected model:\s*/i, '');
      const inner = normalizeText(modeButton.textContent || '').trim();
      if (inner) return inner;
    }
    return '';
  }

  // ------------------------------------------------------------- page loading

  function findScroller() {
    const scrollport = document.querySelector('[data-chat-scrollport]');
    if (scrollport && scrollport.scrollHeight > scrollport.clientHeight + 40) return scrollport;

    const anchor = document.querySelector('section[data-test-id="user-query"], section[data-test-id="model-response"], user-query, model-response, main');
    let el = anchor;
    while (el && el !== document.body) {
      let style;
      try {
        style = getComputedStyle(el);
      } catch {
        style = null;
      }
      if (style && /(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 40) {
        return el;
      }
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  const clickHistory = new WeakMap();

  function clickExpanders() {
    const pattern = /(show more|show less|expand|展开|显示更多|继续)/i;
    let clicks = 0;

    for (const btn of Array.from(document.querySelectorAll('main button, main [role="button"]'))) {
      const label = normalizeText(btn.innerText || btn.textContent || '').trim();
      if (!label || label.length > 40) continue;
      if (!pattern.test(label)) continue;
      if (btn.hasAttribute('aria-expanded') || btn.hasAttribute('aria-haspopup')) continue;
      if (btn.closest('.image-button, .follow-up-button, .table-footer, .code-block-decoration, .response-footer')) continue;

      const now = Date.now();
      if ((clickHistory.get(btn) || 0) > now - 15000) continue;
      clickHistory.set(btn, now);

      try {
        btn.click();
        clicks += 1;
      } catch {
        /* ignore detached buttons */
      }
      if (clicks >= 40) break;
    }
    return clicks;
  }

  async function loadFullConversation(onStep, setStatus) {
    const scroller = findScroller();
    const isWindow = scroller === document.scrollingElement
      || scroller === document.documentElement
      || scroller === document.body;

    const scrollTo = (top) => {
      if (isWindow) window.scrollTo(0, top);
      else scroller.scrollTop = top;
    };
    const currentTop = () => (isWindow ? window.scrollY || document.documentElement.scrollTop : scroller.scrollTop);
    const height = () => (isWindow ? document.documentElement.scrollHeight : scroller.scrollHeight);
    const viewport = () => (isWindow ? window.innerHeight : scroller.clientHeight);
    const maxTop = () => Math.max(0, height() - viewport());

    const deadline = Date.now() + LIMITS.loadTimeoutMs;
    clickExpanders();

    let stable = 0;
    let lastHeight = -1;
    for (let i = 0; i < 60 && Date.now() < deadline && stable < 3; i += 1) {
      scrollTo(0);
      await sleep(280);
      const nextHeight = height();
      stable = nextHeight === lastHeight ? stable + 1 : 0;
      lastHeight = nextHeight;
      onStep();
      setStatus(`Loading history ${i + 1}`);
    }

    const step = Math.max(320, Math.floor(viewport() * 0.75));
    onStep();

    for (let guard = 0; guard < 400 && Date.now() < deadline; guard += 1) {
      const top = currentTop();
      const max = maxTop();
      if (top >= max - 4) break;

      scrollTo(Math.min(max, top + step));
      await sleep(LIMITS.stepDelayMs);
      onStep();
      setStatus(`Scanning ${Math.min(99, Math.round((currentTop() / Math.max(1, max)) * 100))}%`);
    }

    scrollTo(maxTop());
    await sleep(450);
    clickExpanders();
    await sleep(150);
    onStep();
  }

  // ------------------------------------------------------------------ images

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('image read failed'));
      reader.readAsDataURL(blob);
    });
  }

  function arrayBufferToDataUrl(buffer, mime) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return `data:${mime || 'image/png'};base64,${btoa(binary)}`;
  }

  function gmFetchDataUrl(src) {
    if (typeof GM_xmlhttpRequest !== 'function') return Promise.resolve(null);

    return new Promise((resolve) => {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: src,
          responseType: 'arraybuffer',
          timeout: 20000,
          onload: (response) => {
            if (response.status >= 200 && response.status < 300 && response.response) {
              const header = String(response.responseHeaders || '').match(/content-type:\s*([^\r\n;]+)/i);
              const mime = header ? header[1].trim() : 'image/png';
              try {
                resolve(arrayBufferToDataUrl(response.response, mime));
              } catch {
                resolve(null);
              }
              return;
            }
            resolve(null);
          },
          onerror: () => resolve(null),
          ontimeout: () => resolve(null),
        });
      } catch {
        resolve(null);
      }
    });
  }

  function waitForImage(el, timeoutMs = 2500) {
    if (!el || el.complete) return Promise.resolve();

    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        el.removeEventListener('load', done);
        el.removeEventListener('error', done);
        resolve();
      };
      el.addEventListener('load', done, { once: true });
      el.addEventListener('error', done, { once: true });
      setTimeout(done, timeoutMs);
    });
  }

  /**
   * Re-encodes the pixels already on the page. This handles blob: uploads and
   * cross-origin CDN images without needing any network permission.
   */
  function canvasDataUrl(el) {
    try {
      if (!el || !el.complete || !el.naturalWidth) return null;

      const src = imgSrc(el);
      if (/\.gif(\?|$)/i.test(src)) return null;

      const maxSide = LIMITS.maxImageSide;
      const scale = Math.min(1, maxSide / Math.max(el.naturalWidth, el.naturalHeight));
      const width = Math.max(1, Math.round(el.naturalWidth * scale));
      const height = Math.max(1, Math.round(el.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(el, 0, 0, width, height);

      const webpUrl = canvas.toDataURL('image/webp', LIMITS.imageQuality);
      const dataUrl = webpUrl.startsWith('data:image/webp')
        ? webpUrl
        : canvas.toDataURL('image/jpeg', LIMITS.imageQuality);
      return dataUrl && dataUrl.length < LIMITS.maxImageBytes * 1.4 ? dataUrl : null;
    } catch {
      return null;
    }
  }

  /** True only for data:, blob:, the page itself, or a known Google image CDN. */
  function isFetchableImageUrl(src) {
    if (!src) return false;
    if (src.startsWith('data:image/')) return true;
    if (src.startsWith('blob:')) return true;

    try {
      const url = new URL(src, location.href);
      if (!/^https?:$/i.test(url.protocol)) return false;
      if (url.origin === location.origin) return true;
      return IMAGE_HOST_ALLOWLIST.some((pattern) => pattern.test(url.hostname));
    } catch {
      return false;
    }
  }

  async function fetchAsDataUrl(src, el) {
    if (!src) return null;
    if (src.startsWith('data:')) {
      if (el) {
        await waitForImage(el);
        const compressed = canvasDataUrl(el);
        if (compressed && compressed.length < src.length) return compressed;
      }
      return src.length <= LIMITS.maxImageBytes * 1.4 ? src : null;
    }
    if (!isFetchableImageUrl(src)) return null;

    if (el) await waitForImage(el);
    const fromPixels = canvasDataUrl(el);
    if (fromPixels) return fromPixels;

    try {
      const response = await fetch(src);
      if (response.ok) {
        const blob = await response.blob();
        if (blob.size <= LIMITS.maxImageBytes) return await blobToDataUrl(blob);
      }
    } catch {
      /* fall through to GM_xmlhttpRequest */
    }

    if (!isFetchableImageUrl(src)) return null;
    const remote = await gmFetchDataUrl(src);
    return remote && remote.length <= LIMITS.maxImageBytes * 1.4 ? remote : null;
  }

  async function resolveImages(images, embed, setStatus) {
    const resolved = new Map();
    let total = 0;
    let index = 0;

    for (const [token, image] of images) {
      index += 1;
      const candidates = image.srcs && image.srcs.length ? image.srcs : [image.src];
      let target = image.src;

      if (embed && index <= LIMITS.maxImages && total < LIMITS.maxTotalImageBytes) {
        setStatus(`Images ${index}/${images.size}`);
        for (const candidate of candidates) {
          const dataUrl = await fetchAsDataUrl(candidate, image.el);
          if (dataUrl) {
            target = dataUrl;
            total += dataUrl.length;
            break;
          }
        }
      } else {
        const external = candidates.find((candidate) => candidate && !candidate.startsWith('data:'));
        if (external) target = external;
      }

      if (!embed && target.startsWith('data:') && target.length > LIMITS.maxInlineDataUrlChars) {
        resolved.set(token, `[image: ${image.alt}]`);
        continue;
      }

      const url = /\s/.test(target) ? `<${target}>` : target;
      resolved.set(token, `![${image.alt}](${url})`);
    }

    return resolved;
  }

  function expandTokens(md, resolved) {
    let out = md;
    for (const [token, replacement] of resolved) {
      out = out.split(token).join(replacement);
    }
    // Drop any token that never resolved (image vanished mid-export).
    return out.replace(/\u0001IMG\d+\u0001/g, '').trim();
  }

  // --------------------------------------------------------------- assembling

  function yamlString(value) {
    return `"${String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
  }

  function buildMarkdown(messages, resolved, meta) {
    const stamp = new Date().toISOString();
    const frontmatter = [
      '---',
      `title: ${yamlString(meta.title)}`,
      `source: ${meta.url}`,
      `exported: ${stamp}`,
      `messages: ${messages.length}`,
    ];
    if (meta.model) frontmatter.push(`model: ${yamlString(meta.model)}`);
    frontmatter.push('---', '');

    const header = [
      `# ${meta.title}`,
      '',
      `*Exported ${stamp.slice(0, 10)} from ${meta.url}*`,
      '',
      '',
    ];

    const sections = messages.map((message) => {
      const label = message.role === 'user' ? 'You' : 'Gemini';
      const body = tidy(expandTokens(message.md, resolved));
      return `## ${label}\n\n${body}`;
    });

    return `${[...frontmatter, ...header].join('\n')}${sections.join('\n\n')}\n`;
  }

  function slugify(title) {
    const cleaned = String(title || '')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 70);
    return cleaned || 'gemini-chat';
  }

  function filenameFor(title) {
    const date = new Date();
    const stamp = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-');
    return `${stamp} ${slugify(title)}.md`;
  }

  function download(name, text) {
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(text, 'text');
        return true;
      }
      return false;
    }
  }

  // ------------------------------------------------------- ui (Shadow DOM)

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ICON_DEFS = {
    copy: {
      size: 13,
      width: 2,
      shapes: [
        ['rect', { x: 9, y: 9, width: 13, height: 13, rx: 2 }],
        ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
      ],
    },
    download: {
      size: 13,
      width: 2.1,
      shapes: [
        ['path', { d: 'M12 4v12' }],
        ['path', { d: 'm7 11 5 5 5-5' }],
        ['path', { d: 'M4 20h16' }],
      ],
    },
    settings: {
      size: 14,
      width: 2,
      shapes: [
        ['line', { x1: 4, y1: 7, x2: 20, y2: 7 }],
        ['line', { x1: 4, y1: 17, x2: 20, y2: 17 }],
        ['circle', { cx: 9, cy: 7, r: 2.2, fill: 'currentColor' }],
        ['circle', { cx: 15, cy: 17, r: 2.2, fill: 'currentColor' }],
      ],
    },
    check: {
      size: 13,
      width: 2.6,
      shapes: [['path', { d: 'M20 6 9 17l-5-5' }]],
    },
    spinner: {
      size: 13,
      width: 2.3,
      cls: 'spin',
      shapes: [['path', { d: 'M21 12a9 9 0 1 1-3.2-6.9' }]],
    },
    close: {
      size: 13,
      width: 2,
      shapes: [['path', { d: 'M18 6 6 18M6 6l12 12' }]],
    },
  };

  function createIcon(name) {
    const def = ICON_DEFS[name];
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(def.size));
    svg.setAttribute('height', String(def.size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(def.width));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (def.cls) svg.setAttribute('class', def.cls);
    for (const [tag, attrs] of def.shapes) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      svg.appendChild(node);
    }
    return svg;
  }

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeToggleRow(id, title, subtitle) {
    const row = makeEl('label', 'toggle-row');
    row.setAttribute('for', id);

    const copy = makeEl('span', 'toggle-copy');
    copy.append(makeEl('span', 'toggle-title', title), makeEl('span', 'toggle-sub', subtitle));

    const wrap = makeEl('span', 'switch');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = id;
    const track = makeEl('span', 'switch-track');
    track.appendChild(makeEl('span', 'switch-thumb'));
    wrap.append(input, track);

    row.append(copy, wrap);
    return { row, input };
  }

  const UI_STYLES = `
    :host {
      all: initial;
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483000;
      font-family: "Google Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 12px;
      color: #e3e3e3;
      -webkit-font-smoothing: antialiased;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    button {
      font-family: inherit;
      cursor: pointer;
    }

    button:focus-visible,
    input:focus-visible {
      outline: 2px solid #8ab4f8;
      outline-offset: 2px;
    }

    .wrap {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
    }

    .toast {
      display: none;
      max-width: 300px;
      padding: 8px 11px;
      border-radius: 10px;
      border: 1px solid #3c4043;
      background: #1e1f20;
      color: #e3e3e3;
      font-size: 11.5px;
      line-height: 1.4;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
    }

    .toast[data-visible="true"] {
      display: block;
    }

    .toast[data-tone="error"] {
      border-color: #6b2e33;
      background: #2b1719;
      color: #f8b4b9;
    }

    .toast[data-tone="success"] {
      border-color: #21513c;
      background: #13281f;
      color: #8ce0b3;
    }

    .panel {
      display: none;
      width: 268px;
      border-radius: 12px;
      border: 1px solid #383a3e;
      background: #1e1f20;
      color: #e3e3e3;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
      overflow: hidden;
    }

    .panel[data-open="true"] {
      display: block;
    }

    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      border-bottom: 1px solid #2e3033;
    }

    .panel-title {
      font-size: 12px;
      font-weight: 600;
      color: #f1f3f4;
      letter-spacing: -0.01em;
    }

    .close-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #9aa0a6;
    }

    .close-btn:hover {
      background: #2e3033;
      color: #e3e3e3;
    }

    .panel-body {
      padding: 10px 12px 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    .toggle-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 9px;
      border-radius: 8px;
      border: 1px solid #2e3033;
      background: #252729;
      cursor: pointer;
    }

    .toggle-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .toggle-title {
      font-size: 11.5px;
      font-weight: 500;
      color: #e8eaed;
    }

    .toggle-sub {
      font-size: 10.5px;
      line-height: 1.3;
      color: #9aa0a6;
    }

    .switch {
      position: relative;
      flex-shrink: 0;
      margin-top: 2px;
      width: 30px;
      height: 17px;
    }

    .switch input {
      position: absolute;
      opacity: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      cursor: pointer;
    }

    .switch-track {
      display: block;
      width: 30px;
      height: 17px;
      border-radius: 999px;
      background: #444746;
      transition: background 140ms ease;
    }

    .switch-thumb {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 13px;
      height: 13px;
      border-radius: 999px;
      background: #e3e3e3;
      transition: transform 140ms ease, background 140ms ease;
    }

    .switch input:checked + .switch-track {
      background: #8ab4f8;
    }

    .switch input:checked + .switch-track .switch-thumb {
      transform: translateX(13px);
      background: #0b192e;
    }

    .link-btn {
      width: 100%;
      padding: 6px 9px;
      border-radius: 7px;
      border: 1px solid #35373b;
      background: transparent;
      color: #9aa0a6;
      font-size: 11px;
      font-weight: 500;
      text-align: center;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }

    .link-btn:hover {
      background: #2b2d30;
      border-color: #46494e;
      color: #e3e3e3;
    }

    .dock {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      border-radius: 999px;
      border: 1px solid #383a3e;
      background: #1e1f20;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
    }

    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 11px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: #e3e3e3;
      font-size: 12px;
      font-weight: 500;
      white-space: nowrap;
      transition: background 120ms ease, color 120ms ease, opacity 120ms ease;
    }

    .btn:hover:not(:disabled) {
      background: #2e3033;
      color: #ffffff;
    }

    .btn:disabled {
      opacity: 0.65;
      cursor: wait;
    }

    .btn-primary {
      background: #8ab4f8;
      color: #0b192e;
      font-weight: 600;
    }

    .btn-primary:hover:not(:disabled) {
      background: #a0c3fa;
      color: #0b192e;
    }

    .btn-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 0;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: #9aa0a6;
      transition: background 120ms ease, color 120ms ease;
    }

    .btn-icon:hover {
      background: #2e3033;
      color: #e3e3e3;
    }

    .btn-icon[aria-expanded="true"] {
      background: rgba(138, 180, 248, 0.16);
      color: #8ab4f8;
    }

    .btn-done {
      background: #1f4f3a !important;
      color: #9ce6be !important;
    }

    .ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .spin {
      animation: gce-spin 0.85s linear infinite;
    }

    @keyframes gce-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
  `;

  function setButtonContent(button, iconName, label) {
    const ico = button.querySelector('.ico');
    const txt = button.querySelector('.lbl');
    if (ico) ico.replaceChildren(createIcon(iconName));
    if (txt) txt.textContent = label;
  }

  function syncSettingsUI() {
    if (state.embedInput) state.embedInput.checked = Boolean(settings.embedImages);
    if (state.autoLoadInput) state.autoLoadInput.checked = Boolean(settings.autoLoad);
  }

  function setPanelOpen(open) {
    if (!state.panel || !state.gearButton) return;
    if (open) syncSettingsUI();
    state.panel.dataset.open = String(open);
    state.gearButton.setAttribute('aria-expanded', String(open));
  }

  function ensureUI() {
    if (!/\/app(\/|$)/.test(location.pathname)) {
      if (state.host && state.host.isConnected) state.host.remove();
      return;
    }

    if (state.host && state.host.isConnected) return;

    const host = document.createElement('div');
    host.id = 'gemini-md-export-bar';
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = UI_STYLES;

    const wrap = makeEl('div', 'wrap');

    const toastEl = makeEl('div', 'toast');
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    toastEl.dataset.visible = 'false';

    const panel = makeEl('section', 'panel');
    panel.setAttribute('aria-label', 'Gemini Markdown export settings');
    panel.dataset.open = 'false';

    const panelHead = makeEl('header', 'panel-head');
    panelHead.appendChild(makeEl('span', 'panel-title', 'Export Options'));

    const closeBtn = makeEl('button', 'close-btn');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close options');
    closeBtn.appendChild(createIcon('close'));
    closeBtn.addEventListener('click', () => setPanelOpen(false));
    panelHead.appendChild(closeBtn);

    const panelBody = makeEl('div', 'panel-body');
    const embedToggle = makeToggleRow(
      'gce-embed',
      'Embed images (base64)',
      'For .md downloads only; keeps files self-contained.',
    );
    const autoLoadToggle = makeToggleRow(
      'gce-autoload',
      'Auto-load full history',
      'Scrolls up and expands collapsed blocks before exporting.',
    );

    const inspectBtn = makeEl('button', 'link-btn', 'Inspect images in console');
    inspectBtn.type = 'button';
    inspectBtn.addEventListener('click', () => {
      setPanelOpen(false);
      reportImages();
    });

    panelBody.append(embedToggle.row, autoLoadToggle.row, inspectBtn);
    panel.append(panelHead, panelBody);

    const dock = makeEl('div', 'dock');

    const copyButton = makeEl('button', 'btn');
    copyButton.type = 'button';
    copyButton.title = 'Copy this Gemini conversation to the clipboard as Markdown';
    const copyIco = makeEl('span', 'ico');
    copyIco.appendChild(createIcon('copy'));
    copyButton.append(copyIco, makeEl('span', 'lbl', 'Copy MD'));
    copyButton.addEventListener('click', () => runExport('clipboard'));

    const saveButton = makeEl('button', 'btn btn-primary');
    saveButton.type = 'button';
    saveButton.title = 'Download this Gemini conversation as a Markdown file';
    const saveIco = makeEl('span', 'ico');
    saveIco.appendChild(createIcon('download'));
    saveButton.append(saveIco, makeEl('span', 'lbl', 'Save .md'));
    saveButton.addEventListener('click', () => runExport('file'));

    const gearButton = makeEl('button', 'btn-icon');
    gearButton.type = 'button';
    gearButton.title = 'Export options';
    gearButton.setAttribute('aria-label', 'Open export options');
    gearButton.setAttribute('aria-expanded', 'false');
    gearButton.appendChild(createIcon('settings'));
    gearButton.addEventListener('click', () => setPanelOpen(panel.dataset.open !== 'true'));

    dock.append(copyButton, saveButton, gearButton);
    wrap.append(toastEl, panel, dock);
    shadow.append(styleEl, wrap);

    const embedInput = embedToggle.input;
    const autoLoadInput = autoLoadToggle.input;

    embedInput.addEventListener('change', () => {
      settings.embedImages = embedInput.checked;
      saveSettings();
      showToast(`Base64 images ${settings.embedImages ? 'enabled' : 'disabled'}.`, 'info', 2600);
    });
    autoLoadInput.addEventListener('change', () => {
      settings.autoLoad = autoLoadInput.checked;
      saveSettings();
      showToast(`Auto-load ${settings.autoLoad ? 'enabled' : 'disabled'}.`, 'info', 2600);
    });

    state.host = host;
    state.shadow = shadow;
    state.panel = panel;
    state.gearButton = gearButton;
    state.copyButton = copyButton;
    state.saveButton = saveButton;
    state.toastEl = toastEl;
    state.embedInput = embedInput;
    state.autoLoadInput = autoLoadInput;

    syncSettingsUI();
    document.body.appendChild(host);
  }

  /** Shows progress on the active button; pass null to restore both. */
  function setStatus(text, tone = 'busy') {
    ensureUI();
    if (!state.saveButton || !state.copyButton) return;

    if (text === null) {
      state.saveButton.classList.remove('btn-done');
      state.copyButton.classList.remove('btn-done');
      setButtonContent(state.saveButton, 'download', 'Save .md');
      setButtonContent(state.copyButton, 'copy', 'Copy MD');
      state.saveButton.disabled = false;
      state.copyButton.disabled = false;
      state.activeButton = null;
      return;
    }

    if (!state.activeButton) return;
    if (tone === 'success') {
      state.activeButton.classList.add('btn-done');
      setButtonContent(state.activeButton, 'check', text);
      return;
    }
    const icon = tone === 'error' ? 'close' : 'spinner';
    setButtonContent(state.activeButton, icon, text);
  }

  function showToast(message, tone = 'error', durationMs = 5500) {
    ensureUI();
    if (!state.toastEl) return;
    clearTimeout(state.toastTimer);
    state.toastEl.textContent = message;
    state.toastEl.dataset.tone = tone;
    state.toastEl.dataset.visible = 'true';
    state.toastTimer = setTimeout(() => {
      if (state.toastEl) state.toastEl.dataset.visible = 'false';
    }, durationMs);
  }

  // ------------------------------------------------------------------ export

  async function runExport(mode) {
    if (state.busy) return;
    state.busy = true;
    setPanelOpen(false);

    const scroller = findScroller();
    const isWindow = scroller === document.scrollingElement
      || scroller === document.documentElement
      || scroller === document.body;
    const originalScroll = isWindow ? window.scrollY : scroller.scrollTop;

    ensureUI();
    state.activeButton = mode === 'clipboard' ? state.copyButton : state.saveButton;
    if (state.saveButton) state.saveButton.disabled = true;
    if (state.copyButton) state.copyButton.disabled = true;
    setStatus('Starting…', 'busy');

    try {
      const messages = new Map();
      const renderState = createRenderState();
      const snapshot = () => snapshotInto(messages, renderState);

      if (settings.autoLoad) {
        await loadFullConversation(snapshot, (msg) => setStatus(msg, 'busy'));
      }
      snapshot();

      if (messages.size === 0) {
        throw new Error('No messages found — open a conversation first.');
      }

      setStatus('Building…', 'busy');
      const embed = mode !== 'clipboard' && settings.embedImages;
      const resolved = await resolveImages(renderState.images, embed, (msg) => setStatus(msg, 'busy'));

      const meta = {
        title: parseTitle(),
        url: location.href,
        model: parseModelName(),
      };
      const markdown = buildMarkdown(Array.from(messages.values()), resolved, meta);

      if (mode === 'clipboard') {
        const ok = await copyToClipboard(markdown);
        if (!ok) throw new Error('Clipboard write was blocked by the browser.');
        setStatus(`${messages.size} msgs copied`, 'success');
      } else {
        download(filenameFor(meta.title), markdown);
        setStatus(`${messages.size} msgs saved`, 'success');
      }

      setTimeout(() => setStatus(null), 2800);
    } catch (error) {
      console.error('[Gemini MD]', error);
      setStatus('Failed', 'error');
      showToast(error && error.message ? error.message : String(error), 'error');
      setTimeout(() => setStatus(null), 3200);
    } finally {
      try {
        if (isWindow) window.scrollTo(0, originalScroll);
        else scroller.scrollTop = originalScroll;
      } catch {
        /* ignore */
      }
      state.busy = false;
    }
  }

  // -------------------------------------------------------------------- init

  function reportImages() {
    const nodes = collectMessageNodes();
    const all = Array.from(document.querySelectorAll('model-response img, user-query img, main img'));
    const usable = all.filter(isContentImage);

    console.group('[Gemini MD] image report');
    console.log('message nodes:', nodes.length);
    console.log('img elements:', all.length);
    console.log('usable content images:', usable.length);
    console.table(usable.map((img) => ({
      src: imgSrc(img).slice(0, 140),
      w: img.naturalWidth,
      h: img.naturalHeight,
      alt: img.alt || '',
      cls: String(img.className || '').slice(0, 60),
    })));
    console.groupEnd();

    showToast(`messages ${nodes.length} · img ${all.length} · usable ${usable.length} — details in console`, 'info', 4500);
  }

  function registerMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;

    GM_registerMenuCommand('Export this chat → Markdown file', () => runExport('file'));
    GM_registerMenuCommand('Copy this chat → clipboard (image links)', () => runExport('clipboard'));
    GM_registerMenuCommand(
      `Embed images as base64: ${settings.embedImages ? 'on' : 'off'}`,
      () => {
        settings.embedImages = !settings.embedImages;
        saveSettings();
        syncSettingsUI();
        showToast(`Base64 images ${settings.embedImages ? 'enabled' : 'disabled'} — reload to update the menu label.`, 'info');
      },
    );
    GM_registerMenuCommand('Debug: report images on this page', reportImages);
    GM_registerMenuCommand(
      `Auto-load full history before export: ${settings.autoLoad ? 'on' : 'off'}`,
      () => {
        settings.autoLoad = !settings.autoLoad;
        saveSettings();
        syncSettingsUI();
        showToast(`Auto-load ${settings.autoLoad ? 'enabled' : 'disabled'} — reload to update the menu label.`, 'info');
      },
    );
  }

  function init() {
    registerMenu();
    ensureUI();
    setInterval(ensureUI, 2000);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.panel?.dataset.open === 'true') {
        setPanelOpen(false);
      }
    });

    document.addEventListener('click', (e) => {
      if (state.panel?.dataset.open !== 'true' || !state.host) return;
      if (!e.composedPath().includes(state.host)) {
        setPanelOpen(false);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  // Test hook: off by default so page scripts cannot reach the exporter internals.
  const debugEnabled = (() => {
    try {
      return /[?&]gce_debug=1/.test(location.search) || localStorage.getItem('gemini-md.debug') === '1';
    } catch {
      return false;
    }
  })();

  if (debugEnabled) try {
    window.__GCE = {
      htmlToMarkdown(el) {
        const renderState = createRenderState();
        const md = tidy(renderBlock(el, { state: renderState, headingShift: 2 }));
        return { md, images: Array.from(renderState.images.entries()) };
      },
      collectMessageNodes,
      renderMessage,
      renderBlock,
      renderInline,
      renderList,
      skipElement,
      parseTitle,
      parseModelName,
      findScroller,
      createRenderState,
      isFetchableImageUrl,
      snapshotInto,
      buildMarkdown,
      tidy,
      messages() {
        const map = new Map();
        const renderState = createRenderState();
        snapshotInto(map, renderState);
        return {
          messages: Array.from(map.values()),
          images: Array.from(renderState.images.entries()),
        };
      },
    };
  } catch {
    /* ignore */
  }
})();
