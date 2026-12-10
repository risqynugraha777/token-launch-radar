// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol
// is pre-token when its record carries no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown at the market's own values, never mixed
// into the ranked board.
//
// Implied value is calibrated from the snapshot's own token-bearing protocols, never asserted:
//
//   peers      = the protocols that already trade (market cap and TVL both recorded)
//   ratio      = market cap / TVL, winsorized to [0.02, 3] so one micro-cap cannot bend the curve
//   size curve = log(market cap) = a + b x log(TVL), fitted by least squares over the peers.
//                In this snapshot b is about 0.64: value grows slower than TVL, so the effective
//                multiple falls as a protocol gets bigger (peer medians: 0.65x under $13M of TVL,
//                0.29x in the middle band, 0.05x above $80M).
//   category   = each category's median log-residual against the curve, shrunk toward zero by
//                n / (n + 6): a category with two peers barely moves the curve, one with fifteen
//                moves it almost fully.
//   growth     = clamp(change_7d, -60, 120) per cent; multiplier 1 + (growth / 100) x 0.5
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age unknown: 365 days)
//   implied    = max(1, round(curve(TVL) x category x growth x maturity x scale))
//
// The value range on each row is the fitted value spread by the peer group's own residuals
// against the curve, 25th to 75th percentile: how far actual launches in its family landed from
// the curve, applied to its own figure. Residuals are size-adjusted by construction, so a large
// protocol's range is not stretched by small protocols' multiples.
//
// Each row also carries launch odds: a logistic regression fitted on the same peers, over size,
// family strength and growth, for the odds that a launch clears the peers' median value-to-TVL
// bar. Its skill is reported with it — in-sample, five-fold cross-validated and walk-forward over
// listing dates, every fold refitting the whole pipeline on its training peers alone — so the
// number a reader leans on is the out-of-sample one, not the fit's own memory.
// No protocol name is ever special-cased: the same fitted function scores every row, and the fit is
// recomputed from the input on every run, so the board is a pure function of the snapshot.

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
export const MODEL_VERSION = 'radar-3';

/** How many pre-token protocols below the watchlist floor the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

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

/** The fitted launch-odds model: its coefficients, its bar, and its honestly measured skill. */
export interface OddsFit {
  peer_count: number;
  /** The bar a launch must clear: the peers' median winsorized market-cap-to-TVL ratio. */
  threshold_ratio: number;
  /** How often the peers themselves cleared the bar. */
  base_rate: number;
  /** Logistic coefficients: intercept first, then one per feature, on standardized features. */
  coefficients: number[];
  feature_means: number[];
  feature_sds: number[];
  in_sample: { auc: number; brier: number };
  cross_validated: { auc: number; brier: number; folds: number };
  walk_forward: { auc: number; brier: number; folds: number; tested: number };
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
  implied_value_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  value_low_usd: number;
  value_high_usd: number;
  peer_count: number;
  /** The fitted odds that this protocol's launch clears the peer-median value-to-TVL bar. */
  launch_odds: number;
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

/** Everything the dashboard needs: the board, the live set, the fit and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  fit: PeerFit;
  odds: OddsFit;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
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
 * Least squares on log(market cap) against log(TVL); each category then keeps a shrunken median
 * log-residual, and its ratio quartiles for the value range. Pure and deterministic.
 */
export function fitPeers(snapshot: Snapshot): { fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }> } {
  return fitFromPeers(peersOf(snapshot));
}

/**
 * The same fit over an explicit peer list: the odds model's validation folds refit the curve on
 * training peers only, so no fold ever sees the peers it is scored on.
 */
export function fitFromPeers(peers: Peer[]): { fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }> } {
  const xs = peers.map((peer) => Math.log(peer.protocol.tvl_usd));
  const ys = peers.map((peer) => Math.log(peer.ratio * peer.protocol.tvl_usd));
  const n = peers.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - meanX) * (ys[i]! - meanY);
    sxx += (xs[i]! - meanX) * (xs[i]! - meanX);
  }
  const slope = sxx > 0 ? sxy / sxx : 1;
  const intercept = meanY - slope * meanX;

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

/** The launch-odds fit's fixed knobs, stated here so the fit is auditable, not hidden. */
export const ODDS = {
  l2: 1,
  iterations: 3000,
  learning_rate: 0.3,
  folds: 5,
} as const;

/**
 * The odds model's features for one protocol under one peer fit: its size, the strength of the
 * family it would launch into (the fit's log adjustment for its category or peer group), and its
 * seven-day growth. Age is deliberately not a feature: it already prices the implied value's
 * maturity multiplier, and in validation it made the odds worse out of sample, not better.
 */
function oddsFeatures(fit: PeerFit, p: SnapshotProtocol, model: ModelConstants): number[] {
  const growthPct = clamp(finite(p.change_7d, 0), model.growth_floor, model.growth_cap);
  return [Math.log(Math.max(1, p.tvl_usd)), Math.log(adjustmentFor(fit, p.category)), growthPct / 100];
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
 * The launch-odds model. The bar is the peers' own median winsorized market-cap-to-TVL ratio: a
 * launch clears it when its token trades at at least that strength against its TVL. A logistic
 * regression over the peers — size, family strength and growth — gives each pre-token protocol
 * the odds its own launch clears the same bar.
 *
 * The reported skill is measured, never asserted, and the out-of-sample figures are honest ones:
 * every validation fold refits everything it scores with (the size curve, the family
 * adjustments, the bar and the regression) on its training peers only. Cross-validation splits
 * the peers into five folds by slug order; the walk-forward sorts them by listing date and
 * predicts each later block from the earlier ones, the way the radar will meet future launches.
 */
export function fitOddsModel(
  snapshot: Snapshot,
  headlineFit: PeerFit,
  model: ModelConstants,
): { odds: OddsFit; predict: (p: SnapshotProtocol) => number } {
  const peers = peersOf(snapshot);
  const threshold = median(peers.map((peer) => peer.ratio));
  const outcomes = peers.map((peer) => (peer.ratio >= threshold ? 1 : 0));
  const features = peers.map((peer) => oddsFeatures(headlineFit, peer.protocol, model));
  const headline = fitLogistic(features, outcomes);
  const inSample = peers.map((_, i) => predictLogistic(headline, features[i]!));

  // Predict one peer from a training set, with every fitted quantity refit on that set alone.
  const refitPredict = (train: Peer[], target: Peer): number => {
    const { fit } = fitFromPeers(train);
    const bar = median(train.map((peer) => peer.ratio));
    const trainFeatures = train.map((peer) => oddsFeatures(fit, peer.protocol, model));
    const trainOutcomes = train.map((peer) => (peer.ratio >= bar ? 1 : 0));
    const logistic = fitLogistic(trainFeatures, trainOutcomes);
    return predictLogistic(logistic, oddsFeatures(fit, target.protocol, model));
  };

  // Five-fold cross-validation, folds dealt by slug order so the split is a pure function too.
  const bySlug = [...peers].sort((a, b) => (a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0));
  const cvPredictions = new Array<number>(peers.length);
  bySlug.forEach((peer, i) => {
    const fold = i % ODDS.folds;
    const train = bySlug.filter((_, j) => j % ODDS.folds !== fold);
    cvPredictions[peers.indexOf(peer)] = refitPredict(train, peer);
  });
  const cvOutcomes = peers.map((peer) => (peer.ratio >= threshold ? 1 : 0));

  // Walk-forward over listing dates: each later block is scored by a model that saw only earlier
  // launches, on an expanding window (50%, then 65%, then 80% of the peers as training).
  const byDate = [...peers].sort((a, b) => {
    const da = a.protocol.listed_at ?? '9999';
    const db = b.protocol.listed_at ?? '9999';
    if (da !== db) return da < db ? -1 : 1;
    return a.protocol.slug < b.protocol.slug ? -1 : a.protocol.slug > b.protocol.slug ? 1 : 0;
  });
  const wfPredictions: number[] = [];
  const wfOutcomes: number[] = [];
  const cuts = [0.5, 0.65, 0.8];
  for (let c = 0; c < cuts.length; c++) {
    const from = Math.floor(byDate.length * cuts[c]!);
    const to = c + 1 < cuts.length ? Math.floor(byDate.length * cuts[c + 1]!) : byDate.length;
    const train = byDate.slice(0, from);
    for (let i = from; i < to; i++) {
      wfPredictions.push(refitPredict(train, byDate[i]!));
      wfOutcomes.push(byDate[i]!.ratio >= threshold ? 1 : 0);
    }
  }

  // The published fit is rounded, and the row predictions are taken from the rounded figures, so
  // the dashboard can recompute a row's odds from exactly what data.js prints.
  const published: LogisticFit = {
    coefficients: headline.coefficients.map(round4),
    means: headline.means.map(round4),
    sds: headline.sds.map(round4),
  };
  const odds: OddsFit = {
    peer_count: peers.length,
    threshold_ratio: round4(threshold),
    base_rate: round4(outcomes.reduce((a, b) => a + b, 0) / outcomes.length),
    coefficients: published.coefficients,
    feature_means: published.means,
    feature_sds: published.sds,
    in_sample: { auc: round4(aucScore(outcomes, inSample)), brier: round4(brierScore(outcomes, inSample)) },
    cross_validated: {
      auc: round4(aucScore(cvOutcomes, cvPredictions)),
      brier: round4(brierScore(cvOutcomes, cvPredictions)),
      folds: ODDS.folds,
    },
    walk_forward: {
      auc: round4(aucScore(wfOutcomes, wfPredictions)),
      brier: round4(brierScore(wfOutcomes, wfPredictions)),
      folds: cuts.length,
      tested: wfOutcomes.length,
    },
  };
  return { odds, predict: (p: SnapshotProtocol) => predictLogistic(published, oddsFeatures(headlineFit, p, model)) };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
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
  implied: number;
  low: number;
  high: number;
  baseMultiple: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  peerCount: number;
}

/** Score every chosen protocol once, so the board and the dashboard read the same numbers. */
function scoreAll(snapshot: Snapshot, model: ModelConstants): { scored: Scored[]; fit: PeerFit; ranges: Map<string, { lo: number; hi: number; n: number }> } {
  const { fit, ranges } = fitPeers(snapshot);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug the house named stays on the board.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols below the watchlist floor, by TVL, capped.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, fit, ranges);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return { scored, fit, ranges };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const { scored } = scoreAll(snapshot, model);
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
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: round4(s.baseMultiple),
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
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

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, ending in a budget
 * check whose figures are the plan's own numbers added up. The plan derives from the protocol's
 * record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const setupGas = setupGasFor(chain);
  const weeklyGas = chain === 'Ethereum' ? 8 : 2;
  const weeks = Math.max(1, Math.round(hold / 7));
  const totalGas = setupGas + weeklyGas * weeks + 3;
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
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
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

/** Everything the dashboard renders, from the snapshot: one scoring pass, shared by board and page. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { scored, fit } = scoreAll(snapshot, model);
  const oddsModel = fitOddsModel(snapshot, fit, model);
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
    implied_value_usd: s.implied,
    model: {
      base_multiple: round4(s.baseMultiple),
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
  const rows: RadarRow[] = board.map((row, i) => {
    const s = scored[i]!;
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
      base_multiple: s.baseMultiple,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
      value_low_usd: s.low,
      value_high_usd: s.high,
      peer_count: s.peerCount,
      launch_odds: round4(oddsModel.predict(s.p)),
      farm_steps: row.farm_steps,
    };
  });
  const live = liveRows(snapshot);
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
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows,
    live,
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
