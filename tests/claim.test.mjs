// Run: ~/.local/node/bin/node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate, move, parseNumber, lastMonth } from "../public/claim.js";

const data = JSON.parse(readFileSync(new URL("../public/data.json", import.meta.url)));
const flat = (v) => ({ label: "flat", values: { "2025-06": 100, "2025-07": 100, "2026-08": 100 } });
const up = (to) => ({ label: "up", values: { "2025-06": 100, "2026-08": to } });

function toy(series) {
  const primary = { memory: "m", logic: "f", discretes: "f", passives: "f", pcb: "f", connectors: "f", copper: "c", resin: "f" };
  const findings = { collars: { m: { breach_share: { "+-15%": 0.4 }, p10: -18, p90: 38 } } };
  return { series: { m: up(300), f: flat(), c: up(130), ...series }, primary, options: {}, findings };
}
const base = { price: 100, claimPct: 25, base: "2025-06", asOf: null, volume: 1000, otherChangePct: 0, shares: {}, choice: {}, cited: "memory" };

test("memory share times memory move, nothing else moves", () => {
  const r = evaluate({ ...base, shares: { memory: 10, logic: 40 } }, toy());
  assert.equal(r.errors.length, 0);
  assert.equal(Math.round(r.supported * 10) / 10, 20); // 10% * +200%
  assert.equal(Math.round(r.gap * 10) / 10, 5);
  assert.equal(r.verdict.kind, "partly");
  assert.equal(Math.round(r.gapEurPerYear), 5000);
});

test("claim within one point counts as supported", () => {
  const r = evaluate({ ...base, claimPct: 20.5, shares: { memory: 10 } }, toy());
  assert.equal(r.verdict.kind, "supported");
});

test("a cited line that did not move is called out", () => {
  const r = evaluate({ ...base, cited: "resin", shares: { memory: 10, resin: 20 } }, toy());
  assert.ok(r.verdict.notes.some((n) => n.includes("cannot explain")));
});

test("volatile lines get the index-line note and a collar in the clause", () => {
  const r = evaluate({ ...base, shares: { memory: 10, logic: 20 } }, toy());
  assert.ok(r.verdict.notes.some((n) => n.includes("own index line")));
  assert.ok(r.clause.some((c) => c.startsWith("Memory chips: adjust only") && c.includes("+38.0%") && c.includes("−18.0%")));
  assert.ok(!r.clause.some((c) => c.startsWith("Processors")));
});

test("real data: volatile lines are memory and copper only", async () => {
  const { volatileLines } = await import("../public/claim.js");
  assert.deepEqual([...volatileLines(data).keys()].sort(), ["copper", "memory"]);
});

test("other costs change applies to the remaining share", () => {
  const r = evaluate({ ...base, otherChangePct: 10, shares: { memory: 10 } }, toy());
  assert.equal(Math.round(r.supported * 10) / 10, 29); // 20 + 90% * 10%
});

test("bad input gives errors, not numbers", () => {
  assert.ok(evaluate({ ...base, price: 0, shares: { memory: 10 } }, toy()).errors.length);
  assert.ok(evaluate({ ...base, shares: { memory: 70, logic: 40 } }, toy()).errors[0].includes("110"));
  assert.ok(evaluate({ ...base, shares: {} }, toy()).errors.length);
  assert.ok(evaluate({ ...base, claimPct: NaN, shares: { memory: 5 } }, toy()).errors.length);
  assert.ok(evaluate({ ...base, claimPct: 900, shares: { memory: 5 } }, toy()).errors.length);
});

test("base month without data asks for a later one", () => {
  const r = evaluate({ ...base, base: "2010-01", shares: { memory: 10 } }, toy());
  assert.match(r.errors[0], /later base month/);
});

test("number parsing handles German and English formats", () => {
  assert.equal(parseNumber("1.200"), 1200);
  assert.equal(parseNumber("1.234,5"), 1234.5);
  assert.equal(parseNumber("1,234.5"), 1234.5);
  assert.equal(parseNumber("18,5 %"), 18.5);
  assert.equal(parseNumber("1,200"), 1200);
  assert.equal(parseNumber("12,5"), 12.5);
  assert.equal(parseNumber("€ 42"), 42);
  assert.ok(Number.isNaN(parseNumber("abc")));
  assert.ok(Number.isNaN(parseNumber("")));
});

test("real data: every default series exists and reaches 2026", () => {
  for (const [line, sid] of Object.entries(data.primary)) {
    assert.ok(data.series[sid], `${line} -> ${sid}`);
    assert.ok(lastMonth(data.series[sid]) >= "2026-08", sid);
    for (const alt of data.options[line]) assert.ok(data.series[alt], alt);
  }
});

test("real data: page headline numbers match the findings", () => {
  const f = data.findings;
  const m = move(data.series["uv_EU:memory"], "2025-06", f.last_uv_month);
  assert.equal(Math.round(m.pct * 10) / 10, f.basis_risk_EU.memory_move_pct);
  assert.equal(m.end, f.last_uv_month);
  const b = move(data.series["producer_DE:C2611"], "2025-06", f.last_uv_month);
  assert.equal(Math.round(b.pct * 10) / 10, f.basis_risk_EU.broad_move_pct);
});

test("real data: no clause line names a customs unit value as the contract index", () => {
  const input = { ...base, shares: { memory: 12, logic: 22, pcb: 8, copper: 3 } };
  const r = evaluate(input, data);
  const shares = r.clause[1];
  assert.match(shares, /published memory chips contract-price index/);
  assert.ok(!/% × (Memory chips|Bare printed circuit boards), EU imports/.test(shares));
});
