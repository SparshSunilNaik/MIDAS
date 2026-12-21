# Third-party notices

MIDAS bundles or depends on the following third-party software. Each component remains under its own license. Versions are those pinned in `package-lock.json` at the time of writing.

## Runtime dependencies

| Package | Version | License | Use |
|---|---|---|---|
| hono | 5.0.4 | MIT | HTTP framework |
| @hono/node-server | 2.1.13 | MIT | Node adapter and static files |
| zod | 4.6.7 | MIT | Input validation |
| papaparse | 5.7.2 | MIT | CSV parsing |
| @modelcontextprotocol/sdk | 1.32.3 | MIT | MCP server |
| react | 19.3.1 | MIT | Web UI |
| react-dom | 19.3.1 | MIT | Web UI |

## Fonts (bundled into the web build)

| Package | Version | License | Typeface and copyright holder |
|---|---|---|---|
| @fontsource/instrument-serif | 5.3.1 | SIL Open Font License 1.1 | Instrument Serif — Copyright 2022 The Instrument Serif Project Authors (github.com/Instrument/instrument-serif) |
| @fontsource-variable/geist | 5.3.1 | SIL Open Font License 1.1 | Geist — Copyright 2024 The Geist Project Authors (github.com/vercel/geist-font) |
| @fontsource-variable/geist-mono | 5.3.1 | SIL Open Font License 1.1 | Geist Mono — Copyright 2024 The Geist Project Authors (github.com/vercel/geist-font) |

The SIL Open Font License 1.1 permits use, bundling and redistribution of the fonts with software, provided the fonts are not sold by themselves and the license is retained. The full license text ships in each package under `node_modules/<package>/LICENSE`.

## Development tools (not shipped)

TypeScript, Vite, @vitejs/plugin-react, Vitest, fast-check, Playwright, Biome and the `@types/*` packages are used only to build and test. Their licenses are in their packages under `node_modules`.

## Artwork

All pixel art (buildings, agents, parcels, skyline, logo glyph, favicon) is original to MIDAS. It is drawn by code in `web/src/city/` and `web/public/favicon.svg`. No third-party sprites, images or asset packs are used.

## MIDAS itself

**This repository has no license file.** The source code is publicly *visible*, but visibility does not grant permission to copy, modify or redistribute it. All rights are reserved by the repository owner unless and until they add a license.
