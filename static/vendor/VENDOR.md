# Vendored JS libraries

Prebuilt files, committed to the repo, loaded via plain `<script>` tags — no
npm, no bundler (see CLAUDE.md's client-side architecture section). No `npm
audit` exists for these, so bumping versions or checking for known
vulnerabilities is a manual chore; revisit periodically, especially DOMPurify
(sanitizer bypasses are found and patched a few times a year).

| File | Version | Source | Fetched |
|---|---|---|---|
| `lit-html/lit-html.js` | 3.3.3 | https://cdn.jsdelivr.net/npm/lit-html@3.3.3/lit-html.js | 2026-07-25 |
| `lit-html/directive.js` | 3.3.3 | https://cdn.jsdelivr.net/npm/lit-html@3.3.3/directive.js | 2026-07-25 |
| `lit-html/directive-helpers.js` | 3.3.3 | https://cdn.jsdelivr.net/npm/lit-html@3.3.3/directive-helpers.js | 2026-07-26 |
| `lit-html/directives/unsafe-html.js` | 3.3.3 | https://cdn.jsdelivr.net/npm/lit-html@3.3.3/directives/unsafe-html.js | 2026-07-25 |
| `lit-html/directives/repeat.js` | 3.3.3 | https://cdn.jsdelivr.net/npm/lit-html@3.3.3/directives/repeat.js | 2026-07-26 |
| `markdown-it-14.3.0.min.js` | 14.3.0 | https://cdn.jsdelivr.net/npm/markdown-it@14.3.0/dist/markdown-it.min.js | 2026-07-25 |
| `purify-3.4.12.min.js` | 3.4.12 | https://cdn.jsdelivr.net/npm/dompurify@3.4.12/dist/purify.min.js | 2026-07-25 |

## SHA-256

```
b878e7f95dec8a9b6e9b217faca6b6a11bad82ebc44c0caa77419ed83edd81f2  lit-html/lit-html.js
3344c4f41c69cd0701d3937e8f9ef90bd845614bf6456d0b8314b7c51d415b9d  lit-html/directive.js
f7fb1154b8f72ed2cc08b05eaeed71c99270e9ad2d48620ed24688a1af4c2b62  lit-html/directive-helpers.js
282cc3c937bdf11c99af4180ae7e7fd0a349621d9bf8cb2200a3883c810e9eec  lit-html/directives/unsafe-html.js
083140026ecd8665fedd15b17769f9d516252a9f1502f1e91e6967686ee82626  lit-html/directives/repeat.js
70fe17bd06c7fa819f03a1ed10957904318103624198845dc893b309bf495e28  markdown-it-14.3.0.min.js
c45ba939765574f96cbf35ee9b6d89f73756a17921814425e74b82f7c54603ce  purify-3.4.12.min.js
```

## Notes

- **lit-html**: vendored as the *real npm package files*, not a jsdelivr
  `+esm` bundle. Each `+esm` bundle inlines its own private copy of lit's
  internals, so a directive built against one bundle's copy fails an
  `instanceof` check against another bundle's `render` — a subtle, silent
  breakage. The real package files use relative import specifiers
  (`from "../lit-html.js"`), which browsers resolve natively as ES modules —
  so this is one shared copy, no bundler, and directory layout matters:
  don't flatten `directives/unsafe-html.js` out of its subdirectory.
- **markdown-it**: UMD build, attaches `window.markdownit`. This is the
  original JS library that Python's `markdown-it-py` was ported *from*, so
  the CommonMark ruleset and the `breaks`/`html` options used by
  `wikitext.py` match closely.
- **DOMPurify**: UMD build, attaches `window.DOMPurify`. Its default
  allowlist is materially more permissive than nh3/ammonia's (permits
  `class`, `id`, `style`, forms, SVG, MathML by default) — `static/js/
  wikitext.js` configures it explicitly rather than relying on defaults; see
  that file for the rationale.

## Audit & update cadence

Re-audit **quarterly** (and immediately on any DOMPurify sanitizer-bypass CVE):

```bash
python3 scripts/check_vendor.py --check-upstream
```

When bumping a vendored file:
1. Download the new build from jsDelivr (preserving directory structure for `lit-html`).
2. Update `<script src="...">` references in `templates/base.html` and `tests/js/runner.html` (if the filename changed).
3. Update the version table and SHA-256 block above, then verify with `python3 scripts/check_vendor.py` and run `pytest` (including `tests/test_js.py`).

### Audit log

- **2026-12-10**: Verified all 7 local SHA-256 checksums match. Upstream npm versions noted: `dompurify` `3.5.1` (vendored `3.4.12`), `markdown-it` `15.0.3` (vendored `14.3.0`).
