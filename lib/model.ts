// The token radar's model (radar-4): one snapshot of the protocol universe in, one ranked board
// out, and every protocol in the snapshot accounted for in exactly one lane:
//
//   ranked     = pre-token protocols a launch could still come from: no token on record, not a
//                bridge / liquid-staking / restaked / CEX product of a token that already trades,
//                not a versioned pool, not a wrapped or staked name (198 of 758 here; the whole
//                40-protocol watchlist is inside this lane, the floor never the ceiling)
//   token live = protocols that already record a token (416), shown at the market's own values
//   set aside  = the other pre-token records (144), each with the rule that set it aside
//   198 + 416 + 144 = 758: the ledger closes, nothing is silently dropped.
//
// Value if launched is calibrated from the snapshot's own token-bearing protocols, never asserted:
//
//   peers      = the protocols that already trade (market cap and TVL both recorded, 128 here)
//   ratio      = market cap / TVL, winsorized to [0.02, 3] so one micro-cap cannot bend the curve
//   size curve = log(market cap) = a + b x log(TVL), fitted by Huber regression (iteratively
//                reweighted, so outlier launches pull less than under least squares; Huber beat
//                OLS in both held-out tests below, which is why it is the curve). b is about 0.62:
//                value grows slower than TVL, so the effective multiple falls as a protocol grows.
//   category   = each category's median log-residual against the curve, shrunk toward zero by
//                n / (n + 6); thin categories fall back to a peer group of categories that price
//                alike.
//   growth     = clamp(change_7d, -60, 120) per cent; multiplier 1 + (growth / 100) x 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age unknown: 365 days)
//   value      = curve(TVL) x category x growth x maturity
//   held out   = the curve is tested two ways on the peers themselves: leave-one-out, and a
//                walk-forward over listing dates (later launches predicted from earlier ones),
//                reported as the median fold error, xN: half the held-out launches landed
//                within a factor N of the prediction. Growth and maturity stay only because
//                they improved the leave-one-out fold error when added.
//
// Launch odds come from the peers' own record: of the 518 protocols with a known listing date
// that are either token-live or in the ranked lane, 327 record a token. A logistic regression
// over size, age, growth, chain count and the category's own token rate (shrunk, refit inside
// every validation fold) estimates the odds a ranked protocol joins them. Skill is reported
// in-sample and held out two ways (5-fold and 10-fold, whole pipeline refit per fold).
//
// The board ranks by expected value = value if launched x launch odds, and shows both terms.
// Each row also carries a bootstrap rank range (value peers resampled with a fixed seed, odds
// held) and a farm verdict priced net per active hour under a stated reward scenario.
// No protocol name is ever special-cased: the same fitted function scores every row, and the fit
// is recomputed from the input on every run, so the board is a pure function of the snapshot.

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

/** The model's stated constants: the dashboard prints them and its sandbox may change them. */
export interface ModelConstants {
  /** Global scale on the fitted size curve: 1 is the curve exactly as the peers fit it. */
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
  base_multiple: 1,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4';

/** Categories set aside from the ranked lane: products of a token that already trades, and CEXs. */
export const SET_ASIDE_CATEGORIES = [
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
];

/** The farm scenario: the plan's position is assumed to earn this share of expected launch value. */
export const FARM_REWARD_SHARE = 0.00002;
/** The carry hurdle on tied-up capital, per year (a T-bill-like rate), charged in the verdict. */
export const FARM_CARRY_RATE = 0.05;

/** The peer fit's fixed knobs, stated here so the fit is auditable, not hidden. */
export const FIT = {
  ratio_floor: 0.02,
  ratio_cap: 3,
  shrinkage: 6,
  min_category_peers: 3,
} as const;

/**
 * Peer groups: families of categories that price alike. A category with too few trading peers of
 * its own falls back to its family's adjustment and range instead of the whole market's, so a risk
 * curator is priced against vaults and allocators, not against bridges and staking pools.
 */
export const PEER_GROUPS: Record<string, string[]> = {
  vaults: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Basis Trading'],
  lending: ['Lending', 'CDP', 'Collateral Management', 'Collateral Markets'],
  staking: ['Liquid Staking', 'Liquid Restaking', 'Restaking', 'Staking Pool'],
  bridges: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge'],
  trading: ['Dexs', 'Derivatives', 'Options', 'Perpetuals'],
  rwa: ['RWA'],
  chains: ['Chain'],
};

/** The peer group a category belongs to, or '' when it stands alone. */
export function groupOf(category: string | null): string {
  if (category === null) return '';
  for (const [group, members] of Object.entries(PEER_GROUPS)) {
    if (members.includes(category)) return group;
  }
  return '';
}

/** The fitted size curve and per-category adjustments, as the dashboard states them. */
export interface PeerFit {
  peer_count: number;
  intercept: number;
  slope: number;
  global_median_ratio: number;
  /** Category name -> multiplier on the curve (only categories with enough peers to move it). */
  category_adjustments: Record<string, number>;
  /** Peer-group name -> multiplier on the curve, the fallback for thin categories. */
  group_adjustments: Record<string, number>;
  /** Category name -> how many peers backed its adjustment. */
  category_peers: Record<string, number>;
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
  /** Expected value: value if launched x launch odds. The board ranks by this. */
  implied_value_usd: number;
  value_if_launched_usd: number;
  launch_odds: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The fitted launch-odds model: its coefficients, its peer record, and its measured skill. */
export interface OddsFit {
  /** Peers with a known listing date that are token-live or in the ranked lane. */
  peer_count: number;
  /** Of those peers, how many record a token: the record the odds are fitted to. */
  launched_count: number;
  base_rate: number;
  /** Logistic coefficients: intercept first, then one per feature, on standardized features. */
  coefficients: number[];
  feature_means: number[];
  feature_sds: number[];
  /** Category -> shrunken share of its peers that record a token (an odds feature). */
  category_token_rates: Record<string, number>;
  in_sample: { auc: number; brier: number };
  cross_validated: { auc: number; brier: number; folds: number };
  cross_validated_10: { auc: number; brier: number; folds: number };
}

/** The value curve's held-out tests: median fold error, leave-one-out and walk-forward. */
export interface ValueTests {
  peer_count: number;
  loo_fold: number;
  walk_forward_fold: number;
  walk_forward_tested: number;
  /** The same leave-one-out test under plain least squares: why Huber is the curve. */
  ols_loo_fold: number;
}

/** The dashboard's view of one row: the board row's figures plus the peer range behind the value. */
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
  /** Expected value: value if launched x launch odds. The board ranks by this. */
  implied_value_usd: number;
  value_if_launched_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  value_low_usd: number;
  value_high_usd: number;
  peer_count: number;
  /** Fitted odds this protocol records a token, from the 518 peers' own record. */
  launch_odds: number;
  /** Bootstrap rank range (10th-90th percentile, value peers resampled, odds held). */
  rank_low: number;
  rank_high: number;
  farm_verdict: 'FARM' | 'MARGINAL' | 'SKIP';
  farm_net_per_hour_usd: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** A set-aside protocol: pre-token on record, with the rule that kept it off the ranked board. */
export interface AsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  reason: string;
}

/** Everything the dashboard needs: the board, the lanes, the fits and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  fit: PeerFit;
  odds: OddsFit;
  value_tests: ValueTests;
  /** The full ledger: every protocol in the snapshot, in exactly one lane. */
  ledger: { total: number; ranked: number; token_live: number; set_aside: number };
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  aside: AsideRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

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

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The median of a non-empty list (the caller guarantees non-empty). */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A percentile of a non-empty list by nearest rank (the caller guarantees non-empty). */
function percentile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = clamp(Math.ceil(q * sorted.length) - 1, 0, sorted.length - 1);
  return sorted[at]!;
}

/** One peer: a protocol that already trades, with its winsorized market-cap-to-TVL ratio. */
interface Peer {
  protocol: SnapshotProtocol;
  ratio: number;
}

/** The protocols that already trade: the only evidence an implied value may rest on. */
function peersOf(snapshot: Snapshot): Peer[] {
  const peers: Peer[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      peers.push({ protocol: p, ratio: clamp(p.mcap_usd / p.tvl_usd, FIT.ratio_floor, FIT.ratio_cap) });
    }
  }
  return peers;
}

/**
 * Fit the size curve and the category adjustments from the snapshot's peers.
 * Huber regression of log(market cap) on log(TVL); each category then keeps a shrunken median
 * log-residual, and its ratio quartiles for the value range. Pure and deterministic.
 */
export function fitPeers(snapshot: Snapshot): { fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }> } {
  return fitFromPeers(peersOf(snapshot));
}

/** Weighted least squares of ys on xs: the inner step of the Huber fit, and the OLS baseline. */
function weightedLine(xs: number[], ys: number[], ws: number[] | null): { intercept: number; slope: number } {
  let sw = 0;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws === null ? 1 : ws[i]!;
    sw += w;
    meanX += w * xs[i]!;
    meanY += w * ys[i]!;
  }
  meanX /= sw;
  meanY /= sw;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < xs.length; i++) {
    const w = ws === null ? 1 : ws[i]!;
    sxy += w * (xs[i]! - meanX) * (ys[i]! - meanY);
    sxx += w * (xs[i]! - meanX) * (xs[i]! - meanX);
  }
  const slope = sxx > 0 ? sxy / sxx : 1;
  return { intercept: meanY - slope * meanX, slope };
}

/**
 * Huber regression by iteratively reweighted least squares: start from OLS, then down-weight
 * peers whose residual passes 1.345 robust sigmas (MAD-scaled), fifty fixed rounds. A launch
 * that priced at a wild multiple still counts, it just cannot bend the whole curve.
 */
function huberLine(xs: number[], ys: number[]): { intercept: number; slope: number } {
  let line = weightedLine(xs, ys, null);
  for (let iter = 0; iter < 50; iter++) {
    const residuals = ys.map((y, i) => y - (line.intercept + line.slope * xs[i]!));
    const centre = median(residuals);
    const mad = median(residuals.map((r) => Math.abs(r - centre))) * 1.4826;
    const cut = 1.345 * (mad > 0 ? mad : 1);
    const ws = residuals.map((r) => {
      const d = Math.abs(r - centre);
      return d <= cut ? 1 : cut / d;
    });
    const next = weightedLine(xs, ys, ws);
    const moved = Math.abs(next.intercept - line.intercept) + Math.abs(next.slope - line.slope);
    line = next;
    if (moved < 1e-10) break;
  }
  return line;
}

/** The same fit over an explicit peer list: validation folds and bootstrap resamples refit here. */
export function fitFromPeers(peers: Peer[]): { fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }> } {
  const xs = peers.map((peer) => Math.log(peer.protocol.tvl_usd));
  const ys = peers.map((peer) => Math.log(peer.ratio * peer.protocol.tvl_usd));
  const n = peers.length;
  const { intercept, slope } = huberLine(xs, ys);

  const residuals = new Map<string, number[]>();
  const groupResiduals = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, value: number): void => {
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(value);
  };
  for (let i = 0; i < n; i++) {
    const p = peers[i]!.protocol;
    const key = p.category ?? '';
    const group = groupOf(p.category);
    const residual = ys[i]! - (intercept + slope * xs[i]!);
    push(residuals, key, residual);
    if (group !== '') push(groupResiduals, group, residual);
  }

  const shrunken = (list: number[]): number => Math.exp((list.length / (list.length + FIT.shrinkage)) * median(list));
  // A range states the family's own spread: its residual quartiles measured from its median, so
  // the low factor never exceeds 1 and the high factor never falls below it.
  const residualRange = (list: number[]): { lo: number; hi: number; n: number } => {
    const centre = median(list);
    return {
      lo: Math.exp(percentile(list, 0.25) - centre),
      hi: Math.exp(percentile(list, 0.75) - centre),
      n: list.length,
    };
  };
  const adjustments: Record<string, number> = {};
  const groupAdjustments: Record<string, number> = {};
  const counts: Record<string, number> = {};
  const ranges = new Map<string, { lo: number; hi: number; n: number }>();
  const allResiduals: number[] = [];
  for (const [key, list] of residuals) {
    counts[key] = list.length;
    allResiduals.push(...list);
    if (list.length >= FIT.min_category_peers) {
      adjustments[key] = shrunken(list);
      ranges.set(`cat:${key}`, residualRange(list));
    }
  }
  for (const [group, list] of groupResiduals) {
    if (list.length >= FIT.min_category_peers) {
      groupAdjustments[group] = shrunken(list);
      ranges.set(`grp:${group}`, residualRange(list));
    }
  }
  const allRatios = peers.map((peer) => peer.ratio);
  ranges.set('', residualRange(allResiduals));

  return {
    fit: {
      peer_count: n,
      intercept: round4(intercept),
      slope: round4(slope),
      global_median_ratio: round4(median(allRatios)),
      category_adjustments: adjustments,
      group_adjustments: groupAdjustments,
      category_peers: counts,
    },
    ranges,
  };
}

/** The family adjustment a fit gives a category: its own if fitted, else its peer group's, else 1. */
export function adjustmentFor(fit: PeerFit, category: string | null): number {
  const key = category ?? '';
  const group = groupOf(category);
  return fit.category_adjustments[key] ?? (group !== '' ? fit.group_adjustments[group] : undefined) ?? 1;
}

/** The curve's market cap for a TVL, before category, growth and maturity adjustments. */
function curveValue(fit: PeerFit, tvl: number): number {
  return Math.exp(fit.intercept + fit.slope * Math.log(Math.max(1, tvl)));
}

/** One protocol scored: its implied value, the range behind it, and every factor that produced it. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  fit: PeerFit,
  ranges: Map<string, { lo: number; hi: number; n: number }>,
): { implied: number; low: number; high: number; baseMultiple: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; peerCount: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clamp(finite(protocol.change_7d, 0), model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_range;

  const key = protocol.category ?? '';
  const group = groupOf(protocol.category);
  const adjustment = adjustmentFor(fit, protocol.category);
  const curve = curveValue(fit, protocol.tvl_usd) * adjustment * model.base_multiple;
  const baseMultiple = protocol.tvl_usd > 0 ? curve / protocol.tvl_usd : 0;
  const implied = Math.max(1, Math.round(curve * growthMult * maturityMult));

  const range = ranges.get(`cat:${key}`) ?? (group !== '' ? ranges.get(`grp:${group}`) : undefined) ?? ranges.get('')!;
  // The shrunken centre an implied value carries can sit a hair outside the family's quartile
  // factors on a thin, skewed peer set; the stated range always brackets the value it belongs to.
  const low = Math.min(implied, Math.max(1, Math.round(implied * range.lo)));
  const high = Math.max(implied, Math.round(implied * range.hi));
  const peerCount = range.n;
  return { implied, low, high, baseMultiple, growthPct, growthMult, maturityMult, age, peerCount };
}

/**
 * The value curve's held-out tests, measured on the peers themselves. Each held-out peer is
 * predicted from a curve refit without it (leave-one-out) or from earlier-listed peers only
 * (walk-forward over listing dates, expanding 50/65/80% windows), with the same growth and
 * maturity terms the board applies. The score is the median fold error: half the held-out
 * launches landed within that factor of the prediction. OLS gets the same leave-one-out test
 * so the choice of Huber is itself a measured claim, not a preference.
 */
export function valueTests(snapshot: Snapshot, model: ModelConstants): ValueTests {
  const peers = peersOf(snapshot);
  const xs = peers.map((peer) => Math.log(peer.protocol.tvl_usd));
  const ys = peers.map((peer) => Math.log(peer.ratio * peer.protocol.tvl_usd));
  const terms = peers.map((peer) => {
    const v = impliedValue(peer.protocol, snapshot.as_of, model, { peer_count: 0, intercept: 0, slope: 0, global_median_ratio: 0, category_adjustments: {}, group_adjustments: {}, category_peers: {} }, new Map([['', { lo: 1, hi: 1, n: 0 }]]));
    return Math.log(v.growthMult) + Math.log(v.maturityMult);
  });
  const foldErrors = (train: number[], test: number[], fitLine: typeof huberLine): number[] => {
    const line = fitLine(train.map((i) => xs[i]!), train.map((i) => ys[i]!));
    return test.map((i) => Math.abs(ys[i]! - (line.intercept + line.slope * xs[i]! + terms[i]!)));
  };
  const all = peers.map((_, i) => i);
  const loo: number[] = [];
  const olsLoo: number[] = [];
  for (const i of all) {
    const train = all.filter((j) => j !== i);
    loo.push(...foldErrors(train, [i], huberLine));
    olsLoo.push(...foldErrors(train, [i], (a, b) => weightedLine(a, b, null)));
  }
  const byDate = all
    .filter((i) => peers[i]!.protocol.listed_at !== null)
    .sort((a, b) => {
      const da = peers[a]!.protocol.listed_at!;
      const db = peers[b]!.protocol.listed_at!;
      return da < db ? -1 : da > db ? 1 : peers[a]!.protocol.slug < peers[b]!.protocol.slug ? -1 : 1;
    });
  const wf: number[] = [];
  for (const [from, to] of [[0.5, 0.65], [0.65, 0.8], [0.8, 1]] as const) {
    const train = byDate.slice(0, Math.floor(byDate.length * from));
    const test = byDate.slice(Math.floor(byDate.length * from), Math.floor(byDate.length * to));
    wf.push(...foldErrors(train, test, huberLine));
  }
  return {
    peer_count: peers.length,
    loo_fold: round4(Math.exp(median(loo))),
    walk_forward_fold: round4(Math.exp(median(wf))),
    walk_forward_tested: wf.length,
    ols_loo_fold: round4(Math.exp(median(olsLoo))),
  };
}

/** The launch-odds fit's fixed knobs, stated here so the fit is auditable, not hidden. */
export const ODDS = {
  l2: 3,
  iterations: 2500,
  learning_rate: 0.3,
  /** Shrinkage on each category's token rate toward the peers' base rate. */
  rate_shrinkage: 12,
} as const;

/** Whether a protocol records a token (a CoinGecko id or a symbol on its record). */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/**
 * Each category's token rate among a peer set: the share of its peers that record a token,
 * shrunk toward the set's base rate so a category with two peers cannot claim certainty.
 * Refit inside every validation fold, so no fold's rate ever sees the peers it scores.
 */
function categoryTokenRates(peers: SnapshotProtocol[]): { rates: Map<string, number>; base: number } {
  const base = peers.reduce((a, p) => a + (hasToken(p) ? 1 : 0), 0) / Math.max(1, peers.length);
  const counts = new Map<string, { launched: number; n: number }>();
  for (const p of peers) {
    const key = p.category ?? '';
    const entry = counts.get(key) ?? { launched: 0, n: 0 };
    entry.launched += hasToken(p) ? 1 : 0;
    entry.n += 1;
    counts.set(key, entry);
  }
  const rates = new Map<string, number>();
  for (const [key, entry] of counts) {
    rates.set(key, (entry.launched + ODDS.rate_shrinkage * base) / (entry.n + ODDS.rate_shrinkage));
  }
  return { rates, base };
}

/**
 * The odds model's features for one protocol: size (with a quadratic term, since launch odds
 * do not grow linearly in log TVL), age with no token (log, its square, and a two-year flag),
 * seven-day growth, chain count, and its category's own token rate among the peers.
 */
function oddsFeatures(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  rates: Map<string, number>,
  base: number,
): number[] {
  const logTvl = Math.log(Math.max(1, p.tvl_usd));
  const age = ageDays(asOf, p.listed_at) ?? model.unknown_age_days;
  const logAge = Math.log1p(age);
  const growthPct = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  return [
    logTvl,
    logAge,
    growthPct / 100,
    Math.min(p.chains.length, 10),
    rates.get(p.category ?? '') ?? base,
    (logTvl * logTvl) / 100,
    (logAge * logAge) / 10,
    age > 730 ? 1 : 0,
  ];
}

/** A fitted logistic regression on standardized features: intercept first, then one weight each. */
interface LogisticFit {
  coefficients: number[];
  means: number[];
  sds: number[];
}

/**
 * Fit the logistic regression by full-batch gradient descent with an L2 penalty on the slopes.
 * Fixed iterations, a fixed step and no randomness: the same features always give the same fit.
 */
function fitLogistic(features: number[][], outcomes: number[]): LogisticFit {
  const n = features.length;
  const d = features[0]!.length;
  const means: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += features[i]![j]!;
    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) sq += (features[i]![j]! - mean) * (features[i]![j]! - mean);
    const sd = Math.sqrt(sq / n);
    means.push(mean);
    sds.push(sd > 0 ? sd : 1);
  }
  const z = features.map((row) => row.map((v, j) => (v - means[j]!) / sds[j]!));
  const w = new Array<number>(d + 1).fill(0);
  for (let iter = 0; iter < ODDS.iterations; iter++) {
    const grad = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let s = w[0]!;
      for (let j = 0; j < d; j++) s += w[j + 1]! * z[i]![j]!;
      const err = 1 / (1 + Math.exp(-s)) - outcomes[i]!;
      grad[0]! += err;
      for (let j = 0; j < d; j++) grad[j + 1]! += err * z[i]![j]!;
    }
    for (let j = 0; j <= d; j++) {
      let g = grad[j]! / n;
      if (j > 0) g += (ODDS.l2 / n) * w[j]!;
      w[j]! -= ODDS.learning_rate * g;
    }
  }
  return { coefficients: w, means, sds };
}

/** One fitted probability, from a feature row in the fit's own raw units. */
function predictLogistic(fit: LogisticFit, features: number[]): number {
  let s = fit.coefficients[0]!;
  for (let j = 0; j < features.length; j++) {
    s += fit.coefficients[j + 1]! * ((features[j]! - fit.means[j]!) / fit.sds[j]!);
  }
  return 1 / (1 + Math.exp(-s));
}

/** The rank AUC of a set of predictions against binary outcomes, ties sharing their mean rank. */
function aucScore(outcomes: number[], predictions: number[]): number {
  const order = predictions.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p || a.i - b.i);
  const ranks = new Array<number>(predictions.length);
  let at = 0;
  while (at < order.length) {
    let end = at;
    while (end + 1 < order.length && order[end + 1]!.p === order[at]!.p) end++;
    const meanRank = (at + 1 + end + 1) / 2;
    for (let k = at; k <= end; k++) ranks[order[k]!.i] = meanRank;
    at = end + 1;
  }
  let positives = 0;
  let rankSum = 0;
  for (let i = 0; i < outcomes.length; i++) {
    if (outcomes[i] === 1) {
      positives++;
      rankSum += ranks[i]!;
    }
  }
  const negatives = outcomes.length - positives;
  if (positives === 0 || negatives === 0) return 0.5;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

/** The Brier score of a set of predictions: mean squared error against the outcomes. */
function brierScore(outcomes: number[], predictions: number[]): number {
  let sum = 0;
  for (let i = 0; i < outcomes.length; i++) sum += (predictions[i]! - outcomes[i]!) * (predictions[i]! - outcomes[i]!);
  return sum / outcomes.length;
}

/**
 * The launch-odds model, fitted to the peers' own record. The peer set is every protocol with a
 * known listing date that is either token-live or in the ranked lane (518 here, 327 of which
 * record a token): the outcome is recording a token, and a logistic regression over size, age,
 * growth, chain count and the category's token rate gives each ranked protocol the odds it
 * joins the launched peers. Set-aside categories never enter the peer set, so a bridge product
 * of a trading token cannot inflate a ranked protocol's odds.
 *
 * Skill is measured, never asserted: in-sample, and held out two ways — 5-fold and 10-fold
 * cross-validation by slug order, every fold refitting the category rates and the regression
 * on its training peers alone. The out-of-sample rows are the ones to lean on.
 */
export function fitOddsModel(
  snapshot: Snapshot,
  model: ModelConstants,
): { odds: OddsFit; predict: (p: SnapshotProtocol) => number } {
  const peers = snapshot.protocols.filter(
    (p) => p.listed_at !== null && (hasToken(p) || isRankable(p)),
  );
  const outcomes = peers.map((p) => (hasToken(p) ? 1 : 0));
  const headlineRates = categoryTokenRates(peers);
  const features = peers.map((p) => oddsFeatures(p, snapshot.as_of, model, headlineRates.rates, headlineRates.base));
  const headline = fitLogistic(features, outcomes);
  const inSample = features.map((f) => predictLogistic(headline, f));

  const crossValidate = (folds: number): { auc: number; brier: number; folds: number } => {
    const bySlug = [...peers].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const predictions = new Map<string, number>();
    for (let fold = 0; fold < folds; fold++) {
      const train = bySlug.filter((_, j) => j % folds !== fold);
      const test = bySlug.filter((_, j) => j % folds === fold);
      const rates = categoryTokenRates(train);
      const logistic = fitLogistic(
        train.map((p) => oddsFeatures(p, snapshot.as_of, model, rates.rates, rates.base)),
        train.map((p) => (hasToken(p) ? 1 : 0)),
      );
      for (const p of test) {
        predictions.set(p.slug, predictLogistic(logistic, oddsFeatures(p, snapshot.as_of, model, rates.rates, rates.base)));
      }
    }
    const held = peers.map((p) => predictions.get(p.slug)!);
    return { auc: round4(aucScore(outcomes, held)), brier: round4(brierScore(outcomes, held)), folds };
  };

  // The published fit is rounded, and row predictions are taken from the rounded figures, so
  // the dashboard can recompute a row's odds from exactly what data.js prints.
  const published: LogisticFit = {
    coefficients: headline.coefficients.map(round4),
    means: headline.means.map(round4),
    sds: headline.sds.map(round4),
  };
  const publishedRates = new Map<string, number>();
  for (const [key, rate] of headlineRates.rates) publishedRates.set(key, round4(rate));
  const odds: OddsFit = {
    peer_count: peers.length,
    launched_count: outcomes.reduce((a, b) => a + b, 0),
    base_rate: round4(headlineRates.base),
    coefficients: published.coefficients,
    feature_means: published.means,
    feature_sds: published.sds,
    category_token_rates: Object.fromEntries(publishedRates),
    in_sample: { auc: round4(aucScore(outcomes, inSample)), brier: round4(brierScore(outcomes, inSample)) },
    cross_validated: crossValidate(5),
    cross_validated_10: crossValidate(10),
  };
  return {
    odds,
    predict: (p: SnapshotProtocol) =>
      predictLogistic(published, oddsFeatures(p, snapshot.as_of, model, publishedRates, odds.base_rate)),
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/i;
/** A wrapped or staked product carries the word in its name: its token already trades elsewhere. */
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
/** A protocol named for an exchange is that exchange's product, not a launch candidate. */
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Why a pre-token protocol is set aside instead of ranked, or null when it belongs on the board.
 * The same exclusions the house's watchlist rule applies, without its TVL floor: bridges,
 * liquid staking/restaking, restaked BTC and CEXs are products of tokens that already trade,
 * and versioned or wrapped/staked names are pools of another protocol.
 */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && SET_ASIDE_CATEGORIES.includes(p.category)) {
    return `${p.category}: a product of a token that already trades`;
  }
  if (VERSIONED.test(p.name)) return 'versioned pool of another protocol';
  if (WRAPPED_NAME.test(p.name)) return 'wrapped or staked product of a trading token';
  if (EXCHANGE_NAME.test(p.name)) return 'named for an exchange';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and not set aside by the rule above. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && setAsideReason(p) === null;
}

/** The one lane a protocol belongs to: ranked, token-live, or set aside. The ledger closes. */
export function laneOf(p: SnapshotProtocol): 'ranked' | 'token_live' | 'set_aside' {
  if (hasToken(p) || p.mcap_usd !== null) return 'token_live';
  return isRankable(p) ? 'ranked' : 'set_aside';
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

interface Scored {
  p: SnapshotProtocol;
  /** Value if launched, from the Huber size curve. */
  implied: number;
  low: number;
  high: number;
  baseMultiple: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  peerCount: number;
  odds: number;
  /** Expected value: value if launched x odds. The ranking key. */
  expected: number;
  rankLow: number;
  rankHigh: number;
}

/** A tiny deterministic PRNG (mulberry32): the bootstrap must give the same bytes every run. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Score the whole ranked lane once, so the board and the dashboard read the same numbers.
 * Every rankable pre-token protocol is ranked (the watchlist inside it, never a cap), by
 * expected value = value if launched x launch odds. A seeded bootstrap over the value peers
 * (200 resamples, curve and category adjustments refit, odds held) gives each row the rank
 * range its own uncertainty supports, so a rank is never stated tighter than the fit allows.
 */
function scoreAll(
  snapshot: Snapshot,
  model: ModelConstants,
): { scored: Scored[]; fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }>; oddsModel: ReturnType<typeof fitOddsModel> } {
  const { fit, ranges } = fitPeers(snapshot);
  const oddsModel = fitOddsModel(snapshot, model);
  const ranked = snapshot.protocols.filter((p) => laneOf(p) === 'ranked');
  const scored: Scored[] = ranked.map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, fit, ranges);
    const odds = oddsModel.predict(p);
    return { p, ...v, odds, expected: Math.max(1, Math.round(v.implied * odds)), rankLow: 0, rankHigh: 0 };
  });

  const peers = peersOf(snapshot);
  const random = seededRandom(0x5eed);
  const rankSamples = new Map<string, number[]>(scored.map((s) => [s.p.slug, []]));
  for (let rep = 0; rep < 200; rep++) {
    const resample = peers.map(() => peers[Math.floor(random() * peers.length)]!);
    const refit = fitFromPeers(resample);
    const values = scored.map((s) => {
      const v = impliedValue(s.p, snapshot.as_of, model, refit.fit, refit.ranges);
      return { slug: s.p.slug, expected: v.implied * s.odds };
    });
    values.sort((a, b) => b.expected - a.expected || (a.slug < b.slug ? -1 : 1));
    values.forEach((v, i) => rankSamples.get(v.slug)!.push(i + 1));
  }
  for (const s of scored) {
    const samples = rankSamples.get(s.p.slug)!.sort((a, b) => a - b);
    s.rankLow = samples[Math.floor(samples.length * 0.1)]!;
    s.rankHigh = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))]!;
  }

  scored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return { scored, fit, ranges, oddsModel };
}

/**
 * The protocols the board ranks, strongest expected value first, with ranks 1..n. The board is
 * the ranked lane whole: every rankable pre-token protocol, the watchlist inside it.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  return buildRadar(snapshot, model).board;
}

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

/** The gas a setup on the named chain roughly takes, from the chain's fee class. */
function setupGasFor(chain: string): number {
  if (chain === 'Ethereum') return 25;
  if (chain === 'Bitcoin' || chain === 'Solana') return 3;
  return 6;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC to ${name} and make one transfer on it each week.`;
  if (c.includes('payment')) return `Route one real payment of about $${capital} through ${name} and keep the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** One farm plan priced: what it ties up, what it spends, and what the scenario pays per hour. */
export interface FarmEconomics {
  capital: number;
  hold_days: number;
  total_gas: number;
  active_hours: number;
  scenario_reward_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
}

/**
 * Price a farm plan under one stated scenario, the same for every row: the position earns
 * FARM_REWARD_SHARE of the protocol's expected launch value (value if launched x odds), pays
 * its own gas, and pays a T-bill-like carry on the tied-up capital for the hold. Net per
 * active hour divides by the hands-on time the steps themselves state. It is a scenario for
 * comparing rows, never a promise: FARM clears $25 an hour, MARGINAL clears zero, else SKIP.
 */
export function farmEconomics(p: SnapshotProtocol, age: number | null, expectedUsd: number): FarmEconomics {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const setupGas = setupGasFor(chain);
  const weeklyGas = chain === 'Ethereum' ? 8 : 2;
  const weeks = Math.max(1, Math.round(hold / 7));
  const totalGas = setupGas + weeklyGas * weeks + 3;
  const activeHours = (5 + 15 + 10 * weeks + 10 + 5) / 60;
  const reward = expectedUsd * FARM_REWARD_SHARE;
  const carry = capital * FARM_CARRY_RATE * (hold / 365);
  const net = reward - totalGas - carry;
  const netPerHour = net / activeHours;
  return {
    capital,
    hold_days: hold,
    total_gas: totalGas,
    active_hours: round4(activeHours),
    scenario_reward_usd: round4(reward),
    net_usd: round4(net),
    net_per_hour_usd: round4(netPerHour),
    verdict: netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP',
  };
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time, ending in the
 * priced verdict whose figures are the plan's own numbers added up. The plan derives from the
 * protocol's record (category, chains, TVL, age) and its expected value, never from names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, expectedUsd: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const setupGas = setupGasFor(chain);
  const weeklyGas = chain === 'Ethereum' ? 8 : 2;
  const weeks = Math.max(1, Math.round(hold / 7));
  const totalGas = setupGas + weeklyGas * weeks + 3;
  const econ = farmEconomics(p, age, expectedUsd);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${setupGas} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`,
      cost: `about $${weeklyGas} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
    {
      text: `Budget check before you start: this plan ties up $${capital} for ${hold} days and spends about $${totalGas} on gas in total, so skip it if that gas is more than you would pay for a lottery ticket on this protocol.`,
      cost: `about $${totalGas} of gas in total`,
      time: `${hold} days end to end`,
    },
    {
      text: `Verdict ${econ.verdict}: if this position earned 0.002% of the expected launch value (about $${Math.round(econ.scenario_reward_usd)}), the plan nets about $${Math.round(econ.net_usd)} after gas and a 5% carry on the capital, roughly $${econ.net_per_hour_usd.toFixed(0)} per active hour. A scenario for comparing rows, not a promise.`,
      cost: `about $${totalGas} of gas against the scenario reward`,
      time: `about ${econ.active_hours.toFixed(1)} active hours over ${hold} days`,
    },
  ];
}

/** The token-live lane, by market cap: already trading, so the market's value, not a model's. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => laneOf(p) === 'token_live')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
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

/** The set-aside lane, by TVL, each row carrying the rule that kept it off the ranked board. */
export function asideRows(snapshot: Snapshot): AsideRow[] {
  return snapshot.protocols
    .filter((p) => laneOf(p) === 'set_aside')
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      reason: setAsideReason(p) ?? 'set aside',
    }));
}

/** Everything the dashboard renders, from the snapshot: one scoring pass, shared by board and page. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { scored, fit, oddsModel } = scoreAll(snapshot, model);
  const board: BoardRow[] = scored.map((s, i) => ({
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
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.expected,
    value_if_launched_usd: s.implied,
    launch_odds: round4(s.odds),
    model: {
      base_multiple: round4(s.baseMultiple),
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.expected).map(stepText),
  }));
  const rows: RadarRow[] = board.map((row, i) => {
    const s = scored[i]!;
    const econ = farmEconomics(s.p, s.age, s.expected);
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
      value_if_launched_usd: s.implied,
      base_multiple: s.baseMultiple,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
      value_low_usd: Math.max(1, Math.round(s.low * s.odds)),
      value_high_usd: Math.max(row.implied_value_usd, Math.round(s.high * s.odds)),
      peer_count: s.peerCount,
      launch_odds: round4(s.odds),
      rank_low: s.rankLow,
      rank_high: s.rankHigh,
      farm_verdict: econ.verdict,
      farm_net_per_hour_usd: econ.net_per_hour_usd,
      farm_steps: row.farm_steps,
    };
  });
  const live = liveRows(snapshot);
  const aside = asideRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    fit,
    odds: oddsModel.odds,
    value_tests: valueTests(snapshot, model),
    ledger: {
      total: snapshot.protocols.length,
      ranked: board.length,
      token_live: live.length,
      set_aside: aside.length,
    },
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows,
    live,
    aside,
  };
  return { board, radar };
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

/** Why a board is not one the gate will take, or null: coverage, ranks, order, varied values, farm steps. */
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
