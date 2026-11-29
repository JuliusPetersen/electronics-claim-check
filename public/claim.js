// Core logic of the claim check. Pure functions, no DOM: the page and the tests use them.

export const LINES = [
  { id: "memory", name: "Memory chips" },
  { id: "logic", name: "Processors, controllers, other ICs" },
  { id: "discretes", name: "Diodes and transistors" },
  { id: "passives", name: "Capacitors and resistors" },
  { id: "pcb", name: "Bare printed circuit board" },
  { id: "connectors", name: "Connectors" },
  { id: "copper", name: "Copper (wire, busbars, foil)" },
  { id: "resin", name: "Plastics and resin (housing)" },
];

// A line counts as volatile when its default series left a +-15% band in at least a fifth of
// all 12-month windows since 2018 (findings.collars). For these a fixed 2027 price is a bet.
export function volatileLines(data) {
  const out = new Map();
  const collars = (data.findings && data.findings.collars) || {};
  for (const [line, sid] of Object.entries(data.primary || {})) {
    const c = collars[sid];
    if (c && c.breach_share["+-15%"] >= 0.2) out.set(line, c);
  }
  return out;
}

export function monthsOf(series) {
  return Object.keys(series.values).sort();
}

// Latest month of a series not after `asOf` (YYYY-MM), or null.
export function lastMonth(series, asOf) {
  const ms = monthsOf(series).filter((m) => !asOf || m <= asOf);
  return ms.length ? ms[ms.length - 1] : null;
}

// Percent change of a series from base month to its latest month (not after asOf).
export function move(series, base, asOf) {
  const b = series.values[base];
  const end = lastMonth(series, asOf);
  if (b == null || end == null || end <= base) return null;
  return { pct: (series.values[end] / b - 1) * 100, end };
}

export function parseNumber(text) {
  // accepts "1.234,5", "1,234.5", "18", "18 %", "-3,5"
  if (text == null) return NaN;
  let t = String(text).trim().replace(/[%€\s]/g, "");
  if (t === "") return NaN;
  const lastComma = t.lastIndexOf(","), lastDot = t.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    t = lastComma > lastDot ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else if (lastComma > -1) {
    // a single comma with 3 digits after it and more before reads as thousands (1,200)
    t = /^\-?\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  } else if (lastDot > -1 && /^\-?\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, ""); // German thousands: 1.200
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * input: { price, claimPct, base, asOf, volume, otherChangePct,
 *          shares: {lineId: percent}, choice: {lineId: seriesId}, cited: lineId|"general" }
 * data:  { series, primary, options }
 */
export function evaluate(input, data) {
  const errors = [];
  const price = Number(input.price);
  const claim = Number(input.claimPct);
  if (!(price > 0)) errors.push("Enter the current unit price, above zero.");
  if (!Number.isFinite(claim)) errors.push("Enter the increase the supplier asks for, in percent or as a new price.");
  if (Number.isFinite(claim) && (claim < -50 || claim > 300)) errors.push("The increase must be between -50% and +300%.");
  let shareSum = 0;
  for (const l of LINES) {
    const s = Number(input.shares[l.id] || 0);
    if (!(s >= 0 && s <= 100)) errors.push(`${l.name}: the share must be between 0 and 100%.`);
    shareSum += s || 0;
  }
  if (shareSum > 100.0001) errors.push(`The shares add up to ${round(shareSum, 1)}%. Lower them to 100% or less.`);
  if (shareSum === 0) errors.push("Enter at least one cost share, for example the memory share of the price.");
  const other = Number(input.otherChangePct || 0);
  if (!Number.isFinite(other) || other < -50 || other > 100) errors.push("The change for other costs must be between -50% and +100%.");
  if (errors.length) return { errors };

  const vol = volatileLines(data);
  const lines = [];
  const missing = [];
  for (const l of LINES) {
    const share = Number(input.shares[l.id] || 0);
    if (!share) continue;
    const sid = (input.choice && input.choice[l.id]) || data.primary[l.id];
    const series = data.series[sid];
    const m = series ? move(series, input.base, input.asOf) : null;
    if (!m) {
      missing.push(l.name);
      continue;
    }
    lines.push({ id: l.id, name: l.name, share, seriesId: sid, label: series.label, end: m.end,
                 movePct: m.pct, points: (share / 100) * m.pct, volatile: vol.has(l.id), collar: vol.get(l.id) || null });
  }
  if (missing.length) {
    return { errors: [`No price data for ${missing.join(", ")} at the base month ${input.base}. Pick a later base month.`] };
  }
  const otherShare = 100 - shareSum;
  const otherPoints = (otherShare / 100) * other;
  const supported = lines.reduce((a, l) => a + l.points, 0) + otherPoints;
  const gap = claim - supported;
  const volume = Number(input.volume) > 0 ? Number(input.volume) : 0;
  const result = {
    errors: [], lines, otherShare, otherPoints, supported, claim, gap,
    gapEurPerUnit: (gap / 100) * price, gapEurPerYear: volume ? (gap / 100) * price * volume : null,
    supportedPrice: price * (1 + supported / 100),
  };
  result.verdict = verdict(result, input.cited);
  result.clause = clause(result, input);
  return result;
}

const TOL = 1; // percentage points treated as rounding

export function verdict(r, cited) {
  const notes = [];
  let headline, kind;
  if (r.gap <= TOL) {
    kind = "supported";
    headline = r.gap < -TOL
      ? `Public prices support more than the claim: ${sfmt(r.supported)}% against ${sfmt(r.claim)}% asked.`
      : `Public prices support the claim: ${sfmt(r.supported)}% against ${sfmt(r.claim)}% asked.`;
  } else if (r.supported > TOL) {
    kind = "partly";
    headline = `Public prices support ${sfmt(r.supported)}% of the ${sfmt(r.claim)}% asked. Ask for evidence for the other ${fmt(r.gap)} points.`;
  } else {
    kind = "unsupported";
    headline = `Public prices support no increase (${sfmt(r.supported)}%). Ask for evidence for the ${sfmt(r.claim)}% asked.`;
  }
  if (cited && cited !== "general") {
    const l = r.lines.find((x) => x.id === cited);
    if (!l) notes.push("The supplier cites a cost line you gave no share. Ask what share of the price it is.");
    else if (Math.abs(l.movePct) < 3) notes.push(`${l.name} moved ${sfmt(l.movePct)}% since the base month, so it cannot explain the claim.`);
    else if (l.points < r.claim - TOL) notes.push(`${l.name} explains ${fmt(l.points)} points (its ${fmt(l.share)}% share times ${sfmt(l.movePct)}%), not the whole ${sfmt(r.claim)}%.`);
  }
  const vol = r.lines.filter((l) => l.volatile && l.share >= 5);
  if (vol.length) {
    const names = list(vol.map((l) => l.name.toLowerCase()));
    notes.push(`Put ${vol.length > 1 ? names + " each" : names} on its own index line with a quarterly review rather than in a fixed 2027 price: no model I tested forecast these 12 months ahead better than no change.`);
  }
  return { kind, headline, notes };
}

export function clause(r, input) {
  // lines that use the same series are one clause line
  const bySeries = new Map();
  // A customs unit value comes late, is revised and moves with the chip mix, so it is the fact base
  // for the negotiation, not a contract index. Those lines name a published price index instead.
  const contractIndex = (l) => l.seriesId.startsWith("uv_")
    ? `a published ${l.name.toLowerCase()} contract-price index agreed by both sides (cross-check: ${l.label})`
    : l.label;
  for (const l of r.lines) bySeries.set(contractIndex(l), (bySeries.get(contractIndex(l)) || 0) + l.share);
  const parts = [...bySeries].map(([label, share]) => `${fmt(share)}% × ${label}`);
  if (r.otherShare > 0) parts.push(`${fmt(r.otherShare)}% fixed`);
  const out = [
    `Price(t) = Base price × (1 + Σ share × (Index(t) / Index(${input.base}) − 1))`,
    `Shares: ${parts.join("; ")}.`,
    "Review every quarter. Use the latest index month published 30 days before the review date. Each line is recalculated on its own index, so a move in one line cannot be applied to the whole price.",
  ];
  for (const l of r.lines.filter((x) => x.collar)) {
    out.push(`${l.name}: adjust only when its index moved more than 5% since the last review. Per 12 months, cap the line at ${sfmt(l.collar.p90)}% and floor it at ${sfmt(l.collar.p10)}%, the 90th and 10th percentile of its 12-month moves since 2018 in the series above. Reopen the line if the cap is hit.`);
  }
  out.push("Both directions apply. When an index falls, the price falls by the same rule.");
  return out;
}

function list(a) {
  return a.length <= 1 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
}
export function round(x, d = 1) {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
export function fmt(x) {
  return Math.abs(round(x, 1)).toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
function sign(x) {
  return round(x, 1) < 0 ? "−" : "+";
}
export function sfmt(x) {
  return sign(x) + fmt(x);
}
