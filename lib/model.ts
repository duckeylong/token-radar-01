// Farm Ledger — the model behind the token launch radar.
//
// Thesis: rank by EXPECTED FARM VALUE, not headline valuation. A protocol's
// implied value is P(launch) x FDV_hat, where FDV_hat comes from a log-log law
// fitted on the traded protocols and P(launch) is a stated hazard prior on
// age. The board answers "should I farm this?", so a big old protocol with a
// low launch chance ranks below a smaller young one with a live shot.
//
// The snapshot is the only input: 758 protocols as of 2026-11-14, each with
// TVL, 7-day change, market cap (null when it records no token), the day
// DefiLlama began tracking it, and a 40-slug house watchlist.
//
//   "Records a token" = mcap_usd OR gecko_id OR symbol is non-null. A
//   protocol records NO token only when all three are null. That matters:
//   272 protocols record a symbol but no market cap (MORPHO, ENA, SKY, CAKE,
//   RAY, AAVE, UNI, BNB, ZRO, HYPE, ...) — they already have a token and
//   must not be ranked as pre-token. 342 record no token; 416 record one.
//   None of the 272 is on the house watchlist, and 0 watchlist protocols
//   record a token: the cross-check that this definition is the house's own.
//
//   Rankable = records no token AND category not in {Bridge, Canonical
//   Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, CEX} AND the
//   name ends in no version marker AND carries no whole word wrapped /
//   staked / staking AND starts with no exchange name. Board = rankable
//   UNION all 40 watchlist slugs: 198 rows (40 watchlist + 158 early).
//
//   FDV_hat (fitted log-log law, OLS on the 128 traded protocols with
//   mcap_usd > 0): log10(FDV) = 3.024672805198799 + 0.5222655485140026 x
//   log10(TVL_usd). 5-fold CV (deterministic folds by CRC32 of slug mod 5):
//   median abs log10 error 0.569, median abs % error 85.4%, within 2x 65%.
//   Calibration: median FDV/actual mcap 0.90-0.94 in every TVL band
//   ($10M-$10B). Implied multiples: 0.160x at $100M TVL, 0.053x at $1B,
//   0.018x at $10B.
//
//   P(launch) — a STATED hazard prior on age, not a cross-sectional fit:
//   P = clip(0.35 x exp(-age_days/1200) x (1 + 0.3 x max(growth_pct,0)/100),
//   0.05, 0.50). age_days = days from listed_at to the snapshot as_of
//   (2026-11-14); listed_at null -> 365 days. growth_pct = change_7d (per
//   cent; median -8.22%) clamped to [-80, +200]; change_7d null -> 0.
//   Mean P on the board is about 0.25.
//
//   Sensitivity band: the 10 nearest traded protocols by |log10(TVL)|
//   (among the 128 with mcap > 0); band = [P x q25(peer mcap/TVL) x TVL,
//   P x q75(peer mcap/TVL) x TVL]. FDV_hat is FIRST clamped into
//   [q25 x TVL, q75 x TVL] so the point estimate never leaves its own band
//   (only ~3 rows need this). Median band width 7.4x.
//
//   implied_value_usd = max(1, round(P x FDV_clamped)). Sort descending by
//   implied, ties by slug ascending.
//
//   EFP per $100 farmed = P x 0.05 x FDV / TVL x 100 (a STATED 5% airdrop
//   share, pro-rata to TVL). Median about $0.36, p90 about $0.80, max about
//   $1.25. It is a sortable column, never the board sort key.
//
// Deterministic: no clock, no randomness, every sort has an explicit
// tie-break, so two runs write byte-identical outputs.

export interface Protocol {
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
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  tvl_usd: number;
  category: string | null;
  chains: string[];
  age_days: number;
  growth_pct: number;
  fdv_usd: number;
  p_launch: number;
  band_lo_usd: number;
  band_hi_usd: number;
  efp100_usd: number;
  on_watchlist: boolean;
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  mcap_usd: number;
}

export interface Radar {
  as_of: string;
  rows: BoardRow[];
  live: LiveRow[];
  early_size: number;
  live_size: number;
}

/** Fitted log-log law, OLS on the 128 traded protocols with mcap_usd > 0. */
export const FDV_INTERCEPT = 3.024672805198799;
export const FDV_SLOPE = 0.5222655485140026;
/** Stated airdrop share behind the expected-profit-per-$100 column. */
export const AIRDROP_SHARE = 0.05;
/** Hazard prior: base rate, decay scale in days, growth bonus, floor, cap. */
export const PRIOR_BASE = 0.35;
export const PRIOR_DECAY_DAYS = 1200;
export const PRIOR_GROWTH_BONUS = 0.3;
export const PRIOR_MIN = 0.05;
export const PRIOR_MAX = 0.5;

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** A space followed by V2 / v2 / 2.0 or the like at the end of a name. */
const VERSION_MARKER = /\s([vV]\d+(\.\d+)*|\d+\.\d+(\.\d+)*)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Parse the sealed snapshot; throws on a shape it cannot read. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as {
    as_of?: unknown;
    floor_usd?: unknown;
    protocols?: unknown;
    watchlist?: unknown;
  };
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: expected {as_of, protocols[], watchlist[]}');
  }
  const protocols: Protocol[] = (raw.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: p.category === null || p.category === undefined ? null : String(p.category),
    chains: Array.isArray(p.chains) ? (p.chains as unknown[]).map((c) => String(c)) : [],
    tvl_usd: Number(p.tvl_usd),
    change_7d: p.change_7d === null || p.change_7d === undefined ? null : Number(p.change_7d),
    mcap_usd: p.mcap_usd === null || p.mcap_usd === undefined ? null : Number(p.mcap_usd),
    listed_at: p.listed_at === null || p.listed_at === undefined ? null : String(p.listed_at),
    gecko_id: p.gecko_id === null || p.gecko_id === undefined ? null : String(p.gecko_id),
    symbol: p.symbol === null || p.symbol === undefined ? null : String(p.symbol),
  }));
  return {
    as_of: raw.as_of,
    floor_usd: typeof raw.floor_usd === 'number' ? raw.floor_usd : 0,
    protocols,
    watchlist: (raw.watchlist as unknown[]).map((s) => String(s)),
  };
}

/** A protocol records a token when mcap_usd OR gecko_id OR symbol is non-null. */
export function recordsToken(p: Protocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** The rankable rule: no token recorded, no excluded category, no version marker, no wrapped/staked word, no exchange prefix. */
export function isRankable(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_MARKER.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  for (const e of EXCHANGE_NAMES) {
    const name = e.toLowerCase();
    if (lower === name || lower.startsWith(`${name} `)) return false;
  }
  return true;
}

/** Days from an ISO day (YYYY-MM-DD) to the snapshot as_of day, UTC. */
function daysBetween(fromDay: string, toDay: string): number {
  const parse = (d: string): number => {
    const parts = d.slice(0, 10).split('-').map((x) => Number(x));
    return Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!);
  };
  return Math.round((parse(toDay) - parse(fromDay)) / 86_400_000);
}

/** Age in days; listed_at null -> 365 days. Never negative. */
export function ageDays(p: Protocol, asOf: string): number {
  if (p.listed_at === null) return 365;
  return Math.max(0, daysBetween(p.listed_at, asOf));
}

/** 7-day TVL change in per cent, clamped to [-80, +200]; null -> 0. */
export function growthPct(p: Protocol): number {
  const g = p.change_7d === null ? 0 : p.change_7d;
  return Math.max(-80, Math.min(200, g));
}

/** The stated hazard prior on age, with a bonus for positive growth. */
export function pLaunch(age: number, growth: number): number {
  const p = PRIOR_BASE * Math.exp(-age / PRIOR_DECAY_DAYS) * (1 + PRIOR_GROWTH_BONUS * (Math.max(growth, 0) / 100));
  return Math.max(PRIOR_MIN, Math.min(PRIOR_MAX, p));
}

/** Fitted FDV from TVL by the log-log law. */
export function fittedFdv(tvlUsd: number): number {
  return Math.pow(10, FDV_INTERCEPT + FDV_SLOPE * Math.log10(tvlUsd));
}

/** Linear-interpolation quantile of an already sorted array. */
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, sorted.length - 1);
  const frac = at - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

/**
 * The peer band for a TVL: the 10 nearest traded protocols by |log10(TVL)|,
 * q25/q75 of their mcap/TVL ratios. Returns the ratios, not dollars.
 */
function peerRatios(tvlUsd: number, traded: Protocol[]): { q25: number; q75: number } {
  const target = Math.log10(tvlUsd);
  const nearest = traded
    .map((t) => ({ t, d: Math.abs(Math.log10(t.tvl_usd) - target) }))
    .sort((a, b) => (a.d !== b.d ? a.d - b.d : a.t.slug < b.t.slug ? -1 : a.t.slug > b.t.slug ? 1 : 0))
    .slice(0, 10)
    .map((x) => x.t.mcap_usd! / x.t.tvl_usd)
    .sort((a, b) => a - b);
  return { q25: quantile(nearest, 0.25), q75: quantile(nearest, 0.75) };
}

/** Whole dollars, truncated toward the display the dashboard shows. */
function whole(n: number): number {
  return Math.round(n);
}

function formatUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function fill(template: string, ctx: Record<string, string>): string {
  let out = template;
  for (const key of Object.keys(ctx)) out = out.split(`{${key}}`).join(ctx[key]!);
  return out;
}

// ---------------------------------------------------------------- farm steps

/**
 * Six concrete steps for a protocol's category, plus one more when it spans
 * several chains. Every step carries what it costs and how long it takes,
 * names the protocol's chain, TVL, age and 7-day move, and the last step is
 * always the exit: how to unwind, and what the exit itself costs.
 */
export function farmSteps(p: Protocol, age: number, growth: number): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its home chain';
  const chain2 = p.chains.length > 1 ? p.chains[1]! : chain;
  const ctx: Record<string, string> = {
    name: p.name,
    chain,
    chain2,
    tvl: formatUsd(p.tvl_usd),
    chains: String(p.chains.length),
    age: String(age),
    growth: growth.toFixed(1),
  };
  const family = stepFamily(p.category);
  const steps = family.map((t) => fill(t, ctx));
  if (p.chains.length > 1) {
    steps.splice(
      3,
      0,
      fill(
        'Repeat the core position on {chain2} as well, so the farm spans two chains and a single chain outage or bridge pause does not freeze the whole allocation — keep the second-chain position smaller than the first. Cost: gas on {chain2} plus any bridge fee to move funds there. Time: about 15 minutes to set up the second chain.',
        ctx,
      ),
    );
  }
  return steps;
}

function stepFamily(category: string | null): string[] {
  const c = category ?? '';
  if (c === 'Lending') return LENDING_STEPS;
  if (c === 'Dexs') return DEX_STEPS;
  if (c === 'Yield' || c === 'Yield Aggregator' || c === 'Vaults' || c === 'Farm' || c === 'Leveraged Farming') return YIELD_STEPS;
  if (c === 'Risk Curators' || c === 'Onchain Capital Allocator' || c === 'Asset Management') return CURATOR_STEPS;
  if (c === 'CDP' || c === 'CDP Manager') return CDP_STEPS;
  if (c === 'Derivatives' || c === 'Perps' || c === 'Options' || c === 'Prediction Market') return DERIVATIVES_STEPS;
  if (c === 'RWA') return RWA_STEPS;
  return GENERIC_STEPS;
}

const LENDING_STEPS = [
  'Open {name} on {chain} and supply collateral — a major stablecoin or blue-chip asset the market accepts — starting with a small test deposit so you can confirm the supply receipt and the points balance before sizing up. Cost: network gas on {chain} plus any supply fee the market charges (often zero). Time: about 15 minutes to set up.',
  'Borrow a stablecoin against the supplied collateral at a conservative loan-to-value (stay well under the liquidation threshold) so the borrow itself counts as activity without putting the position at risk. Cost: borrow interest accrues per block (check the live rate first) plus gas. Time: about 10 minutes.',
  'Decide loop or no-loop: looping (re-supplying the borrowed stablecoin) multiplies exposure and any future allocation, but it also multiplies liquidation risk, so loop only a modest share and keep the health factor above 2. Cost: gas per loop leg plus extra borrow interest. Time: about 10 minutes per leg.',
  'Record the position: note the supplied asset, the borrowed asset, the health factor and the date, and set a calendar reminder to review it weekly while {name} runs. Cost: nothing but your time. Time: 5 minutes to record, 5 minutes per weekly review.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s) and moved {growth}% in the last 7 days, so check the health factor, the borrow rate and any new market or points announcement before adding funds. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind in reverse when you exit: repay the borrow first, then withdraw the collateral, and only then move funds off {chain} — repaying before withdrawing avoids a failed withdrawal and a stuck position. Cost: gas on {chain} for each leg plus any exit fee the market charges. Time: about 15 minutes to unwind fully.',
];

const DEX_STEPS = [
  'Pick the deepest pool on {name} on {chain} — the pair with the most liquidity relative to {tvl} total TVL — and check its 7-day volume and fee tier before adding anything. Cost: nothing to research; gas on {chain} when you transact. Time: about 20 minutes to compare pools.',
  'Provide liquidity in that pool with a balanced pair of assets, starting small to confirm the LP receipt and the fee accrual shows up correctly. Cost: gas on {chain} plus the swap fee if you need to acquire one side of the pair. Time: about 15 minutes.',
  'If {name} offers a concentrated range, set a range around the current price that is wide enough to stay in range for weeks; a narrow range earns more fees but goes out of range and stops earning. Cost: gas to mint the position. Time: about 10 minutes.',
  'Stake the LP receipt if {name} rewards staked liquidity with points or fees, and confirm the stake appears in the dashboard before adding more. Cost: gas on {chain} to stake. Time: about 10 minutes.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s) and moved {growth}% in the last 7 days, so check the pool price, impermanent loss and fee earnings before rebalancing. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by unstaking first, then removing liquidity, then swapping back to a single asset — unstaking before removing avoids a failed removal, and removing before swapping avoids paying the pool fee twice. Cost: gas on {chain} per leg plus the swap fee on exit. Time: about 15 minutes to unwind fully.',
];

const YIELD_STEPS = [
  'Deposit into the {name} vault on {chain} that matches your asset — read the strategy note first so you know what the vault actually does with the deposit. Cost: gas on {chain} plus any deposit fee the vault states. Time: about 15 minutes.',
  'Check the vault’s recent yield against its 7-day TVL move ({growth}%): a vault whose TVL is shrinking while its advertised yield is high deserves a smaller first deposit. Cost: nothing to check. Time: about 10 minutes.',
  'Compound or restake the yield if {name} supports it, so the position grows without new deposits — but only after the first yield payout has actually landed. Cost: gas on {chain} per compound. Time: about 5 minutes per compound.',
  'Keep a second, smaller position in a different {name} vault or strategy so a single strategy failure does not take the whole allocation. Cost: gas on {chain} for the extra deposit. Time: about 10 minutes.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s), so track the vault APY, the strategy’s underlying protocol and any points or rewards announcement. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by withdrawing from the vault back to your wallet, waiting out any withdrawal delay the strategy states, then moving funds off {chain}. Cost: gas on {chain} plus any withdrawal fee or delay the vault states. Time: about 15 minutes plus any stated withdrawal delay.',
];

const CURATOR_STEPS = [
  'Pick a curator vault on {name} on {chain} — read who curates it and what markets it allocates to, and favour a curator with a public track record over an anonymous one. Cost: nothing to research; gas on {chain} to deposit. Time: about 20 minutes.',
  'Deposit a test amount first and confirm the vault shares and the allocation appear in the dashboard before sizing up. Cost: gas on {chain} plus any deposit fee. Time: about 15 minutes.',
  'Read the vault’s current allocation: with {tvl} under management and a {growth}% 7-day move, check which markets hold the most capital and whether any single market dominates. Cost: nothing to read. Time: about 10 minutes.',
  'Compare two curator vaults on {name} side by side — same asset, different curator — and split the allocation rather than betting everything on one curator’s judgement. Cost: gas on {chain} for the second deposit. Time: about 10 minutes.',
  'Monitor weekly: curator allocations move, so check for reallocation notices, new markets and any points or rewards update before adding funds. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by requesting withdrawal from the vault, waiting out any queue or delay the vault states, then moving funds off {chain} — curator vaults can queue exits when markets are illiquid. Cost: gas on {chain} plus any withdrawal fee or queue delay. Time: about 15 minutes plus any stated withdrawal delay.',
];

const CDP_STEPS = [
  'Open a vault on {name} on {chain} and lock collateral — a major asset the protocol accepts — keeping the collateral ratio comfortably above the liquidation minimum from the start. Cost: gas on {chain} to open the vault. Time: about 15 minutes.',
  'Mint the stablecoin against the collateral at a modest ratio (well under the maximum) so a price dip does not trigger liquidation. Cost: gas on {chain} plus the minting fee or stability fee the protocol charges. Time: about 10 minutes.',
  'Use the minted stablecoin productively — supply it elsewhere or hold it — but keep enough free collateral in the vault to absorb a {growth}%-scale weekly move. Cost: gas for the follow-on transaction. Time: about 10 minutes.',
  'Note the liquidation price for your vault and set a price alert above it; {name} has run {age} days, but a vault liquidates on price, not on age. Cost: nothing but your time. Time: 5 minutes.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s), so check the collateral price, the stability fee and any governance change to the liquidation ratio. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by repaying the minted stablecoin first, then unlocking the collateral — repaying before unlocking avoids the vault refusing the withdrawal. Cost: gas on {chain} plus any repayment fee. Time: about 15 minutes to unwind fully.',
];

const DERIVATIVES_STEPS = [
  'Open a small test position on {name} on {chain} — a directional or hedge position sized so a full loss of the margin would not hurt — and confirm the position and its liquidation price show correctly. Cost: gas on {chain} plus the trading fee and any funding. Time: about 15 minutes.',
  'Set the margin and leverage conservatively: with {tvl} of protocol TVL and a {growth}% 7-day move, high leverage turns an ordinary weekly swing into a liquidation. Cost: funding accrues while the position is open. Time: about 5 minutes.',
  'Decide the exit before the entry: write down the take-profit and stop-loss levels for this position and place them if {name} supports on-chain orders. Cost: gas to place the orders. Time: about 10 minutes.',
  'Check the funding rate and open interest before adding size — a crowded side pays funding to the other side, which eats the position over days. Cost: nothing to check. Time: about 5 minutes.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s), so track the position’s margin ratio, funding and any market or points announcement. Cost: funding while open; nothing but time to monitor. Time: 5–10 minutes a week.',
  'Unwind by closing the position, then withdrawing the margin back to your wallet — close before withdrawing, or the withdrawal will fail while margin is locked. Cost: gas on {chain} plus the closing trading fee and any final funding. Time: about 10 minutes to unwind fully.',
];

const RWA_STEPS = [
  'Verify the underlying asset and issuer behind {name} on {chain} — read the attestation or prospectus and confirm the tokenized asset and its custodian before buying. Cost: nothing to verify. Time: about 20 minutes.',
  'Buy a small first tranche of the tokenized asset and confirm the holding, the yield accrual and the redemption terms appear in the dashboard. Cost: gas on {chain} plus any purchase fee or spread. Time: about 15 minutes.',
  'Hold for the stated yield: {name} has run {age} days with {tvl} under management, so compare its yield to a plain stablecoin yield and size the position to the difference. Cost: nothing while holding. Time: 5 minutes to compare.',
  'Check the redemption path before adding size — how many days a redemption takes and whether a secondary market exists if you need out faster. Cost: nothing to check. Time: about 10 minutes.',
  'Monitor weekly: {name} moved {growth}% in the last 7 days, so track the issuer’s reports, the asset’s net asset value and any redemption window change. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by redeeming through the stated path or selling on the secondary market, then moving funds off {chain} — redemptions can take days, so start the exit before you need the funds. Cost: gas on {chain} plus any redemption fee or secondary-market spread. Time: about 15 minutes plus the stated redemption delay.',
];

const GENERIC_STEPS = [
  'Connect a fresh wallet to {name} on {chain} and read the protocol’s own guide for its main action before depositing anything. Cost: gas on {chain} when you transact. Time: about 15 minutes.',
  'Start with a small test deposit in the protocol’s main product and confirm the position, receipt and any points balance appear before sizing up. Cost: gas on {chain} plus any deposit fee. Time: about 15 minutes.',
  'Put the position to work as the protocol intends — supply, stake or provide the asset the product is built around — rather than leaving funds idle in the wallet. Cost: gas on {chain} per action. Time: about 10 minutes.',
  'Note the position’s terms (lock, delay or fee) in writing, since {name} has run {age} days and its terms may have changed since older guides were written. Cost: nothing but your time. Time: 5 minutes.',
  'Monitor weekly: {name} holds {tvl} across {chains} chain(s) and moved {growth}% in the last 7 days, so check the position, the rewards and any announcement before adding funds. Cost: nothing but your time. Time: 5–10 minutes a week.',
  'Unwind by reversing the entry steps in order — unstake or withdraw first, then move funds off {chain} — and confirm each leg lands before starting the next. Cost: gas on {chain} per leg plus any exit fee. Time: about 15 minutes to unwind fully.',
];

// ---------------------------------------------------------------- the board

/** Score every board protocol and rank it; the live set is scored apart. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const traded = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const boardSlugs = new Set<string>();
  for (const p of snapshot.protocols) if (isRankable(p)) boardSlugs.add(p.slug);
  for (const slug of snapshot.watchlist) if (bySlug.has(slug)) boardSlugs.add(slug);

  const scored: BoardRow[] = [];
  for (const slug of [...boardSlugs].sort()) {
    const p = bySlug.get(slug)!;
    const age = ageDays(p, snapshot.as_of);
    const growth = growthPct(p);
    const prob = pLaunch(age, growth);
    const { q25, q75 } = peerRatios(p.tvl_usd, traded);
    const fdvRaw = fittedFdv(p.tvl_usd);
    const fdv = Math.max(q25 * p.tvl_usd, Math.min(q75 * p.tvl_usd, fdvRaw));
    const implied = Math.max(1, Math.round(prob * fdv));
    scored.push({
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: implied,
      farm_steps: farmSteps(p, age, growth),
      tvl_usd: p.tvl_usd,
      category: p.category,
      chains: [...p.chains],
      age_days: age,
      growth_pct: growth,
      fdv_usd: whole(fdv),
      p_launch: prob,
      band_lo_usd: Math.floor(prob * q25 * p.tvl_usd),
      band_hi_usd: Math.ceil(prob * q75 * p.tvl_usd),
      efp100_usd: (prob * AIRDROP_SHARE * fdv) / p.tvl_usd * 100,
      on_watchlist: watch.has(p.slug),
    });
  }
  scored.sort((a, b) =>
    a.implied_value_usd !== b.implied_value_usd
      ? b.implied_value_usd - a.implied_value_usd
      : a.slug < b.slug
        ? -1
        : a.slug > b.slug
          ? 1
          : 0,
  );
  scored.forEach((r, i) => {
    r.rank = i + 1;
  });

  const live: LiveRow[] = traded
    .map((p) => ({ slug: p.slug, name: p.name, symbol: p.symbol, mcap_usd: p.mcap_usd! }))
    .sort((a, b) => (a.mcap_usd !== b.mcap_usd ? b.mcap_usd - a.mcap_usd : a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, 40);

  const early = scored.filter((r) => !r.on_watchlist).length;
  return {
    board: scored,
    radar: { as_of: snapshot.as_of, rows: scored, live, early_size: early, live_size: live.length },
  };
}

/** The dashboard's data file: the same rows, compact, plus the live set. */
export function dataScript(radar: Radar): string {
  const rows = radar.rows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
    tvl_usd: r.tvl_usd,
    category: r.category,
    chains: r.chains,
    age_days: r.age_days,
    growth_pct: r.growth_pct,
    fdv_usd: r.fdv_usd,
    p_launch: r.p_launch,
    band_lo_usd: r.band_lo_usd,
    band_hi_usd: r.band_hi_usd,
    efp100_usd: r.efp100_usd,
    on_watchlist: r.on_watchlist,
  }));
  return `window.RADAR = ${JSON.stringify({ as_of: radar.as_of, rows, live: radar.live })};\n`;
}

/**
 * The gate's own shape, checked before anything is written: row count, slug
 * coverage, ranks 1..N, non-increasing implied value, watchlist coverage,
 * farm-step lengths. Returns the first problem, or null when the board is
 * clean. The band check is the model's own invariant: implied sits inside
 * [band_lo, band_hi] on every row.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of board) {
    if (!slugs.has(r.slug)) return `row ${r.slug} is not one of the snapshot's protocols`;
    if (seen.has(r.slug)) return `row ${r.slug} appears twice`;
    seen.add(r.slug);
    if (typeof r.name !== 'string' || r.name.length === 0) return `row ${r.slug} has no name`;
    if (!Number.isInteger(r.rank) || r.rank < 1) return `row ${r.slug} has rank ${String(r.rank)}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) {
      return `row ${r.slug} has implied_value_usd ${String(r.implied_value_usd)}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${r.slug} holds ${Array.isArray(r.farm_steps) ? r.farm_steps.length : 'no'} farm steps`;
    }
    for (const s of r.farm_steps) {
      const t = typeof s === 'string' ? s.trim().length : 0;
      if (t < 20 || t > 600) return `row ${r.slug} has a farm step of ${t} characters`;
    }
    if (r.implied_value_usd < r.band_lo_usd || r.implied_value_usd > r.band_hi_usd) {
      return `row ${r.slug} has implied value outside its sensitivity band`;
    }
  }
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks are not 1..${board.length} exactly once each`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return 'implied value rises with rank';
    }
  }
  if (board.every((r) => r.implied_value_usd === board[0]!.implied_value_usd)) return 'every implied value is the same';
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}
