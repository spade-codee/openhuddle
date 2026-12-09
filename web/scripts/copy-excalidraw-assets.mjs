// Self-host Excalidraw's fonts (otherwise it fetches them from a public CDN).
// Runs before `npm run dev` / `npm run build`; output is git-ignored.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
  path.resolve(here, '../node_modules/@excalidraw/excalidraw/dist/prod/fonts'),
  path.resolve(here, '../../node_modules/@excalidraw/excalidraw/dist/prod/fonts'),
];
const src = candidates.find((p) => existsSync(p));
const dest = path.resolve(here, '../public/excalidraw-assets/fonts');
if (!src) {
  console.warn('[excalidraw] fonts not found; the whiteboard will fall back to the CDN');
  process.exit(0);
}
if (!existsSync(dest)) {
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
  console.log('[excalidraw] fonts copied to public/excalidraw-assets');
}
