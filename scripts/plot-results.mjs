// Draws docs/images/results-{light,dark}.svg from the saved eval runs.
// No dependencies; every number comes from eval/results/*.json.
//
//   node scripts/plot-results.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { normalizeLead } from "../src/normalize.js";
import { baselineRoute } from "../src/baseline.js";
import { baselineV2Route } from "../src/baseline-v2.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const cfg = read("config/policy.json");

function wilson(k, n) {
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

// A lead counts as right only if every run of it was right.
function perLead(runs) {
  const ids = [...new Set(runs.map((r) => r.id))];
  const right = ids.filter((id) => runs.filter((r) => r.id === id).every((r) => r.route === r.gold)).length;
  return { right, n: ids.length };
}

function costPerLead(file) {
  const { summary } = read(file);
  return summary.cost_per_lead_usd;
}

const opusFile = "eval/results/2026-11-30-opus-5-5.json";
const haikuFile = "eval/results/2026-11-30-haiku-5-5.json";
const leads = readFileSync(new URL("../eval/leads.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((l) => l.split === "test");
const base = {
  right: leads.filter((l) => baselineRoute(normalizeLead(l.lead, cfg).lead) === l.gold).length,
  n: leads.length,
};

const baseV2 = {
  right: leads.filter((l) => baselineV2Route(normalizeLead(l.lead, cfg).lead) === l.gold).length,
  n: leads.length,
};

const rows = [
  { label: "Claude Opus 5.5 + rules", ...perLead(read(opusFile).runs), cost: `$${costPerLead(opusFile)} / lead`, main: true },
  { label: "Claude Haiku 5.5 + rules", ...perLead(read(haikuFile).runs), cost: `$${costPerLead(haikuFile)} / lead`, main: true },
  { label: "Keyword baseline v2*", ...baseV2, cost: "$0 / lead", main: false },
  { label: "Keyword baseline (frozen)", ...base, cost: "$0 / lead", main: false },
].map((r) => ({ ...r, acc: r.right / r.n, ci: wilson(r.right, r.n) }));

// Reference palette (dataviz skill): blue slot 1; gray for the recessive baseline.
const THEMES = {
  light: { surface: "#ffffff", ink: "#191919", ink2: "#666666", grid: "#e7e7e7", axis: "#c2c2c2", main: "#257de0", other: "#8a8a8a" },
  dark: { surface: "#191919", ink: "#efefef", ink2: "#9c9c9c", grid: "#303030", axis: "#474747", main: "#338ced", other: "#7a7a7a" },
};

const W = 820;
const left = 210;
const plotW = 360;
const top = 74;
const rowH = 56;
const barH = 18;
const H = top + rows.length * rowH + 58;
const x = (v) => left + v * plotW;

function svg(theme) {
  const t = THEMES[theme];
  const out = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d" font-family="-apple-system, Segoe UI, Helvetica, Arial, sans-serif">`,
    `<title id="t">Leads routed correctly on the 36-lead synthetic test set</title>`,
    `<desc id="d">${rows.map((r) => `${r.label}: ${r.right} of ${r.n} leads, 95% CI ${Math.round(r.ci[0] * 100)} to ${Math.round(r.ci[1] * 100)} percent, ${r.cost}`).join("; ")}.</desc>`,
    `<rect width="${W}" height="${H}" fill="${t.surface}"/>`,
    `<text x="20" y="30" font-size="16" font-weight="600" fill="${t.ink}">Leads routed correctly (36 synthetic test leads)</text>`,
    `<text x="20" y="50" font-size="12" fill="${t.ink2}">A lead counts only if all 3 runs were right · bars show 95% Wilson intervals · keyword rules run once (deterministic)</text>`,
  );
  // Gridlines and ticks.
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    out.push(`<line x1="${x(v)}" x2="${x(v)}" y1="${top - 6}" y2="${H - 50}" stroke="${v === 0 ? t.axis : t.grid}" stroke-width="1"/>`);
    out.push(`<text x="${x(v)}" y="${H - 32}" font-size="11" fill="${t.ink2}" text-anchor="middle">${v * 100}%</text>`);
  }
  rows.forEach((r, i) => {
    const cy = top + i * rowH + rowH / 2;
    const color = r.main ? t.main : t.other;
    const w = x(r.acc) - x(0);
    // Bar anchored at the baseline, 4px rounded data end.
    out.push(
      `<path d="M${x(0)} ${cy - barH / 2} h${w - 4} a4 4 0 0 1 4 4 v${barH - 8} a4 4 0 0 1 -4 4 h${-(w - 4)} z" fill="${color}"/>`,
    );
    // CI whisker, drawn above the bar with a surface halo so it stays visible.
    const [lo, hi] = r.ci.map(x);
    for (const [stroke, sw] of [[t.surface, 5], [t.ink, 1.5]]) {
      out.push(`<line x1="${lo}" x2="${hi}" y1="${cy}" y2="${cy}" stroke="${stroke}" stroke-width="${sw}"/>`);
      out.push(`<line x1="${lo}" x2="${lo}" y1="${cy - 6}" y2="${cy + 6}" stroke="${stroke}" stroke-width="${sw}"/>`);
      out.push(`<line x1="${hi}" x2="${hi}" y1="${cy - 6}" y2="${cy + 6}" stroke="${stroke}" stroke-width="${sw}"/>`);
    }
    out.push(`<text x="${left - 12}" y="${cy + 4}" font-size="13" fill="${t.ink}" text-anchor="end">${r.label}</text>`);
    out.push(
      `<text x="${x(1) + 16}" y="${cy - 2}" font-size="13" font-weight="600" fill="${t.ink}">${r.right}/${r.n} leads (${Math.round(r.acc * 100)}%)</text>`,
      `<text x="${x(1) + 16}" y="${cy + 14}" font-size="11" fill="${t.ink2}">95% CI ${Math.round(r.ci[0] * 100)}–${Math.round(r.ci[1] * 100)}% · ${r.cost}</text>`,
    );
  });
  out.push(`<text x="20" y="${H - 2}" font-size="11" fill="${t.ink2}">* v2 was written after seeing which test leads the frozen baseline missed: an optimistic upper bound for keyword rules.</text>`);
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

for (const theme of Object.keys(THEMES)) {
  const p = `docs/images/results-${theme}.svg`;
  writeFileSync(new URL(`../${p}`, import.meta.url), svg(theme));
  console.log("wrote", p);
}
console.table(rows.map(({ label, right, n, ci, cost }) => ({ label, right, n, ci: ci.map((v) => v.toFixed(3)).join("-"), cost })));
