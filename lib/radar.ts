// Token Radar scoring core.
//
// One sealed snapshot goes in; a ranked board, a dashboard dataset and a gate self-check come out.
// The arithmetic is the house model's and is stated on the dashboard page. No protocol is special-cased:
// the same function scores every row.
//
//   base      = tvl_usd * base_multiple
//   growth    = clamp(change_7d, growth_floor, growth_cap) per cent
//   growthMul = 1 + growth / 100 * growth_weight
//   ageDays   = whole days from listed_at to as_of, or unknown_age_days when the listing date is unknown
//   maturity  = maturity_floor + min(ageDays, maturity_days) / maturity_days * maturity_range
//   implied   = max(1, round(base * growthMul * maturity))
//
// A protocol that records no market cap, no CoinGecko id and no symbol is pre-token: those are the rows
// the radar ranks. Protocols that already trade are listed apart at the market's own value.

export interface SnapshotProtocol {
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
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

export const MODEL_VERSION = 'radar-1';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarPayload {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else the fallback. */
function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `listedAt` to `asOf`, never negative; null when either date is missing or unreadable. */
export function daysListed(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  const whole = Math.floor((end - start) / DAY_MS);
  return whole > 0 ? whole : 0;
}

export interface Score {
  implied: number;
  growthPct: number;
  growthMul: number;
  maturityMul: number;
  ageDays: number | null;
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, model: ModelConstants): Score {
  const ageDays = daysListed(asOf, p.listed_at);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, num(p.change_7d, 0)));
  const growthMul = 1 + (growthPct / 100) * model.growth_weight;
  const age = ageDays === null ? model.unknown_age_days : ageDays;
  const cappedAge = Math.min(Math.max(age, 0), model.maturity_days);
  const maturityMul = model.maturity_floor + (cappedAge / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(p.tvl_usd * model.base_multiple * growthMul * maturityMul));
  return { implied, growthPct, growthMul, maturityMul, ageDays };
}

/** A name that ends in a release number is a pool of another protocol, not a protocol of its own. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function preToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the board may rank a protocol: pre-token, not an exchange, not a versioned pool. */
export function rankable(p: SnapshotProtocol): boolean {
  return preToken(p) && p.category !== 'CEX' && !VERSION_SUFFIX.test(p.name);
}

/** The first chain a protocol names, in the words a plan can use. */
function chainName(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? (p.chains[0] as string) : 'its main chain';
}

/** How much capital one farm position needs, scaled from the protocol's own TVL. */
function capitalNeeded(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 250_000_000) return 120;
  if (tvlUsd >= 100_000_000) return 100;
  if (tvlUsd >= 25_000_000) return 75;
  return 50;
}

/** How long to hold so two snapshots see the activity; younger protocols need longer. */
function holdWindow(ageDays: number | null): number {
  if (ageDays === null) return 30;
  if (ageDays < 90) return 60;
  if (ageDays < 180) return 55;
  if (ageDays < 365) return 45;
  return 30;
}

/** The one opening move a protocol's category supports, in plain words. */
function openingMove(p: SnapshotProtocol, capital: number, chain: string): string {
  const kind = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (kind.includes('lend') || kind.includes('cdp') || kind.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and leave it earning.`;
  if (kind.includes('dex') || kind.includes('yield') || kind.includes('leveraged farm')) return `Add $${capital} of liquidity to a main ${name} pool on ${chain} and keep the receipt.`;
  if (kind.includes('bridge')) return `Move $${capital} of USDC to ${chain} through ${name} and use the funds inside its own app.`;
  if (kind.includes('staking') || kind.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (kind.includes('perpetual') || kind.includes('derivative')) return `Post $${capital} of USDC as margin on ${name} and hold one small hedge open.`;
  if (kind.includes('prediction')) return `Fund $${capital} on ${name} and take one position in a market you understand.`;
  if (kind.includes('curator') || kind.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  if (kind.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (kind.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it in the same wallet.`;
  if (kind.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy document.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and leave the position open.`;
}

/** One farm step as a single line: what to do, what it costs and how long it takes. */
export function stepLine(text: string, capital: number): string {
  const gas = capital >= 150 ? 'a few dollars of gas' : 'about $4 of gas';
  let line = `${text} Cost: $${capital} of capital and ${gas}. Time: under 20 minutes.`;
  if (line.length > 600) line = `${line.slice(0, 596)}...`;
  if (line.length < 20) line = `${line} Hold the position and check the protocol page.`;
  return line;
}

/**
 * A protocol's farm plan: six steps derived from its own record (category, chains, TVL, age),
 * never from a list of names.
 */
export function farmPlan(p: SnapshotProtocol, ageDays: number | null): string[] {
  const chain = chainName(p);
  const capital = capitalNeeded(p.tvl_usd);
  const hold = holdWindow(ageDays);
  const opening = openingMove(p, capital, chain);
  const steps = [
    'Open a wallet used only for this farm and keep its recovery phrase offline, never in a screenshot.',
    opening,
    'Repeat one qualifying action every week: a deposit, a borrow, a swap or a governance vote.',
    `Keep the position open for at least ${hold} days so two snapshots count the activity.`,
    'Read the protocol page it publishes for points, then claim only from that page and never pay to claim.',
    'Write the wallet, the dates and every transaction in a farm log so the position can be repeated or closed.',
  ];
  return steps.map((text) => stepLine(text, capital));
}

/** The board: every watchlist slug, then pre-token protocols under the floor, strongest implied value first. */
export function buildRows(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const picked = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && rankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) picked.set(p.slug, p);

  const scored = [...picked.values()].map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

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
    age_days: s.ageDays,
    implied_value_usd: s.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMul),
      maturity_multiplier: round4(s.maturityMul),
      age_days: s.ageDays,
    },
    farm_steps: farmPlan(p, s.ageDays),
  }));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The protocols that already trade, by market cap, for the dashboard's live view. */
export function liveSet(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !preToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row in the compact form the dashboard reads. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders. */
export function payloadOf(snapshot: Snapshot, board: BoardRow[], model: ModelConstants = MODEL): RadarPayload {
  const live = liveSet(snapshot);
  const watched = new Set(snapshot.watchlist);
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watched.has(r.slug)).length,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
}

/** The dashboard's whole dataset as one script tag body: no fetch, no network. */
export function scriptOf(payload: RadarPayload): string {
  return `window.RADAR=${JSON.stringify(payload)};\n`;
}

/** Why a board is not one the gate will take, or null. */
export function problems(board: BoardRow[], snapshot: Snapshot): string | null {
  const have = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !have.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${board[i]!.rank} sits at position ${i + 1}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share implied value $${board[0]!.implied_value_usd}`;
  }
  for (const row of board) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} carries implied value ${row.implied_value_usd}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} carries ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} carries a farm step of ${step.length} characters`;
    }
  }
  return null;
}

/** The snapshot from a file's text, refused unless it has the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');

  const protocols = o.protocols.map((value, i) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new SnapshotError(`protocol ${i} is not an object`);
    const p = value as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    } as SnapshotProtocol;
  });

  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}
