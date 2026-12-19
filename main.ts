// Kestrel Post hand-in program (Node standard library only).
//
// The game lives beside this file as plain static files in game/ — a canvas
// flight game with no build step, no library and no network request — and its
// screenshots in screenshots/. Running this copies both folders to the output
// directory (/output in the grader, MAKEFUN_OUTPUT_DIR elsewhere) and writes
// dossier.json there using the kit's vendored buildDossier, under the same
// caps the scorer applies. A screenshot stored as <name>.jpg.b64 is decoded
// to <name>.jpg on the way, so the repository can carry pictures as text.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });

const shotsOut = join(out, 'screenshots');
mkdirSync(shotsOut, { recursive: true });
const shotsIn = join(here, 'screenshots');
if (existsSync(shotsIn)) {
  cpSync(shotsIn, shotsOut, { recursive: true });
  // Decode any base64-carried screenshots and drop the text copies, leaving
  // only real images for the dossier to read.
  for (const name of readdirSync(shotsOut)) {
    if (!name.endsWith('.jpg.b64')) continue;
    const encoded = readFileSync(join(shotsOut, name), 'utf8').replace(/\s+/g, '');
    writeFileSync(join(shotsOut, name.slice(0, -'.b64'.length)), Buffer.from(encoded, 'base64'));
    rmSync(join(shotsOut, name));
  }
}

try {
  const dossier = buildDossier(out, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(out, 'dossier.json'), dossier);
  console.log(`Kestrel Post handed in: game/, screenshots/ and dossier.json (${dossier.length} bytes) in ${out}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: dossier refused — ${err.message}`);
    console.error('Check screenshot count/size (max 4, each at most 256 KiB) and that game/index.html exists.');
    process.exitCode = 1;
  } else {
    throw err;
  }
}
