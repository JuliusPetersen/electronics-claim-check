import { LINES, evaluate, parseNumber, fmt, sfmt, move, lastMonth } from "./claim.js";

const COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8"];
const colorOf = (id) => `var(${COLORS[LINES.findIndex((l) => l.id === id)]})`;
const EXAMPLE = { price: "40", claimPct: "45", volume: "120000", otherChangePct: "0", cited: "memory", base: "2025-06",
  shares: { memory: 12, logic: 22, discretes: 5, passives: 6, pcb: 8, connectors: 5, copper: 3, resin: 4 } };
const $ = (s) => document.querySelector(s);
const NS = "http://www.w3.org/2000/svg";
let data;

function el(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}
function monthName(m) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}
const tip = document.createElement("div");
tip.className = "tip"; tip.hidden = true; document.body.appendChild(tip);
function showTip(evt, html) {
  tip.innerHTML = html; tip.hidden = false;
  const x = Math.min(evt.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = x + "px"; tip.style.top = (evt.clientY + 14) + "px";
}
const hideTip = () => { tip.hidden = true; };

// ---------- form ----------
function buildForm() {
  const f = $("#claim");
  const months = Object.keys(data.series[data.primary.memory].values).filter((m) => m >= "2020-01").sort();
  const last = lastMonth(data.series[data.primary.memory]);
  f.base.innerHTML = months.filter((m) => m < last).reverse().map((m) => `<option value="${m}">${monthName(m)}</option>`).join("");
  $("#shares").innerHTML = LINES.map((l) => `
    <label class="share"><span class="sw" style="background:${colorOf(l.id)}"></span><span>${l.name}</span>
    <input name="share-${l.id}" inputmode="decimal" autocomplete="off" aria-label="${l.name}, percent of price"></label>`).join("");
  $("#series-choice").innerHTML = LINES.map((l) => `
    <label>${l.name}<select name="series-${l.id}">${data.options[l.id].map((sid) =>
      `<option value="${sid}">${data.series[sid].label}</option>`).join("")}</select></label>`).join("");
  for (const [k, v] of Object.entries(EXAMPLE)) if (f[k]) f[k].value = v;
  for (const [k, v] of Object.entries(EXAMPLE.shares)) f[`share-${k}`].value = v;
  f.addEventListener("input", (e) => {
    if (e.target.name && e.target.name.startsWith("share-")) $("#example-note").textContent = "Your own values. The result updates as you type.";
    run();
  });
  f.addEventListener("change", run);
}

function readInput() {
  const f = $("#claim");
  const shares = {}, choice = {};
  for (const l of LINES) {
    const raw = f[`share-${l.id}`].value;
    shares[l.id] = raw.trim() === "" ? 0 : parseNumber(raw);
    choice[l.id] = f[`series-${l.id}`].value;
  }
  return { price: parseNumber(f.price.value), claimPct: parseNumber(f.claimPct.value), base: f.base.value,
           volume: parseNumber(f.volume.value), otherChangePct: f.otherChangePct.value.trim() === "" ? 0 : parseNumber(f.otherChangePct.value),
           shares, choice, cited: f.cited.value, asOf: data.findings.last_uv_month }; // one end month for every line
}

// ---------- result ----------
function run() {
  const input = readInput();
  const sum = Object.values(input.shares).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const sumEl = $("#share-sum");
  sumEl.textContent = `Listed lines: ${fmt(sum)}% of the price. Labour, overhead and margin: ${fmt(Math.max(0, 100 - sum))}%.`;
  sumEl.classList.toggle("bad", sum > 100);
  const r = evaluate(input, data);
  const box = $("#result");
  $("#errors").innerHTML = (r.errors || []).map((e) => `<li>${e}</li>`).join("");
  box.classList.toggle("has-errors", r.errors.length > 0);
  if (r.errors.length) return;
  $("#verdict").textContent = r.verdict.headline;
  $("#notes").innerHTML = r.verdict.notes.map((n) => `<li>${n}</li>`).join("");
  const eur = (x) => "€" + Math.abs(x).toLocaleString("en-GB", { maximumFractionDigits: x < 100 ? 2 : 0 });
  const items = [
    ["Supported price", eur(r.supportedPrice)],
    ["Not supported, per unit", r.gap > 0 ? eur(r.gapEurPerUnit) : "€0"],
    ["Not supported, per year", r.gapEurPerYear == null ? "Add units per year" : r.gap > 0 ? eur(r.gapEurPerYear) : "€0"],
  ];
  $("#numbers").innerHTML = items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  $("#lines tbody").innerHTML = r.lines.map((l) => `<tr><td>${l.name}<small>${data.series[l.seriesId].label}, ${monthName(input.base)} to ${monthName(l.end)}</small></td>
    <td class="n">${fmt(l.share)}%</td><td class="n">${sfmt(l.movePct)}%</td><td class="n">${sfmt(l.points)}</td></tr>`).join("")
    + (r.otherShare > 0 ? `<tr><td>Labour, overhead and margin<small>Your assumption</small></td><td class="n">${fmt(r.otherShare)}%</td><td class="n">${sfmt(input.otherChangePct)}%</td><td class="n">${sfmt(r.otherPoints)}</td></tr>` : "")
    + `<tr><th scope="row">Supported by public prices</th><td></td><td></td><td class="n"><b>${sfmt(r.supported)}</b></td></tr>`;
  const clause = r.clause.slice();
  if (r.otherShare > 0 && input.otherChangePct) clause[1] = clause[1].replace(/fixed\.$/, `adjusted by ${sfmt(input.otherChangePct)}% once, then fixed.`);
  $("#clause").innerHTML = clause.map((c) => `<li>${c}</li>`).join("");
  drawClaimBar(r);
  lastResult = { r, input, clause };
}
let lastResult;

function drawClaimBar(r) {
  const svg = $("#claimbar");
  const W = svg.clientWidth || 600, H = 76;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  [...svg.querySelectorAll(":scope > :not(title)")].forEach((n) => n.remove());
  const defs = el("defs");
  const pat = el("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  pat.appendChild(el("rect", { width: 1.6, height: 6, fill: "var(--gap)" }));
  defs.appendChild(pat); svg.appendChild(defs);
  const max = Math.max(r.claim, r.supported, 1) * 1.04;
  const x = (v) => (Math.max(0, v) / max) * (W - 2);
  const rows = [{ y: 14, label: `Asked ${sfmt(r.claim)}%` }, { y: 52, label: `Supported ${sfmt(r.supported)}%` }];
  svg.appendChild(el("text", { x: 0, y: rows[0].y - 4, class: "label-strong" }, rows[0].label));
  svg.appendChild(el("rect", { x: 0, y: rows[0].y, width: x(r.claim), height: 14, rx: 3, fill: "var(--other)" }));
  svg.appendChild(el("text", { x: 0, y: rows[1].y - 4, class: "label-strong" }, rows[1].label));
  let at = 0;
  const legend = [];
  const segs = r.lines.filter((l) => l.points > 0).map((l) => ({ ...l, color: colorOf(l.id) }));
  if (r.otherPoints > 0) segs.push({ name: "Labour, overhead and margin", points: r.otherPoints, color: "var(--other)", share: r.otherShare, movePct: null });
  for (const s of segs) {
    const w = x(at + s.points) - x(at);
    const rect = el("rect", { x: x(at), y: rows[1].y, width: Math.max(0, w - 2), height: 14, fill: s.color, tabindex: 0 });
    const html = `<b>${s.name}</b><br>${fmt(s.share)}% share${s.movePct != null ? ` × ${sfmt(s.movePct)}%` : ""} = ${sfmt(s.points)} points`;
    rect.addEventListener("mousemove", (e) => showTip(e, html));
    rect.addEventListener("mouseleave", hideTip);
    rect.addEventListener("focus", () => { const b = rect.getBoundingClientRect(); showTip({ clientX: b.left, clientY: b.bottom }, html); });
    rect.addEventListener("blur", hideTip);
    svg.appendChild(rect);
    legend.push(`<li><span class="key" style="background:${s.color}"></span>${s.name} ${sfmt(s.points)}</li>`);
    at += s.points;
  }
  if (r.gap > 0) {
    svg.appendChild(el("rect", { x: x(Math.max(r.supported, 0)), y: rows[1].y, width: Math.max(0, x(r.claim) - x(Math.max(r.supported, 0))), height: 14, fill: "url(#hatch)", stroke: "var(--gap)", "stroke-width": 1 }));
    legend.push(`<li><span class="key hatch"></span>Needs evidence ${fmt(r.gap)}</li>`);
  }
  const neg = r.lines.filter((l) => l.points < 0);
  if (neg.length) legend.push(`<li>Falling lines take off ${fmt(-neg.reduce((a, l) => a + l.points, 0))}</li>`);
  $("#bar-legend").innerHTML = legend.join("");
}

$("#copy")?.addEventListener("click", async () => {
  if (!lastResult) return;
  const { r, input, clause } = lastResult;
  const text = [r.verdict.headline, ...r.verdict.notes, "",
    ...r.lines.map((l) => `${l.name}: ${fmt(l.share)}% × ${sfmt(l.movePct)}% (${data.series[l.seriesId].label}, ${input.base} to ${l.end}) = ${sfmt(l.points)} points`),
    `Supported: ${sfmt(r.supported)}%. Asked: ${sfmt(r.claim)}%.`, "", ...clause, "", location.href].join("\n");
  try { await navigator.clipboard.writeText(text); $("#copied").textContent = "Copied."; }
  catch { $("#copied").textContent = "Copy failed. Select the text and copy it by hand."; }
});

// ---------- findings ----------
function findings() {
  const f = data.findings;
  const br = f.basis_risk_EU, col = f.collars, fb = f.forecast_backtest, sens = f.memory_filter_sensitivity;
  const r0 = (x) => Math.round(x);
  const lo = Math.min(...Object.values(sens).map((v) => v.three_month_mean_pct));
  const hi = Math.max(...Object.values(sens).map((v) => v.three_month_mean_pct));
  $("#as-of").textContent = `Imports to ${monthName(f.last_uv_month)}, the last month all 27 EU countries had reported. Producer prices to ${monthName(lastMonth(data.series["producer_DE:C2611"]))}. Downloaded ${data.generated}.`;
  $("#f1-h").textContent = `Since mid-2025 memory import values roughly tripled (+${r0(br.memory_move_pct)}%). The broad index for electronic components rose ${r0(br.broad_move_pct)}%.`;
  $("#f1-p").textContent = `So the index a contract names decides who pays. Take a module where memory is 10% of the price. If everything else moves with the broad index, a clause on that index pays ${br.gap_points_by_memory_share["10%"]} points less than the module's costs justify. If labour, overhead and margin (35% of the price) stay flat, the gap is still ${br.gap_points_10pct_memory_other_flat["35%"]} points. The other way round, a supplier who applies the memory headline to the whole invoice asks for far more than the memory share carries. The memory figure compares the three-month averages to June 2025 and to August 2026, for EU imports from outside the EU. With looser noise filters it is ${r0(lo)} to ${r0(hi)}%, and for Germany alone ${r0(f.basis_risk_DE.memory_move_pct)}%.`;
  const m = col["uv_EU:memory"];
  $("#f2-h").textContent = `Memory's 12-month move to ${monthName(m.last_end)} (${sfmt(m.last_12m)}%) is ${(m.last_12m / m.max_before_2025_07).toFixed(1)} times the largest one between 2018 and mid-2025.`;
  $("#f2-p").textContent = `A collar of ±15% would never have triggered on the broad component index since 2018. Memory left that band in ${r0(m.breach_share["+-15%"] * 100)}% of all 12-month windows, copper in ${r0(col["producer_DE:C2444"].breach_share["+-15%"] * 100)}% and bare boards in ${r0(col["uv_EU:pcb"].breach_share["+-15%"] * 100)}%. The windows overlap, so this is about eight independent years of evidence. One collar for the whole price either never moves or moves all the time, so the clause sets one per volatile line.`;
  const a = fb.all;
  $("#f3-h").textContent = "No method I tested forecast the next 12 months better than assuming no change.";
  $("#f3-p").textContent = `Across six series, no change missed the actual 12-month move by ${a.naive_mae_pct}% on average, the gradient boosting model by ${a.gbm_mae_pct}%. Its 80% bands held only ${r0(a.gbm_coverage_80 * 100)}% of the actual moves. With about ${Math.round(a.independent_years_approx)} independent years per series this is no proof that no change is better, only that there is no evidence the model is. A fixed 2027 price for memory is a bet in either direction. An index line reviewed every quarter is not.`;
  $("#t3 tbody").innerHTML = [["No change, bands from history", "naive"], ["Half of the last 12-month move", "momentum"], ["Gradient boosting, quantile loss", "gbm"]]
    .map(([n, k]) => `<tr><td>${n}</td><td class="n">${a[k + "_mae_pct"]}%</td><td class="n">${r0(a[k + "_coverage_80"] * 100)}%</td></tr>`).join("")
    + `<tr><td colspan="3"><small>Memory alone: no change missed by ${fb["uv_EU:memory"].naive_mae_pct}%, the model by ${fb["uv_EU:memory"].gbm_mae_pct}%. Misses are in percent of the price index.</small></td></tr>`;
  rbCheck();
  drawChart1(); drawChart2();
}

function rbCheck() {
  const mv = (id) => move(data.series[id], "2025-06", data.findings.last_uv_month).pct;
  const br = (id) => Math.round(data.findings.collars[id].breach_share["+-15%"] * 100);
  const rows = [
    ["Memory is the clearest hotspot on price.", `Memory ${sfmt(mv("uv_EU:memory"))}%, the broad component index ${sfmt(mv("producer_DE:C2611"))}%.`, "Yes"],
    ["Copper is a cost and volatility exposure rather than a shortage.", `Copper producer prices ${sfmt(mv("producer_DE:C2444"))}%, outside a ±15% band in ${br("producer_DE:C2444")}% of 12-month windows since 2018.`, "Yes"],
    ["Engineering resins are relatively stable.", `Plastics in primary forms ${sfmt(mv("producer_DE:C2016"))}%, close to the broad index.`, "Yes"],
    ["Only polyamides warrant closer watch.", `Polyamide PA6/PA66 imports from outside the EU ${sfmt(mv("uv_EU:resin"))}% per kg.`, "Not yet, they fell"],
    ["PCB laminate tightens at the technology-specific high end.", `Bare boards on average ${sfmt(mv("uv_EU:pcb"))}% per kg. Customs codes do not separate the high end.`, "Open"],
    ["Passives and connectors are repriced too.", `Connectors ${sfmt(mv("producer_DE:C2733"))}%. Passives sit inside the broad component index.`, "Open for passives, small for connectors"],
  ];
  $("#t4 tbody").innerHTML = rows.map(([a, b, c]) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td></tr>`).join("");
}

function drawChart1() {
  const ids = [["uv_EU:memory", "Memory chips (EU imports from outside the EU)", "--s1"], ["producer_DE:C2612", "Loaded electronic boards (DE producer prices)", "--s3"], ["producer_DE:C2611", "Electronic components (DE producer prices)", "--s2"]];
  const base = "2025-06";
  const series = ids.map(([id, name, c]) => {
    const s = data.series[id], b = s.values[base];
    return { id, name, color: `var(${c})`, pts: Object.entries(s.values).filter(([m]) => m >= "2023-01").map(([m, v]) => [m, (v / b) * 100]) };
  });
  const svg = $("#chart1");
  const W = svg.clientWidth || 640, H = Math.round(Math.min(340, Math.max(240, W * 0.55)));
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const L = 40, R = 8, T = 8, B = 24;
  const months = [...new Set(series.flatMap((s) => s.pts.map((p) => p[0])))].sort();
  const xi = (m) => L + (months.indexOf(m) / (months.length - 1)) * (W - L - R);
  const lo = Math.log(60), hi = Math.log(Math.max(...series.flatMap((s) => s.pts.map((p) => p[1]))) * 1.08);
  const y = (v) => T + (1 - (Math.log(v) - lo) / (hi - lo)) * (H - T - B);
  const g = el("g", { class: "grid" });
  for (const v of [60, 100, 150, 200, 300].filter((v) => Math.log(v) < hi)) {
    g.appendChild(el("line", { x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    svg.appendChild(el("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }, v));
  }
  svg.insertBefore(g, svg.firstChild);
  for (const m of months.filter((m) => m.endsWith("-01"))) svg.appendChild(el("text", { x: xi(m), y: H - 6, "text-anchor": "middle" }, m.slice(0, 4)));
  for (const s of series) {
    const d = s.pts.map(([m, v], i) => `${i ? "L" : "M"}${xi(m).toFixed(1)},${y(v).toFixed(1)}`).join("");
    svg.appendChild(el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round" }));
  }
  const cross = el("line", { y1: T, y2: H - B, stroke: "var(--ink-3)", "stroke-width": 1, visibility: "hidden" });
  svg.appendChild(cross);
  const hit = el("rect", { x: L, y: T, width: W - L - R, height: H - T - B, fill: "transparent" });
  hit.addEventListener("mousemove", (e) => {
    const bx = svg.getBoundingClientRect();
    const px = ((e.clientX - bx.left) / bx.width) * W;
    const m = months[Math.max(0, Math.min(months.length - 1, Math.round(((px - L) / (W - L - R)) * (months.length - 1))))];
    cross.setAttribute("x1", xi(m)); cross.setAttribute("x2", xi(m)); cross.setAttribute("visibility", "visible");
    showTip(e, `<b>${monthName(m)}</b><br>` + series.map((s) => { const p = s.pts.find((q) => q[0] === m); return `${s.name}: ${p ? p[1].toFixed(0) : "no data"}`; }).join("<br>"));
  });
  hit.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
  svg.appendChild(hit);
  $("#chart1-legend").innerHTML = series.map((s) => `<li><span class="key line" style="background:${s.color}"></span>${s.name}</li>`).join("");
  $("#t1").innerHTML = `<table><thead><tr><th>Month</th>${series.map((s) => `<th class="n">${s.name}</th>`).join("")}</tr></thead><tbody>` +
    months.map((m) => `<tr><td>${m}</td>${series.map((s) => { const p = s.pts.find((q) => q[0] === m); return `<td class="n">${p ? p[1].toFixed(1) : ""}</td>`; }).join("")}</tr>`).join("") + "</tbody></table>";
}

function drawChart2() {
  const rows = [["uv_EU:memory", "Memory chips"], ["uv_EU:pcb", "Bare boards"], ["producer_DE:C2444", "Copper"], ["producer_DE:C2016", "Plastics"], ["producer_DE:C2611", "Electronic components"], ["producer_DE:C2733", "Connectors"]]
    .map(([id, name]) => ({ id, name, ...data.findings.collars[id] }));
  const svg = $("#chart2");
  const W = svg.clientWidth || 640, rowH = 34, T = 6, B = 22;
  const labelW = Math.min(150, W * 0.34);
  const H = T + rows.length * rowH + B;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const min = Math.min(0, ...rows.map((r) => r.last_12m)), max = Math.max(...rows.map((r) => Math.max(r.last_12m, r.max_before_2025_07))) * 1.05;
  const x = (v) => labelW + ((v - min) / (max - min)) * (W - labelW - 44);
  for (const v of [0, 50, 100, 150].filter((v) => v <= max)) {
    svg.appendChild(el("line", { x1: x(v), x2: x(v), y1: T, y2: H - B, stroke: "var(--grid)" }));
    svg.appendChild(el("text", { x: x(v), y: H - 6, "text-anchor": "middle" }, `${v}%`));
  }
  rows.forEach((r, i) => {
    const yc = T + i * rowH + rowH / 2;
    svg.appendChild(el("text", { x: 0, y: yc + 4, class: "label-strong" }, r.name));
    const x0 = x(Math.min(0, r.last_12m)), x1 = x(Math.max(0, r.last_12m));
    const bar = el("rect", { x: x0, y: yc - 8, width: Math.max(1, x1 - x0), height: 16, rx: 3, fill: "var(--s1)", tabindex: 0 });
    const html = `<b>${r.name}</b><br>12 months to ${monthName(r.last_end)}: ${sfmt(r.last_12m)}%<br>Largest before July 2025: ${sfmt(r.max_before_2025_07)}%<br>Outside ±15%: ${Math.round(r.breach_share["+-15%"] * 100)}% of windows`;
    bar.addEventListener("mousemove", (e) => showTip(e, html)); bar.addEventListener("mouseleave", hideTip);
    svg.appendChild(bar);
    svg.appendChild(el("rect", { x: x(r.max_before_2025_07) - 1.5, y: yc - 12, width: 3, height: 24, fill: "var(--ink)" }));
    svg.appendChild(el("text", { x: Math.max(x1, x(r.max_before_2025_07)) + 6, y: yc + 4 }, `${sfmt(r.last_12m)}%`));
  });
  $("#t2").innerHTML = `<table><thead><tr><th>Series</th><th class="n">Latest 12 months</th><th class="n">Largest before Jul 2025</th><th class="n">Outside ±15%</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${r.name}</td><td class="n">${sfmt(r.last_12m)}%</td><td class="n">${sfmt(r.max_before_2025_07)}%</td><td class="n">${Math.round(r.breach_share["+-15%"] * 100)}%</td></tr>`).join("") + "</tbody></table>";
}

document.addEventListener("click", (e) => {
  const id = e.target.dataset && e.target.dataset.table;
  if (!id) return;
  const box = document.getElementById(id);
  box.hidden = !box.hidden;
  e.target.textContent = box.hidden ? "Show as table" : "Hide table";
});

async function main() {
  try {
    data = await (await fetch("data.json")).json();
  } catch {
    $("#verdict").textContent = "The price data did not load. Reload the page.";
    return;
  }
  buildForm(); run(); findings();
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { run(); drawChart1(); drawChart2(); }, 150); });
}
main();
