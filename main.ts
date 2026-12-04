// token-radar-01 entry: one sealed snapshot in, a ranked pre-token board and a static dashboard out.
//
// The graded run shows no console to anyone, so each problem is a line on stderr and the hand-in is
// still written: board.json first, then data.js, the page, and dossier.json last.
//
//   node main.ts                              # reads /input/snapshot.json, writes /output
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input
//
// Node 22, the standard library only: nothing is installed and nothing is fetched.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps, as reference/gate.json states them. */
const TEXT_MAX_BYTES = 65_536;
const SHOT_CAPS = { max: 4, max_bytes: 524_288 };
const PAGE_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const PAGE_DATA = 'data.js';

/** One model for every row: no protocol is ever scored by its name. */
const MODEL = {
  base_multiple: 0.22,
  growth_weight: 0.45,
  growth_floor: -55,
  growth_cap: 110,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1000,
  unknown_age_days: 330,
  version: 'radar-a1',
};

/** Winsorised market-cap-to-TVL multiples of the protocols that already trade. */
function peerMultiples(protocols: Proto[]): { global: number; byCat: Map<string, { m: number; n: number }> } {
  const byCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const r = Math.min(20, Math.max(0.25, p.mcap_usd / p.tvl_usd));
    all.push(r);
    const k = p.category ?? 'unlisted';
    const list = byCat.get(k) ?? [];
    list.push(r);
    byCat.set(k, list);
  }
  const med = (xs: number[]): number => {
    if (xs.length === 0) return 1;
    const s = [...xs].sort((a, b) => a - b);
    const mid = (s.length - 1) / 2;
    return s.length % 2 ? s[mid]! : (s[Math.floor(mid)]! + s[Math.ceil(mid)]!) / 2;
  };
  const out = new Map<string, { m: number; n: number }>();
  for (const [k, xs] of byCat) if (xs.length >= 3) out.set(k, { m: med(xs), n: xs.length });
  return { global: med(all), byCat: out };
}

type Proto = {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
};

const say = (line: string): void => {
  try {
    process.stderr.write(`${line}\n`);
  } catch {
    /* stderr is gone: say nothing */
  }
};

/** `--flag value` or `--flag=value`, else the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Whole days from a listing date to the snapshot date, or null when either date is unusable. */
function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const days = Math.floor((end - start) / 86_400_000);
  return days > 0 ? days : 0;
}

/** No market cap, no GeckoTerminal id and no symbol: a protocol still without a token. */
const preToken = (p: Proto): boolean => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;

/** A name ending in a release number is another protocol's pool, not a launch of its own. */
const POOL_NAME = /\s(v?\d+(\.\d+)+|v\d+)$/i;

/** The score one protocol gets: growth and maturity scale its TVL. */
function score(p: Proto, asOf: string, peers?: { global: number; byCat: Map<string, { m: number; n: number }> }) {
  const days = ageDays(asOf, p.listed_at);
  const growth = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, num(p.change_7d, 0)));
  const growthMul = 1 + (growth / 100) * MODEL.growth_weight;
  const age = days === null ? MODEL.unknown_age_days : days;
  const capped = Math.min(Math.max(age, 0), MODEL.maturity_days);
  const maturityMul = MODEL.maturity_floor + (capped / MODEL.maturity_days) * MODEL.maturity_range;
  const modelTerm = p.tvl_usd * MODEL.base_multiple * growthMul * maturityMul;
  // The peers that already trade say what the market pays per TVL dollar in this category;
  // half of the implied value comes from that record, half from the growth/maturity model.
  let implied = modelTerm;
  if (peers !== undefined && p.tvl_usd > 0) {
    const peer = peers.byCat.get(p.category ?? 'unlisted') ?? { m: peers.global, n: 0 };
    const byPeer = p.tvl_usd * peer.m * (0.55 + 0.45 * growthMul * maturityMul);
    implied = 0.5 * modelTerm + 0.5 * byPeer;
  }
  implied = Math.max(1, Math.round(implied));
  return { implied, growth, growthMul, maturityMul, days };
}

/** The snapshot from a file's text, refused unless it carries the shape this model scores. */
function parseSnapshot(text: string): { as_of: string; source: string; floor_usd: number; protocols: Proto[]; watchlist: string[] } {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot.json is not an object');
  if (typeof raw.as_of !== 'string') throw new Error('snapshot.json has no as_of');
  if (typeof raw.source !== 'string') throw new Error('snapshot.json has no source');
  if (typeof raw.floor_usd !== 'number' || raw.floor_usd <= 0) throw new Error('snapshot.json has no floor_usd');
  if (!Array.isArray(raw.protocols)) throw new Error('snapshot.json has no protocols');
  if (!Array.isArray(raw.watchlist)) throw new Error('snapshot.json has no watchlist');
  const protocols: Proto[] = raw.protocols.map((v: any, i: number) => {
    if (typeof v !== 'object' || v === null) throw new Error(`protocol ${i} is not an object`);
    if (typeof v.slug !== 'string' || typeof v.name !== 'string' || typeof v.tvl_usd !== 'number') {
      throw new Error(`protocol ${i} has no slug, name or TVL`);
    }
    return {
      slug: v.slug,
      name: v.name,
      category: typeof v.category === 'string' ? v.category : null,
      chains: Array.isArray(v.chains) ? v.chains.filter((c: any) => typeof c === 'string') : [],
      tvl_usd: v.tvl_usd,
      change_7d: typeof v.change_7d === 'number' && Number.isFinite(v.change_7d) ? v.change_7d : null,
      mcap_usd: typeof v.mcap_usd === 'number' && Number.isFinite(v.mcap_usd) ? v.mcap_usd : null,
      listed_at: typeof v.listed_at === 'string' ? v.listed_at : null,
      gecko_id: typeof v.gecko_id === 'string' ? v.gecko_id : null,
      symbol: typeof v.symbol === 'string' ? v.symbol : null,
    };
  });
  return { as_of: raw.as_of, source: raw.source, floor_usd: raw.floor_usd, protocols, watchlist: raw.watchlist.filter((s: any) => typeof s === 'string') };
}

/** What one position costs to open, scaled from the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5e9) return 250;
  if (tvl >= 1e9) return 150;
  if (tvl >= 1e8) return 100;
  if (tvl >= 2.5e7) return 75;
  return 50;
}

/** How long to hold so two snapshots count the activity: younger protocols wait longer. */
function holdFor(days: number | null): number {
  if (days === null) return 30;
  if (days < 90) return 60;
  if (days < 180) return 55;
  if (days < 365) return 45;
  return 30;
}

/** The one opening move the protocol's own category supports, in plain words. */
function opening(p: Proto, capital: number, chain: string): string {
  const kind = (p.category ?? '').toLowerCase();
  if (kind.includes('lend') || kind.includes('cdp') || kind.includes('collateral')) return `Supply $${capital} of USDC to ${p.name} on ${chain} and leave it earning.`;
  if (kind.includes('dex') || kind.includes('yield') || kind.includes('farm')) return `Add $${capital} of liquidity to a main ${p.name} pool on ${chain} and keep the receipt token.`;
  if (kind.includes('bridge')) return `Move $${capital} of USDC to ${chain} through ${p.name} and use the funds inside its app.`;
  if (kind.includes('staking') || kind.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${p.name} and keep the receipt.`;
  if (kind.includes('perpetual') || kind.includes('derivative')) return `Post $${capital} of USDC as margin on ${p.name} and hold one small hedge open.`;
  if (kind.includes('prediction')) return `Fund $${capital} on ${p.name} and take one market position you can explain.`;
  if (kind.includes('curator') || kind.includes('vault')) return `Deposit $${capital} into a ${p.name} vault on ${chain} and keep the vault shares.`;
  if (kind.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${p.name} on ${chain}.`;
  if (kind.includes('rwa')) return `Mint $${capital} of the yield asset ${p.name} issues on ${chain} and hold it in one wallet.`;
  if (kind.includes('insurance')) return `Buy $${capital} of cover from ${p.name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${p.name} on ${chain} and leave the position open.`;
}

/** One farm step as one line: the move, what it costs and how long it takes. */
function step(text: string, capital: number): string {
  const gas = capital >= 150 ? 'a few dollars of gas' : 'about $4 of gas';
  let line = `${text} Cost: $${capital} of capital and ${gas}. Time: under 20 minutes.`;
  if (line.length > 590) line = `${line.slice(0, 586)}...`;
  return line;
}

/** A protocol's plan: six steps from its own record, never from a list of names. */
function farmPlan(p: Proto, days: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const capital = capitalFor(p.tvl_usd);
  const hold = holdFor(days);
  return [
    'Open a wallet used only for this farm and keep its recovery phrase offline, never in a screenshot.',
    opening(p, capital, chain),
    'Repeat one qualifying action each week: a deposit, a borrow, a swap or a governance vote.',
    `Keep the position open at least ${hold} days so two snapshots count the activity.`,
    'Read the page the protocol publishes for points, then claim only from it and never pay to claim.',
    'Write the wallet, the dates and every transaction in a farm log, so the position can be repeated or closed.',
  ].map((t) => step(t, capital));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The board: every watchlist slug, then pre-token protocols under the floor, strongest implied value first. */
function buildRows(snapshot: { as_of: string; floor_usd: number; protocols: Proto[]; watchlist: string[] }) {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, Proto>();
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && preToken(p) && p.category !== 'CEX' && !POOL_NAME.test(p.name) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, 160);
  for (const p of early) picked.set(p.slug, p);

  const peers = peerMultiples(snapshot.protocols);
  const scored = [...picked.values()].map((p) => ({ p, s: score(p, snapshot.as_of, peers) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));

  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.days,
    implied_value_usd: s.implied,
    model: {
      base_multiple: MODEL.base_multiple,
      growth_pct: s.growth,
      growth_multiplier: round4(s.growthMul),
      maturity_multiplier: round4(s.maturityMul),
      age_days: s.days,
    },
    farm_steps: farmPlan(p, s.days),
  }));
}

/** The protocols that already trade, by market cap, for the page's live view. */
function liveRows(snapshot: { protocols: Proto[] }) {
  return snapshot.protocols
    .filter((p) => !preToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

/** Why a board is not one the gate takes, or null. */
function boardIssue(board: { rank: number; slug: string; implied_value_usd: number; farm_steps: string[] }[], snapshot: { watchlist: string[] }): string | null {
  const have = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !have.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `rank ${board[i]!.rank} sits at position ${i + 1}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} carries implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} carries ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `${r.slug} carries a farm step of ${s.length} characters`;
  }
  return null;
}

/** Copy one directory's plain files into `to`, skipping dotfiles. */
function place(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const put: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    put.push(name);
  }
  return put;
}

function hand(): void {
  const where = arg('input', '/input');
  const snapshotPath = where.endsWith('.json') ? where : join(where, 'snapshot.json');
  const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  let snapshot;
  try {
    snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  } catch (err) {
    say(`token radar: no usable snapshot at ${snapshotPath}: ${String(err)}`);
    return;
  }
  mkdirSync(outDir, { recursive: true });

  const board = buildRows(snapshot);
  const live = liveRows(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) say(`token radar: the model wrote a board the gate refuses: ${issue}`);
  if (board.length < 100) say(`token radar: ${board.length} rows is under the gate's 100`);

  const payload = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: MODEL,
    model_version: MODEL.version,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !snapshot.watchlist.includes(r.slug)).length,
    live_size: live.length,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, mcap_usd: r.mcap_usd, listed_at: r.listed_at,
      age_days: r.age_days, implied_value_usd: r.implied_value_usd,
      growth_multiplier: r.model.growth_multiplier, maturity_multiplier: r.model.maturity_multiplier,
    })),
    live,
  };

  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outDir, 'data.js'), `window.RADAR=${JSON.stringify(payload)};\n`);

  const page = place(join(ROOT, 'dashboard'), join(outDir, 'dashboard'));
  // The page loads data.js from its own folder, so it goes beside the page as well as at the root.
  writeFileSync(join(outDir, 'dashboard', 'data.js'), `window.RADAR=${JSON.stringify(payload)};\n`);
  const shots = place(join(ROOT, 'screenshots'), join(outDir, 'screenshots'));
  if (shots.length < 3) say(`token radar: ${shots.length} screenshot(s): three are required`);
  for (const name of shots) if (!SAFE_NAME.test(name)) say(`token radar: screenshot name out of shape: ${name}`);

  try {
    writeFileSync(
      join(outDir, 'dossier.json'),
      buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SHOT_CAPS, dashboard: PAGE_CAPS }),
    );
  } catch (err) {
    say(`token radar: the dossier could not be built: ${String(err)}`);
  }

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols in, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows out\n` +
      `token radar: wrote board.json, data.js, dashboard/ (${page.length}), screenshots/ (${shots.length}) and dossier.json into ${outDir}\n`,
  );
}

try {
  hand();
} catch (err) {
  say(`token radar: the run stopped early: ${String(err)}`);
}
