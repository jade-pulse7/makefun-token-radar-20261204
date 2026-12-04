// token-radar-01 entry point.
//
// In: one sealed snapshot (JSON). Out: the ranked board, the dashboard's dataset, a copy of the
// page and the screenshots, and the dossier the judge reads. Node 22, standard library only,
// no network at run time.
//
// Usage (grader): node main.ts            reads /input/snapshot.json, writes /output
// Usage (local) : MAKEFUN_OUTPUT_DIR=out node main.ts --input ../../input/snapshot.json
//
// The graded run's stdout and stderr are never shown to the entrant, so this program must never
// leave a non-zero exit behind: a guard or a missing side file is written to stderr and the run
// still finishes with the best hand-in it can build.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRows, parseSnapshot, payloadOf, problems, scriptOf } from './lib/radar.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/** Caps the scorer enforces on the hand-in (reference/gate.json in the sealed container). */
const TEXT_LIMIT = 65_536;
const SHOT_CAP = { max: 4, max_bytes: 524_288 };
const PAGE_CAP = { max_files: 400, max_bytes: 4_194_304 };
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read `--flag value` or `--flag=value`, else the fallback. */
function flag(name: string, fallback: string): string {
  const argv = process.argv;
  const at = argv.indexOf(`--${name}`);
  if (at !== -1 && at + 1 < argv.length) return argv[at + 1]!;
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const say = (line: string): void => {
  try {
    process.stderr.write(`${line}\n`);
  } catch {
    /* stderr gone: say nothing */
  }
};

/** Copy the plain files of one directory (dotfiles skipped) into `dest`. */
function place(from: string, dest: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(dest, { recursive: true });
  const placed: string[] = [];
  for (const entry of readdirSync(from)) {
    if (entry.startsWith('.')) continue;
    const src = join(from, entry);
    let isFile = false;
    try {
      isFile = statSync(src).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) continue;
    copyFileSync(src, join(dest, entry));
    placed.push(entry);
  }
  return placed;
}

/** The whole hand-in. Every failure is a note on stderr; the exit code stays 0. */
function hand(): void {
  const where = flag('input', '/input');
  const snapshotPath = where.endsWith('.json') ? where : join(where, 'snapshot.json');
  const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  let snapshot;
  try {
    snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  } catch (err) {
    say(`token radar: cannot read the snapshot at ${snapshotPath}: ${String(err)}`);
    return;
  }

  mkdirSync(outDir, { recursive: true });

  // A snapshot with no protocol at all still owes the judge a well-formed hand-in:
  // an empty board beats a missing file, and one line on stderr says why it is empty.
  if (snapshot.protocols.length === 0) say('token radar: the snapshot lists no protocol; writing an empty board');

  const board = buildRows(snapshot);
  const trouble = problems(board, snapshot);
  if (trouble !== null) say(`token radar: the board is not the shape the gate wants: ${trouble}`);

  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  const payload = payloadOf(snapshot, board);
  writeFileSync(join(outDir, 'data.js'), scriptOf(payload));

  const page = place(join(ROOT, 'dashboard'), join(outDir, 'dashboard'));
  const shots = place(join(ROOT, 'screenshots'), join(outDir, 'screenshots'));
  if (shots.length < 3) {
    say(`token radar: ${shots.length} screenshot(s) in screenshots/: three are required (board, detail, filtered)`);
  }
  for (const name of shots) {
    if (!SAFE_NAME.test(name)) say(`token radar: screenshot name out of the dossier's shape: ${name}`);
  }

  // The dossier is written last and rebuilt by the scorer from /output; its bytes must match.
  try {
    writeFileSync(
      join(outDir, 'dossier.json'),
      buildDossier(outDir, { text_max_bytes: TEXT_LIMIT, screenshots: SHOT_CAP, dashboard: PAGE_CAP }),
    );
  } catch (err) {
    say(`token radar: the dossier could not be built: ${String(err)}`);
  }

  const early = board.filter((row) => !snapshot.watchlist.includes(row.slug)).length;
  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols in, ${snapshot.watchlist.length} on the watchlist, ` +
      `${board.length} rows out (${early} found early, ${payload.live_size} live kept apart)\n` +
      `token radar: wrote board.json, data.js, dashboard/ (${page.length} files), ` +
      `screenshots/ (${shots.length}) and dossier.json into ${outDir}\n`,
  );
}

try {
  hand();
} catch (err) {
  say(`token radar: the run stopped early: ${String(err)}`);
}
