# Third-Party Open-Source Notices

Tedcub is built on top of outstanding open-source projects. We gratefully acknowledge their authors and comply with their respective licenses:

| Component | License | Role in Tedcub | Project |
| :--- | :--- | :--- | :--- |
| `@earendil-works/pi-ai` & `@earendil-works/pi-agent-core` | MIT | Agent runtime & tool-calling core | https://github.com/earendil-works/pi |
| `SOP.md` (`sop-md`) | MIT | Procedural memory, workspace graph & trails protocol | https://github.com/hooosberg/SOP.md |
| `@dicebear/core` | MIT | Deterministic avatar SVG engine | https://github.com/dicebear/dicebear |
| `@dicebear/pixel-art` | CC0 1.0 | Pixel-art partner avatar collection | https://www.dicebear.com/styles/pixel-art/ |
| `Hono` & `@hono/node-server` | MIT | Local HTTP/SSE core server | https://hono.dev |
| `React` & `React DOM` | MIT | Web UI rendering runtime | https://react.dev |
| `Radix UI Primitives` | MIT | Accessible dialogs, tabs & context menus | https://www.radix-ui.com |
| `Tailwind CSS` | MIT | Utility-first CSS framework | https://tailwindcss.com |
| `Lucide Icons` | ISC | Vector icon library | https://lucide.dev |
| `@dnd-kit/core` | MIT | Drag-and-drop interaction primitives | https://dndkit.com |
| `highlight.js` | BSD-3-Clause | Code syntax highlighting | https://highlightjs.org |
| `react-markdown` / `remark-gfm` / `rehype-highlight` | MIT | Markdown rendering pipeline | https://github.com/remarkjs/react-markdown |
| `docx-preview` | MIT | Local Word (.docx) artifact preview | https://github.com/VolodymyrBaydalka/docxjs |
| `pdfjs-dist` | Apache-2.0 | Adaptive-width local PDF artifact preview | https://mozilla.github.io/pdf.js/ |
| `SheetJS (xlsx)` | Apache-2.0 | Local spreadsheet (.xlsx/.csv) preview | https://sheetjs.com |
| `Sonner` | MIT | Lightweight toast notifications | https://sonner.emilkowal.ski |
| `typebox` | MIT | JSON Schema / TypeScript tool parameter typing | https://github.com/sinclairzx81/typebox |
| `Vite` & `TypeScript` | MIT / Apache-2.0 | Build toolchain & static typing | https://vite.dev |
| `Microsoft.Web.WebView2` | Microsoft WebView2 SDK License | Native Windows WebView2 desktop shell host (`shells/windows`) | https://developer.microsoft.com/microsoft-edge/webview2/ |
| Built-in Sound Effects | CC0 1.0 / Royalty-Free | Notification chimes & instrument icons (`public/sounds/LICENSES.md`) | https://freesound.org |

> External MCP tools (such as browser automation or desktop GUI automation servers) are **not** vendored in this repository; users configure them externally on demand via Tedcub's AI Setup Prompt.
