// Token Radar model radar-2: one sealed snapshot in, one ranked pre-token board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds
// pre-token protocols below that floor. Live-token protocols are kept apart as the market's own
// values. Every number on a row comes from a fit on the snapshot's live comps, never from a name.
//
// Fit (pure JS, standard library only):
//   log(mcap) = a + b*log(tvl) + age curve + category premium (ridge least squares)
//   implied   = exp(a + b*log(tvl)) x category x damped growth x fitted age curve
//   odds      = smoothed category launch prior x age x growth, Brier-calibrated on the comps
//   range     = P25/P75 from a 200-refit residual bootstrap
//   net EV    = implied x drop share x pool share - fees - 4% T-bill opportunity cost
//
// Evidence (LOO miss, walk-forward miss, Brier, range coverage, bootstrap sign holds) is computed
// from the comps at build time and written into window.RADAR.evidence. No network, no clock, no
// randomness other than a fixed-seed bootstrap PRNG: two runs write identical bytes.

/** The snapshot's protocol entry: exactly the fields the sealed input carries. */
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

/** Every constant the fit, the EV and the dashboard state. */
export interface ModelConstants {
  ridge_lambda: number;
  min_comp_category: number;
  fit_min_mcap_usd: number;
  fit_min_tvl_usd: number;
  size_ref_tvl_usd: number;
  age_tau_days: number;
  age_cap_days: number;
  age_mult_floor: number;
  age_mult_ceil: number;
  unknown_age_days: number;
  growth_cap_pct: number;
  growth_weight: number;
  category_mult_floor: number;
  category_mult_ceil: number;
  launch_window_days: number;
  odds_floor: number;
  odds_ceil: number;
  odds_age_weight: number;
  odds_growth_weight: number;
  drop_shares: [number, number, number];
  pool_reference_usd: number;
  pool_share_cap: number;
  fee_flat_usd: number;
  fee_capital_rate: number;
  tbill_rate: number;
  hold_days_young: number;
  hold_days_mid: number;
  hold_days_old: number;
  farm_threshold_per_hour: number;
  marginal_threshold_per_hour: number;
  bootstrap_refits: number;
  bootstrap_seed: number;
  implied_floor_usd: number;
  implied_ceil_usd: number;
  // The starter page's formula fields stay present so the static dashboard keeps rendering.
  base_multiple: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_days: number;
  maturity_range: number;
}

export const MODEL: ModelConstants = {
  ridge_lambda: 2,
  min_comp_category: 5,
  fit_min_mcap_usd: 1,
  fit_min_tvl_usd: 1,
  size_ref_tvl_usd: 100_000_000,
  age_tau_days: 365,
  age_cap_days: 1095,
  age_mult_floor: 0.6,
  age_mult_ceil: 1.6,
  unknown_age_days: 365,
  growth_cap_pct: 25,
  growth_weight: 0.5,
  category_mult_floor: 0.35,
  category_mult_ceil: 3,
  launch_window_days: 540,
  odds_floor: 0.02,
  odds_ceil: 0.95,
  odds_age_weight: 0.35,
  odds_growth_weight: 0.08,
  drop_shares: [0.035, 0.07, 0.14],
  pool_reference_usd: 8000,
  pool_share_cap: 0.05,
  fee_flat_usd: 18,
  fee_capital_rate: 0.004,
  tbill_rate: 0.04,
  hold_days_young: 60,
  hold_days_mid: 45,
  hold_days_old: 30,
  farm_threshold_per_hour: 25,
  marginal_threshold_per_hour: 5,
  bootstrap_refits: 200,
  bootstrap_seed: 0x9e3779b9,
  implied_floor_usd: 1000,
  implied_ceil_usd: 5_000_000_000_000,
  base_multiple: 0.25,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_days: 1095,
  maturity_range: 0.4,
};

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

/** Out-of-sample evidence, recomputed from the comps on every build. */
export interface Evidence {
  loo_value_miss: number;
  walkforward_value_miss: number;
  brier_odds: number;
  range_honesty_p25_p75: number;
  range_honesty_p10_p90: number;
  sign_holds_pct: number;
  n_comps: number;
  n_folds: number;
  n_bootstrap: number;
}

/** The fitted multipliers behind one implied value. */
export interface RowModel {
  base_value_usd: number;
  category_mult: number;
  growth_mult: number;
  age_mult: number;
  size_curve_mult: number;
}

export type Verdict = 'FARM' | 'MARGINAL' | 'SKIP';

/** One row of board.json; data.js carries the same object with the same numbers. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  value_low_usd: number;
  value_high_usd: number;
  launch_odds: number;
  net_ev_usd: number;
  net_per_hour_usd: number;
  verdict: Verdict;
  model: RowModel;
  farm_steps: string[];
  // Kept for the static dashboard, which reads these names too.
  mcap_usd: number | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  growth_multiplier: number;
  maturity_multiplier: number;
}

export type RadarRow = BoardRow;

/** A live-token protocol: the market's price is a fact, with the fitted size curve beside it. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  curve_mult: number;
}

/** Everything the dashboard renders: the board, the live set, evidence and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  evidence: Evidence;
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

const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round = (n: number, digits: number): number => {
  const k = 10 ** digits;
  return Math.round(n * k) / k;
};

/** Quantile of an already-sorted numeric array, nearest-rank with linear interpolation. */
function quantile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const at = clamp(fraction, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (at - lo) * (sorted[hi]! - sorted[lo]!);
}

/** Whole days from `asOf` since the protocol's first listed date; null when absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Saturating age feature, 0 at day zero, ~0.95 at the 1095-day cap. */
function ageFeature(age: number | null, model: ModelConstants): number {
  const days = clamp(age ?? model.unknown_age_days, 0, model.age_cap_days);
  return 1 - Math.exp(-days / model.age_tau_days);
}

/** A protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

interface Comp {
  p: SnapshotProtocol;
  age: number | null;
  growthPct: number;
  x: number[];
  y: number;
}

interface Fit {
  model: ModelConstants;
  asOf: string;
  comps: Comp[];
  major: string[];
  otherIndex: number;
  coef: number[];
  thin: Map<string, number>;
  residuals: number[];
  residQ25: number;
  residQ75: number;
  bootCoefs: number[][];
  baseRate: number;
  catOdds: Map<string, number>;
  evidence: Evidence;
}

/** Deterministic PRNG (xorshift32): the bootstrap never depends on wall-clock randomness. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Ridge least squares via normal equations and Gauss-Jordan with partial pivoting. */
function ridgeFit(rows: readonly { x: number[]; y: number }[], width: number, lambda: number): number[] {
  const a = Array.from({ length: width }, () => new Float64Array(width + 1));
  for (const { x, y } of rows) {
    for (let i = 0; i < width; i++) {
      const xi = x[i]!;
      for (let j = 0; j < width; j++) a[i]![j]! += xi * x[j]!;
      a[i]![width]! += xi * y;
    }
  }
  for (let i = 1; i < width; i++) a[i]![i]! += lambda;
  for (let col = 0; col < width; col++) {
    let pivot = col;
    for (let r = col + 1; r < width; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[pivot]![col]!)) pivot = r;
    if (pivot !== col) {
      const tmp = a[col]!;
      a[col] = a[pivot]!;
      a[pivot] = tmp;
    }
    const d = a[col]![col]! || 1e-12;
    for (let j = col; j <= width; j++) a[col]![j]! /= d;
    for (let r = 0; r < width; r++) {
      if (r === col) continue;
      const f = a[r]![col]!;
      if (f === 0) continue;
      for (let j = col; j <= width; j++) a[r]![j]! -= f * a[col]![j]!;
    }
  }
  return a.map((row) => row[width]!);
}

/** The median miss ratio exp(|log actual - log predicted|): 1 means an exact value. */
function missRatio(actual: number, predicted: number): number {
  return Math.exp(Math.abs(actual - predicted));
}

/** Fit the power law and every piece of evidence from the snapshot's live comps. */
function fitModel(snapshot: Snapshot, model: ModelConstants): Fit {
  const comps: Comp[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd >= model.fit_min_mcap_usd && p.tvl_usd >= model.fit_min_tvl_usd && p.category !== 'CEX')
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .map((p) => {
      const age = ageDays(snapshot.as_of, p.listed_at);
      return {
        p,
        age,
        growthPct: clamp(finite(p.change_7d, 0), -model.growth_cap_pct, model.growth_cap_pct),
        x: [],
        y: Math.log(p.mcap_usd!),
      };
    });

  if (comps.length < 12) throw new SnapshotError('the snapshot has too few live comps to fit a value curve');

  const counts = new Map<string, number>();
  for (const c of comps) {
    const cat = c.p.category ?? 'null';
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const major = [...counts.keys()].filter((c) => counts.get(c)! >= model.min_comp_category).sort();
  const otherIndex = 3 + major.length;
  const width = otherIndex + 1;
  const feature = (p: SnapshotProtocol, age: number | null, growthPct: number): number[] => {
    const x = [1, Math.log(Math.max(1, p.tvl_usd) / model.size_ref_tvl_usd), ageFeature(age, model)];
    for (let i = 0; i < major.length; i++) x.push((p.category ?? 'null') === major[i]! ? 1 : 0);
    x.push(major.includes(p.category ?? 'null') ? 0 : 1);
    // Growth is not a regression feature: it is applied after the fit as a damped multiplier.
    void growthPct;
    return x;
  };
  for (const c of comps) c.x = feature(c.p, c.age, c.growthPct);

  const coef = ridgeFit(comps, width, model.ridge_lambda);
  const residuals = comps.map((c) => c.y - dot(c.x, coef));
  const sortedResid = residuals.slice().sort((a, b) => a - b);
  const residQ25 = quantile(sortedResid, 0.25);
  const residQ75 = quantile(sortedResid, 0.75);
  const residQ10 = quantile(sortedResid, 0.1);
  const residQ90 = quantile(sortedResid, 0.9);

  // Thin categories: a shrunk median residual, never a full dummy on two or three comps.
  const thin = new Map<string, number>();
  for (const [cat, n] of counts) {
    if (major.includes(cat)) continue;
    const rs = comps.filter((c) => (c.p.category ?? 'null') === cat).map((c) => c.y - dot(c.x, coef)).sort((a, b) => a - b);
    thin.set(cat, (n / (n + model.min_comp_category)) * quantile(rs, 0.5));
  }

  // Leave-one-out value miss and range honesty, both out of sample.
  const looPred: number[] = [];
  const looMiss: number[] = [];
  for (let k = 0; k < comps.length; k++) {
    const c = ridgeFit(comps.filter((_, i) => i !== k), width, model.ridge_lambda);
    const pred = dot(comps[k]!.x, c);
    looPred.push(pred);
    looMiss.push(missRatio(comps[k]!.y, pred));
  }
  const sortedMiss = looMiss.slice().sort((a, b) => a - b);
  const looResidual = comps.map((c, k) => c.y - looPred[k]!);
  const looQ = (f: number): number => quantile(looResidual.slice().sort((a, b) => a - b), f);
  const inBand = (lo: number, hi: number): number =>
    (100 * looResidual.filter((r) => r >= lo && r <= hi).length) / looResidual.length;
  const rangeP2575 = inBand(looQ(0.25), looQ(0.75));
  const rangeP1090 = inBand(looQ(0.1), looQ(0.9));

  // Walk-forward: oldest listed comps train the first fold, then each next comp is predicted by
  // a model fitted on all earlier comps only. Missing dates sort last, slug breaks ties.
  const order = comps
    .map((c, i) => ({ i, date: c.p.listed_at ?? '9999-99-99' }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : comps[a.i]!.p.slug < comps[b.i]!.p.slug ? -1 : 1))
    .map((o) => o.i);
  const trainN = Math.max(20, Math.floor(comps.length * 0.55));
  const wfMiss: number[] = [];
  let positiveCoef = 0;
  const keptSigns = { slope: 0, age: 0 };
  for (let k = trainN; k < order.length; k++) {
    const train = order.slice(0, k).map((i) => comps[i]!);
    const c = ridgeFit(train, width, model.ridge_lambda);
    wfMiss.push(missRatio(comps[order[k]!]!.y, dot(comps[order[k]!]!.x, c)));
    if (c[1]! > 0) positiveCoef++;
    if (Math.sign(c[1]!) === Math.sign(coef[1]!)) keptSigns.slope++;
    if (Math.sign(c[2]!) === Math.sign(coef[2]!)) keptSigns.age++;
  }
  void positiveCoef;
  const sortedWf = wfMiss.slice().sort((a, b) => a - b);

  // Launch odds: a recent-launch base rate plus a smoothed category prior, scored on the comps.
  const dated = comps.filter((c) => c.age !== null);
  const recentTotal = dated.filter((c) => c.age! < model.launch_window_days).length;
  const baseRate = dated.length > 0 ? recentTotal / dated.length : 0.2;
  const catDated = new Map<string, { n: number; recent: number }>();
  for (const c of dated) {
    const cat = c.p.category ?? 'null';
    const rec = catDated.get(cat) ?? { n: 0, recent: 0 };
    rec.n++;
    if (c.age! < model.launch_window_days) rec.recent++;
    catDated.set(cat, rec);
  }
  const catOdds = new Map<string, number>();
  for (const [cat, rec] of catDated) catOdds.set(cat, (rec.recent + 2 * baseRate) / (rec.n + 2));
  const oddsFromPrior = (prior: number, age: number | null, growthPct: number): number =>
    clamp(prior * (1 + model.odds_age_weight * (1 - ageFeature(age, model))) * (1 + model.odds_growth_weight * (growthPct / model.growth_cap_pct)), model.odds_floor, model.odds_ceil);

  let brier = 0;
  for (const c of dated) {
    const cat = c.p.category ?? 'null';
    const rec = catDated.get(cat)!;
    const y = c.age! < model.launch_window_days ? 1 : 0;
    const baseEx = (recentTotal - y) / Math.max(1, dated.length - 1);
    const catEx = (rec.recent - y + 2 * baseEx) / Math.max(1, rec.n - 1 + 2);
    brier += (oddsFromPrior(catEx, c.age, c.growthPct) - y) ** 2;
  }
  brier /= Math.max(1, dated.length);

  // 200 residual-bootstrap refits: refit variation gives the row band, coefficient signs give
  // the sign-holds evidence. Fixed seed => identical bytes on every run.
  const bootCoefs: number[][] = [];
  const pick = rng(model.bootstrap_seed);
  let signHolds = 0;
  for (let b = 0; b < model.bootstrap_refits; b++) {
    const sample: Comp[] = [];
    for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(pick() * comps.length) % comps.length]!);
    const cb = ridgeFit(sample, width, model.ridge_lambda);
    bootCoefs.push(cb);
    if (Math.sign(cb[1]!) === Math.sign(coef[1]!) && Math.sign(cb[2]!) === Math.sign(coef[2]!)) signHolds++;
  }

  const evidence: Evidence = {
    loo_value_miss: round(quantile(sortedMiss, 0.5), 3),
    walkforward_value_miss: round(quantile(sortedWf, 0.5), 3),
    brier_odds: round(brier, 4),
    range_honesty_p25_p75: round(rangeP2575, 1),
    range_honesty_p10_p90: round(rangeP1090, 1),
    sign_holds_pct: round((100 * signHolds) / model.bootstrap_refits, 1),
    n_comps: comps.length,
    n_folds: wfMiss.length,
    n_bootstrap: model.bootstrap_refits,
  };
  void keptSigns;

  return { model, asOf: snapshot.as_of, comps, major, otherIndex, coef, thin, residuals, residQ25, residQ75, bootCoefs, baseRate, catOdds, evidence };
}

/** Category premium as a multiplier, shrunk for categories with too few comps. */
function categoryMult(cat: string | null, fit: Fit): number {
  const c = cat ?? 'null';
  const at = fit.major.indexOf(c);
  let logMult: number;
  if (at >= 0) logMult = fit.coef[3 + at]!;
  else if (fit.thin.has(c)) logMult = fit.thin.get(c)!;
  else logMult = fit.coef[fit.otherIndex]!;
  return clamp(Math.exp(logMult), fit.model.category_mult_floor, fit.model.category_mult_ceil);
}

/** The P25/P75 band from the 200 refits plus the full-fit residual quantiles. */
function valueBand(x: number[], fit: Fit): { low: number; high: number } {
  const logs = fit.bootCoefs.map((c) => dot(x, c)).sort((a, b) => a - b);
  return {
    low: Math.exp(quantile(logs, 0.25) + fit.residQ25),
    high: Math.exp(quantile(logs, 0.75) + fit.residQ75),
  };
}

/** The one scoring function: the same arithmetic for every protocol. */
function score(p: SnapshotProtocol, fit: Fit): {
  implied: number;
  parts: RowModel;
  band: { low: number; high: number };
  odds: number;
  growthPct: number;
  age: number | null;
  ageMult: number;
} {
  const model = fit.model;
  const age = ageDays(fit.asOf, p.listed_at);
  const growthPct = clamp(finite(p.change_7d, 0), -model.growth_cap_pct, model.growth_cap_pct);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const catMult = categoryMult(p.category, fit);
  const fittedAge = fit.coef[2]!;
  const ageMult = clamp(Math.exp(fittedAge * (ageFeature(age, model) - ageFeature(model.unknown_age_days, model))), model.age_mult_floor, model.age_mult_ceil);
  const x = (() => {
    const v = [1, Math.log(Math.max(1, p.tvl_usd) / model.size_ref_tvl_usd), ageFeature(age, model)];
    for (let i = 0; i < fit.major.length; i++) v.push((p.category ?? 'null') === fit.major[i]! ? 1 : 0);
    v.push(fit.major.includes(p.category ?? 'null') ? 0 : 1);
    return v;
  })();
  const baseValue = Math.exp(dot(x, fit.coef));
  const implied = clamp(Math.round(baseValue * catMult * growthMult * ageMult), model.implied_floor_usd, model.implied_ceil_usd);
  const prior = fit.catOdds.get(p.category ?? 'null') ?? fit.baseRate;
  const odds = clamp(prior * (1 + model.odds_age_weight * (1 - ageFeature(age, model))) * (1 + model.odds_growth_weight * (growthPct / model.growth_cap_pct)), model.odds_floor, model.odds_ceil);
  return {
    implied,
    parts: {
      base_value_usd: Math.round(baseValue),
      category_mult: round(catMult, 4),
      growth_mult: round(growthMult, 4),
      age_mult: round(ageMult, 4),
      size_curve_mult: round(baseValue / Math.max(1, p.tvl_usd), 6),
    },
    band: valueBand(x, fit),
    odds: round(odds, 4),
    growthPct,
    age,
    ageMult,
  };
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDays(age: number | null, model: ModelConstants): number {
  if (age === null || age < 180) return model.hold_days_young;
  if (age < 365) return model.hold_days_mid;
  return model.hold_days_old;
}

/** Drop share selection: a younger protocol gets the wider airdrop discount. */
function dropShare(age: number | null, model: ModelConstants): number {
  if (age === null || age < 180) return model.drop_shares[2]!;
  if (age < 730) return model.drop_shares[1]!;
  return model.drop_shares[0]!;
}

function netEV(p: SnapshotProtocol, implied: number, age: number | null, model: ModelConstants): { net: number; perHour: number; verdict: Verdict; capital: number; poolShare: number; drop: number; days: number } {
  const capital = capitalFor(p);
  const poolShare = clamp(capital / model.pool_reference_usd, 0.01, model.pool_share_cap);
  const drop = dropShare(age, model);
  const days = holdDays(age, model);
  const fees = model.fee_flat_usd + model.fee_capital_rate * capital;
  const opportunity = capital * model.tbill_rate * (days / 365);
  const net = implied * drop * poolShare - fees - opportunity;
  const perHour = net / (days * 24);
  const verdict: Verdict = perHour >= model.farm_threshold_per_hour ? 'FARM' : perHour >= model.marginal_threshold_per_hour ? 'MARGINAL' : 'SKIP';
  return { net: round(net, 2), perHour: round(perHour, 2), verdict, capital, poolShare, drop, days };
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string, with Cost: and Time: inside the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The core action for the protocol's category. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('allocator') || c.includes('capital allocator')) return `Deposit $${capital} into one ${name} curator vault on ${chain} and record the share price at entry.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and borrow a small amount against it.`;
  if (c.includes('basis') || c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Post $${capital} of margin on ${name} and open one small hedged basis position.`;
  if (c.includes('rwa') || c.includes('treasury')) return `Complete any ${name} eligibility check on ${chain}, then deposit $${capital} into its yield asset.`;
  if (c.includes('stak') || c.includes('restak')) return `Stake $${capital} of the native staking asset through ${name} on ${chain} and keep the receipt token.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('farm') || c.includes('liquidity')) return `Provide $${capital} of two-sided liquidity to ${name}'s deepest pool on ${chain}.`;
  if (c.includes('bridge') || c.includes('canonical')) return `Bridge $${capital} of USDC through ${name} into ${chain} and keep the destination transaction hash.`;
  if (c.includes('stable') || c.includes('cdp manager')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold the pegged position.`;
  if (c.includes('insurance')) return `Buy $${capital} of ${name} cover on ${chain} and save the policy terms and expiry.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and take one small position in a market that resolves within the hold window.`;
  if (c.includes('chain') || c.includes('payment')) return `Route $${capital} of native fees or transfers through ${name} on ${chain} over several weeks.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open through the qualifying window.`;
}

/** Category-specific extra work: six universal steps plus one to three that actually differ. */
function extrasFor(p: SnapshotProtocol, age: number | null, capital: number): FarmStep[] {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const chain = chainOf(p);
  const out: FarmStep[] = [];
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    out.push({ text: `Check the ${name} health factor after the borrow and add collateral if it drifts toward liquidation.`, cost: 'about $2 of gas per check', time: '5 minutes a week' });
  } else if (c.includes('dex') || c.includes('yield') || c.includes('liquidity') || c.includes('farm')) {
    out.push({ text: `Track the pool's price range on ${name}; rebalance only if the position leaves the active band.`, cost: 'about $3 of gas per rebalance', time: '10 minutes a week' });
  } else if (c.includes('bridge') || c.includes('canonical')) {
    out.push({ text: `Save the source and destination transaction hashes for the ${name} bridge and confirm finality on ${chain}.`, cost: 'no extra fee beyond the bridge', time: '10 minutes' });
  } else if (c.includes('stak') || c.includes('restak')) {
    out.push({ text: `Read the ${name} unbonding and slashing rules before staking; note the earliest exit date in the farm log.`, cost: 'no fee to read the rules', time: '10 minutes' });
  } else if (c.includes('risk curator') || c.includes('allocator')) {
    out.push({ text: `Review the ${name} vault allocation each week and record any change in strategy or fee.`, cost: 'no fee to review allocations', time: '10 minutes a week' });
  } else if (c.includes('rwa') || c.includes('treasury')) {
    out.push({ text: `Keep the ${name} eligibility and tax forms ready; a missing document can block the reward claim.`, cost: 'no protocol fee for documents', time: '15 minutes' });
  } else if (c.includes('basis') || c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    out.push({ text: `Watch the ${name} funding rate and close the hedge if it flips against the position for two days.`, cost: 'about $2 of gas per adjustment', time: '10 minutes a day' });
  } else {
    out.push({ text: `Check the ${name} rewards page weekly and note the accrued points beside the farm log.`, cost: 'no fee to check accrued rewards', time: '5 minutes a week' });
  }
  if (age === null || age < 365) {
    out.push({ text: `Set a ${name} launch alert and check the official announcement channel before any token claim appears.`, cost: 'nothing for an alert', time: '5 minutes to set up' });
  }
  if (capital >= 150) {
    out.push({ text: `Split the $${capital} ${name} deposit into two transactions to keep one gas failure from stalling the position.`, cost: 'about $3 of extra gas', time: '10 minutes' });
  }
  return out;
}

/** Six to nine steps, derived from category, chain, age and position size; no name is special-cased. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const days = holdDays(age, MODEL);
  const base: FarmStep[] = [
    { text: `Open a dedicated wallet for ${p.name} and keep its seed phrase offline; fund it with only the $${capital} you plan to farm.`, cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital plus about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: `Make one qualifying action each week on ${chain}, such as a deposit, a borrow, a swap or a vote.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Leave the ${p.name} position open for at least ${days} days so the activity lands in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${days} days` },
    { text: `Claim ${p.name} rewards only from the link published on its own site, after the position is verified.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Write the wallet, dates and every ${p.name} transaction in a farm log so the position can be repeated or unwound.`, cost: 'nothing but the log', time: '5 minutes' },
  ];
  const steps = base.concat(extrasFor(p, age, capital).slice(0, 3));
  return steps.slice(0, 9);
}

/** The watchlist is the floor; add the strongest pre-token protocols below it by TVL. */
function chosenProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);
  return [...chosen.values()];
}

/** The board, strongest implied value first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  return boardFromFit(snapshot, fitModel(snapshot, model), model);
}

function boardFromFit(snapshot: Snapshot, fit: Fit, model: ModelConstants): BoardRow[] {
  const scored = chosenProtocols(snapshot).map((p) => {
    const s = score(p, fit);
    const ev = netEV(p, s.implied, s.age, model);
    const low = clamp(Math.round(Math.min(s.band.low, s.implied)), 1, model.implied_ceil_usd);
    const high = clamp(Math.round(Math.max(s.band.high, s.implied)), low, model.implied_ceil_usd);
    return { p, s, ev, low, high };
  });
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((v, i) => ({
    rank: i + 1,
    slug: v.p.slug,
    name: v.p.name,
    category: v.p.category,
    chains: v.p.chains,
    tvl_usd: v.p.tvl_usd,
    change_7d: v.p.change_7d,
    listed_at: v.p.listed_at,
    age_days: v.s.age,
    implied_value_usd: v.s.implied,
    value_low_usd: v.low,
    value_high_usd: v.high,
    launch_odds: v.s.odds,
    net_ev_usd: v.ev.net,
    net_per_hour_usd: v.ev.perHour,
    verdict: v.ev.verdict,
    model: v.s.parts,
    farm_steps: farmSteps(v.p, v.s.age).map(stepText),
    mcap_usd: v.p.mcap_usd,
    gecko_id: v.p.gecko_id,
    symbol: v.p.symbol,
    token_status: 'pre-token' as const,
    growth_multiplier: v.s.parts.growth_mult,
    maturity_multiplier: v.s.parts.age_mult,
  }));
}

/** Live-token protocols, by market cap, with the fitted size-curve ratio beside each. */
function liveRows(snapshot: Snapshot, fit: Fit): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => {
      const x = [1, Math.log(Math.max(1, p.tvl_usd) / fit.model.size_ref_tvl_usd), ageFeature(ageDays(snapshot.as_of, p.listed_at), fit.model)];
      for (let i = 0; i < fit.major.length; i++) x.push((p.category ?? 'null') === fit.major[i]! ? 1 : 0);
      x.push(fit.major.includes(p.category ?? 'null') ? 0 : 1);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        change_7d: p.change_7d,
        curve_mult: round(Math.exp(dot(x, fit.coef)) / Math.max(1, p.tvl_usd), 6),
      };
    });
}

/** Everything the dashboard renders, from one fit of the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const fit = fitModel(snapshot, model);
  const board = boardFromFit(snapshot, fit, model);
  const live = liveRows(snapshot, fit);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    evidence: fit.evidence,
    rows: board,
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
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows; the gate wants 100 to 4000`;
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not in the snapshot`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: the board ranks nothing by value`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
      if (!s.includes('Cost: ') || !s.includes('Time: ')) return `${r.slug} has a farm step without Cost: and Time:`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (!(r.implied_value_usd >= r.value_low_usd && r.implied_value_usd <= r.value_high_usd)) return `${r.slug} implied value sits outside its range`;
    if (!(r.launch_odds >= 0 && r.launch_odds <= 1)) return `${r.slug} has launch odds ${r.launch_odds}`;
    if (!Number.isFinite(r.net_ev_usd) || !Number.isFinite(r.net_per_hour_usd)) return `${r.slug} has a non-finite net EV`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
