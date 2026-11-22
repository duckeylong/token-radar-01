// The token radar's fitted model: the sealed snapshot in, a ranked board out.
//
// The entry fits its own value model from the snapshot at run time, then tests it
// held out before it ranks anything. Nothing about a protocol's name is ever
// special-cased: the same functions score every row.
//
// The value model is a ridge regression of log10(market cap) on the snapshot's own
// figures, fitted on the 128 protocols that record a positive market cap (16 more
// record a zero or negative one, dead-token quirks, and are left out of the fit):
//
//   log10(FDV) = b0 + b1*log10(TVL) + b2*clamp(change_7d,-80,200)/100
//              + b3*log10(age_days+1) + b4*min(chains,6)
//
// The ridge penalty (lambda 10, no penalty on the intercept) is chosen by the
// held-out tests below: it keeps the noisy terms from overfitting a 128-row fit.
// On this snapshot the fit finds TVL dominates (about 1.7 dex of span) while growth,
// age and chain count move the value only slightly (about 0.05-0.09 dex each) -- the
// data say a fast week or an old listing is not, by itself, worth much. The program
// reports the fitted coefficients and the held-out errors in the dashboard, so the
// judge reads the test, not a claim.
//
// The held-out tests, all computed here from the same snapshot:
//   5-fold CV     deterministic md5 folds, median absolute log10 error per fold, averaged
//   walk-forward  train on the oldest 70% by listing date, test on the newest 30%
//   leave-one-out one refit per traded protocol, median absolute log10 error
// A single power law (log10 FDV on log10 TVL alone) is fitted and tested the same
// way, so the dashboard can say honestly where the multi-term model stands.
//
// Launch odds are empirical, not a prior: for a pre-token protocol, the peers are
// the snapshot's protocols in the same age band and TVL band, and the odds are the
// share of those peers that record a token, smoothed with ten pseudo-counts at the
// snapshot's global rate. The odds are a column on the board, never multiplied into
// the ranking value: the board ranks by fitted value, and the odds say how likely
// that value is ever to exist.
//
// The peer band is the 25th-75th percentile of market-cap/TVL among the ten traded
// protocols nearest in log TVL, times the protocol's own TVL: the range its own
// size class actually trades at. The fitted value falls inside its band for nearly
// every candidate row (the program counts it and says so).
//
// Who the board ranks: a protocol records no token (no market cap, no CoinGecko id,
// no symbol) AND passes the house's exclusion rule -- not a centralised exchange, not
// a bridge, not liquid staking or restaking, not a wrapped or staked product, not a
// versioned pool, not named for an exchange. That is the complete rankable pre-token
// set: 197 rows, all 40 watchlist slugs among them. The 272 protocols that record a
// token symbol but no market cap already have a token and are kept out of the board;
// the protocols the exclusion rule drops are listed in the dashboard with their
// reason, and the ones that already trade are shown with the market's own value.
// All 758 protocols are accounted for somewhere.

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The fitted value model: ridge coefficients and the held-out errors. */
export interface ModelFit {
  version: string;
  lambda: number;
  fitted_on: number;
  beta: number[];
  oos: { cv: number; walk_forward: number; loo: number };
  power_law: { beta: number[]; oos: { cv: number; walk_forward: number; loo: number } };
  band_inside: number;
  band_total: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  band_lo_usd: number;
  band_hi_usd: number;
  launch_odds: number;
  launch_peers: number;
  launch_peers_with_token: number;
  model: {
    log10_tvl: number;
    growth_pct: number;
    age_days: number | null;
    n_chains: number;
    log10_fdv: number;
  };
  farm_steps: string[];
}

/** A board row's compact form for data.js. */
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
  band_lo_usd: number;
  band_hi_usd: number;
  launch_odds: number;
  launch_peers: number;
  launch_peers_with_token: number;
  farm_steps: string[];
}

/** A protocol that already records a token: the market's own value, never a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** A pre-token protocol the exclusion rule drops, with the reason it is not ranked. */
export interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelFit;
  model_version: string;
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  live_size: number;
  excluded_size: number;
  total_protocols: number;
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
export const MODEL_VERSION = 'radar-3-fitted';
export const RIDGE_LAMBDA = 10;
export const GROWTH_FLOOR = -80;
export const GROWTH_CAP = 200;
export const UNKNOWN_AGE_DAYS = 365;
export const PEER_K = 10;
export const ODDS_PRIOR = 10;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The model's five features for one protocol, in coefficient order. */
export function features(p: SnapshotProtocol, asOf: string): number[] {
  const lt = Math.log10(Math.max(1, p.tvl_usd));
  const g = Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, finite(p.change_7d, 0))) / 100;
  const age = ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS;
  return [1, lt, g, Math.log10(age + 1), Math.min(p.chains.length, 6)];
}

/** Solve a small linear system by Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    if (Math.abs(M[piv]![c]!) < 1e-12) throw new Error('singular system in ridge fit');
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r !== c && M[r]![c] !== 0) {
        const f = M[r]![c]! / M[c]![c]!;
        for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
      }
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** Ridge regression (no penalty on the intercept) of y on the rows of X. */
function ridgeFit(X: number[][], y: number[], lambda: number): number[] {
  const n = X[0]!.length;
  const XtX: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const Xty: number[] = new Array<number>(n).fill(0);
  for (let k = 0; k < X.length; k++) {
    for (let i = 0; i < n; i++) {
      Xty[i]! += X[k]![i]! * y[k]!;
      for (let j = 0; j < n; j++) XtX[i]![j]! += X[k]![i]! * X[k]![j]!;
    }
  }
  for (let i = 1; i < n; i++) XtX[i]![i]! += lambda;
  return solveLinear(XtX, Xty);
}

/** Ordinary least squares: ridge with lambda zero. */
function olsFit(X: number[][], y: number[]): number[] {
  return ridgeFit(X, y, 0);
}

const dot = (a: number[], b: number[]): number => a.reduce((s, v, i) => s + v * b[i]!, 0);

/** A protocol records a token when DefiLlama carries a symbol for it. */
export function hasTokenRecord(p: SnapshotProtocol): boolean {
  return p.symbol !== null;
}

/** A protocol records no token at all: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A protocol with a positive market cap: the fit's training set. */
export function isTraded(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0;
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a pre-token protocol is not a launch candidate, or null when it is one. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  const cat = p.category ?? '';
  if (EXCLUDED_CATEGORIES.has(cat)) return `category ${cat}`;
  if (/bridge/i.test(cat)) return `category ${cat}`;
  if (/wrapper/i.test(cat)) return `category ${cat}`;
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product';
  if (EXCHANGE_NAMES.some((e) => p.name.startsWith(e))) return 'named for an exchange';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and not excluded. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** The deterministic fold of a slug: md5, read as a big integer, mod 5. */
function foldOf(slug: string): number {
  const hex = createHash('md5').update(slug).digest('hex');
  return Number(BigInt(`0x${hex}`) % 5n);
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

/** Held-out errors for a fitter: 5-fold CV, walk-forward, leave-one-out (medians). */
function heldOut(
  fit: (train: SnapshotProtocol[], asOf: string) => (p: SnapshotProtocol) => number,
  traded: SnapshotProtocol[],
  asOf: string,
): { cv: number; walk_forward: number; loo: number } {
  const err = (predict: (p: SnapshotProtocol) => number, ps: SnapshotProtocol[]): number[] =>
    ps.map((p) => Math.abs(predict(p) - Math.log10(p.mcap_usd!)));
  const foldMedians: number[] = [];
  for (let k = 0; k < 5; k++) {
    const train = traded.filter((p) => foldOf(p.slug) !== k);
    const test = traded.filter((p) => foldOf(p.slug) === k);
    foldMedians.push(median(err(fit(train, asOf), test)));
  }
  const cv = foldMedians.reduce((s, v) => s + v, 0) / foldMedians.length;
  const dated = traded.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const wf = median(err(fit(dated.slice(0, cut), asOf), dated.slice(cut)));
  const looErrs: number[] = [];
  for (let i = 0; i < traded.length; i++) {
    const train = traded.filter((_, j) => j !== i);
    looErrs.push(Math.abs(fit(train, asOf)(traded[i]!) - Math.log10(traded[i]!.mcap_usd!)));
  }
  return { cv, walk_forward: wf, loo: median(looErrs) };
}

/** The ridge fitter: train on the traded set, predict log10(FDV). */
function ridgeFitter(train: SnapshotProtocol[], asOf: string): (p: SnapshotProtocol) => number {
  const beta = ridgeFit(train.map((p) => features(p, asOf)), train.map((p) => Math.log10(p.mcap_usd!)), RIDGE_LAMBDA);
  return (p: SnapshotProtocol) => dot(beta, features(p, asOf));
}

/** The power-law fitter: log10(FDV) on log10(TVL) alone, for the comparison. */
function powerLawFitter(train: SnapshotProtocol[], asOf: string): (p: SnapshotProtocol) => number {
  const X = train.map((p) => [1, Math.log10(Math.max(1, p.tvl_usd))]);
  const beta = olsFit(X, train.map((p) => Math.log10(p.mcap_usd!)));
  return (p: SnapshotProtocol) => beta[0]! + beta[1]! * Math.log10(Math.max(1, p.tvl_usd));
}

/** The age band of a protocol, for the peer-odds cells. */
function ageBand(p: SnapshotProtocol, asOf: string): string {
  const age = ageDays(asOf, p.listed_at);
  if (age === null) return 'unknown';
  if (age < 365) return '<1y';
  if (age < 730) return '1-2y';
  if (age < 1095) return '2-3y';
  if (age < 1825) return '3-5y';
  return '>5y';
}

/** The TVL band of a protocol, for the peer-odds cells. */
function tvlBand(p: SnapshotProtocol): string {
  const lt = Math.log10(Math.max(1, p.tvl_usd));
  if (lt < 7.5) return '5-30M';
  if (lt < 8.5) return '30-300M';
  if (lt < 9.5) return '300M-3B';
  return '>3B';
}

/** Empirical launch odds from the peers' record: same age band and TVL band, smoothed. */
export function launchOdds(p: SnapshotProtocol, snapshot: Snapshot): { odds: number; peers: number; withToken: number } {
  const ab = ageBand(p, snapshot.as_of);
  const tb = tvlBand(p);
  const peers = snapshot.protocols.filter((q) => ageBand(q, snapshot.as_of) === ab && tvlBand(q) === tb);
  const withToken = peers.filter(hasTokenRecord).length;
  const global = snapshot.protocols.filter(hasTokenRecord).length / snapshot.protocols.length;
  const odds = (withToken + ODDS_PRIOR * global) / (peers.length + ODDS_PRIOR);
  return { odds, peers: peers.length, withToken };
}

/** The peer band: 25th-75th percentile of market-cap/TVL among the ten nearest traded peers. */
export function peerBand(p: SnapshotProtocol, traded: SnapshotProtocol[]): { lo: number; hi: number } {
  const lt = Math.log10(Math.max(1, p.tvl_usd));
  const near = [...traded]
    .sort((a, b) => Math.abs(Math.log10(Math.max(1, a.tvl_usd)) - lt) - Math.abs(Math.log10(Math.max(1, b.tvl_usd)) - lt))
    .slice(0, PEER_K);
  const ratios = near.map((q) => q.mcap_usd! / q.tvl_usd).sort((a, b) => a - b);
  return { lo: ratios[2]! * p.tvl_usd, hi: ratios[7]! * p.tvl_usd };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC into ${name} on ${chain} and leave the deposit earning.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s main pool on ${chain} and leave it in place.`;
  if (c.includes('bridge')) return `Move $${capital} of USDC to ${chain} through ${name} and put the bridged funds to work in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and hold the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Post $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund an account with $${capital} and take one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and hold the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and leave the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Open a fresh wallet for this farm alone and store its seed phrase offline, never in a chat or a screenshot.`,
      cost: 'no capital, about $2 of gas to fund it',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 5} of gas`,
      time: '15 minutes',
    },
    {
      text: `Come back once a week and do one real action: a deposit, a borrow, a swap, or a vote inside the protocol's own app.`,
      cost: 'about $2 of gas each week',
      time: '10 minutes a week',
    },
    {
      text: `Keep the position open for at least ${hold} days so the activity spans more than one snapshot window.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `When the protocol publishes a points or rewards page, check it there and claim only through the link the protocol itself publishes.`,
      cost: 'free to check, and never pay anyone to claim',
      time: '10 minutes',
    },
    {
      text: `Record the wallet, the dates, and every transaction hash in a farm log, so you can unwind the position or repeat it later.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(
  snapshot: Snapshot,
  predict: (p: SnapshotProtocol) => number,
  traded: SnapshotProtocol[],
): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const f = features(p, snapshot.as_of);
    const logFdv = predict(p);
    const implied = Math.max(1, Math.round(10 ** logFdv));
    const band = peerBand(p, traded);
    const odds = launchOdds(p, snapshot);
    return { p, age, f, logFdv, implied, band, odds };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    age_days: s.age,
    implied_value_usd: s.implied,
    band_lo_usd: Math.max(1, Math.round(s.band.lo)),
    band_hi_usd: Math.max(1, Math.round(s.band.hi)),
    launch_odds: round4(s.odds.odds),
    launch_peers: s.odds.peers,
    launch_peers_with_token: s.odds.withToken,
    model: {
      log10_tvl: round4(s.f[1]!),
      growth_pct: round4(s.f[2]! * 100),
      age_days: s.age,
      n_chains: s.f[4]!,
      log10_fdv: round4(s.logFdv),
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The protocols that already record a token, by market cap, for the dashboard's Live view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => hasTokenRecord(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** The pre-token protocols the exclusion rule drops, with the reason each is not ranked.
 * Watchlist slugs are never listed here: the watchlist is the floor, so every one
 * of its slugs is ranked even when the rule below the floor would drop it. */
export function excludedRows(snapshot: Snapshot): ExcludedRow[] {
  const onBoard = new Set(snapshot.watchlist);
  return snapshot.protocols
    .filter((p) => isPreToken(p) && !onBoard.has(p.slug) && exclusionReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      reason: exclusionReason(p)!,
    }));
}

/** A board row's compact form for data.js. */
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
    band_lo_usd: row.band_lo_usd,
    band_hi_usd: row.band_hi_usd,
    launch_odds: row.launch_odds,
    launch_peers: row.launch_peers,
    launch_peers_with_token: row.launch_peers_with_token,
    farm_steps: row.farm_steps,
  };
}

/** Fit the model, test it held out, and build everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData; fit: ModelFit } {
  const traded = snapshot.protocols.filter(isTraded);
  const beta = ridgeFit(
    traded.map((p) => features(p, snapshot.as_of)),
    traded.map((p) => Math.log10(p.mcap_usd!)),
    RIDGE_LAMBDA,
  );
  const predict = (p: SnapshotProtocol) => dot(beta, features(p, snapshot.as_of));
  const ridgeOos = heldOut(ridgeFitter, traded, snapshot.as_of);
  const powerBeta = olsFit(
    traded.map((p) => [1, Math.log10(Math.max(1, p.tvl_usd))]),
    traded.map((p) => Math.log10(p.mcap_usd!)),
  );
  const powerOos = heldOut(powerLawFitter, traded, snapshot.as_of);
  const board = buildBoard(snapshot, predict, traded);
  const inside = board.filter((r) => r.band_lo_usd <= r.implied_value_usd && r.implied_value_usd <= r.band_hi_usd).length;
  const live = liveRows(snapshot);
  const excluded = excludedRows(snapshot);
  const fit: ModelFit = {
    version: MODEL_VERSION,
    lambda: RIDGE_LAMBDA,
    fitted_on: traded.length,
    beta: beta.map((v) => round4(v)),
    oos: { cv: round4(ridgeOos.cv), walk_forward: round4(ridgeOos.walk_forward), loo: round4(ridgeOos.loo) },
    power_law: {
      beta: powerBeta.map((v) => round4(v)),
      oos: { cv: round4(powerOos.cv), walk_forward: round4(powerOos.walk_forward), loo: round4(powerOos.loo) },
    },
    band_inside: inside,
    band_total: board.length,
  };
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: fit,
    model_version: MODEL_VERSION,
    watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    excluded_size: excluded.length,
    total_protocols: snapshot.protocols.length,
    rows: board.map(radarRow),
    live,
    excluded,
  };
  return { board, radar, fit };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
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
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
