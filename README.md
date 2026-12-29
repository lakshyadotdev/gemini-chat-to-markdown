# Gemini Chat → Markdown

A userscript that exports a Google Gemini conversation to a single clean Markdown file — preserving code blocks, tables, nested lists, inline/display math, and images (with optional base64 embedding).

[![Install Userscript](https://img.shields.io/badge/Install-Userscript-2563eb?style=flat-square&logo=tampermonkey&logoColor=white)](https://github.com/lakshyadotdev/gemini-chat-to-markdown/raw/main/gemini-chat-to-markdown.user.js)
[![Version](https://img.shields.io/badge/version-1.0.0-262626?style=flat-square)](gemini-chat-to-markdown.user.js)
[![License](https://img.shields.io/badge/license-MIT-262626?style=flat-square)](LICENSE)

## Features

- **Copy or download** — One-click **Copy MD** (clipboard with image links) or **Save .md** (downloadable file with YAML frontmatter).
- **Rich Markdown fidelity** — Preserves fenced code blocks with language detection, GFM tables, nested lists, blockquotes, links (unwrapping Google redirects), bold/italic/strikethrough runs across math spans, and LaTeX math (`$...$` / `$$...$$`).
- **Auto-load long threads** — Scrolls through virtualized conversation history and expands collapsed sections before building the snapshot, then restores your scroll position.
- **Images with strict host allowlist** — Keeps image links by default, or embeds images as compressed WebP/JPEG data URLs on `.md` download. Only contacts Gemini / Google image CDN origins (`gemini.google.com`, `*.googleusercontent.com`, `*.gstatic.com`, `*.ggpht.com`).
- **Shadow DOM isolated UI** — Compact Gemini-dark floating dock with an inline options popover (no need to dig into the extension menu) and toast feedback.
- **Clean output** — Strips Gemini UI chrome, action bars, thinking steps, citations, and copy buttons.

## Installation

### Option 1: One-click install (recommended)

1. Install a userscript manager:
   - **Chrome / Edge / Brave / Arc:** [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/)
   - **Firefox:** [Violentmonkey](https://violentmonkey.github.io/) or [Tampermonkey](https://www.tampermonkey.net/)
   - **Safari:** [Userscripts](https://apps.apple.com/app/userscripts/id1463298887)
2. Click [**Install gemini-chat-to-markdown.user.js**](https://github.com/lakshyadotdev/gemini-chat-to-markdown/raw/main/gemini-chat-to-markdown.user.js) — your userscript manager should prompt to install it.
   > **Opens as plain text instead?** In Chrome / Brave / Edge, make sure **Allow User Scripts** (or **Developer mode** + site access on all sites) is enabled for your userscript extension — or copy the raw URL below and paste it into **Tampermonkey Dashboard → Utilities → Install from URL**:
   > ```text
   > https://raw.githubusercontent.com/lakshyadotdev/gemini-chat-to-markdown/main/gemini-chat-to-markdown.user.js
   > ```
3. Open any conversation on `https://gemini.google.com/app/...` and look for the compact dock in the bottom-right corner.

### Option 2: Manual install

1. Open your userscript manager dashboard and create a new script.
2. Replace its contents with [`gemini-chat-to-markdown.user.js`](gemini-chat-to-markdown.user.js).
3. Save and reload `https://gemini.google.com`.

## Usage

- **Copy MD** — Copies the current chat as Markdown with external image links.
- **Save .md** — Downloads `YYYY-MM-DD <chat title>.md` with YAML frontmatter (`title`, `source`, `exported`, `messages`, `model`).
- **Options button (sliders icon)** — Toggle:
  - **Embed images (base64)** — Off by default; applies to **Save .md** downloads (capped at 10 MB total / 80 images, resized to max 1024 px side).
  - **Auto-load full history** — On by default; scrolls the chat scroller to capture older virtualized turns.
  - **Inspect images in console** — Prints a table of detected content images for debugging.

All options are also available from the userscript extension menu.

## Privacy & Permissions

The script runs only on `https://gemini.google.com/*` and never sends conversations to any third-party server.

| Grant / Connect | Purpose |
| :--- | :--- |
| `GM_getValue` / `GM_setValue` | Persist toggle preferences (`embedImages`, `autoLoad`) |
| `GM_setClipboard` | Clipboard fallback if `navigator.clipboard` is blocked |
| `GM_registerMenuCommand` | Expose export/toggle/debug actions in the extension menu |
| `GM_xmlhttpRequest` + `@connect` | Fetch image bytes for optional base64 embedding, restricted to Google/Gemini image hosts |

## License

[MIT](LICENSE) — Not affiliated with or endorsed by Google.
