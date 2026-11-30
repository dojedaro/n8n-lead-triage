// Sends every labeled lead through the running workflow (real Claude),
// scores the routes against the gold labels, and compares with the keyword
// baseline. Start the stack first: scripts/up.sh (needs ANTHROPIC_API_KEY).
//
//   node eval/run.mjs --label opus-5-5 [--repeats 3] [--split test|dev|hard|all] [--ids t07,h03]
//
// Writes eval/results/<date>-<label>.json (every response) and .md (summary).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { normalizeLead } from "../src/normalize.js";
import { baselineRoute } from "../src/baseline.js";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const N8N = process.env.N8N_URL ?? "http://localhost:5679";
const label = args.label ?? "run";
const repeats = Number(args.repeats ?? 1);
const split = args.split ?? "test";

// USD per million tokens (input, output). Hard-coded Claude API list prices
// as of 2026-11; cost is computed from these and the token counts the API
// returns, not read from billing.
const PRICES = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};
const ROUTES = ["sales_now", "nurture", "support", "disqualify", "human_review"];
const cfg = JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url), "utf8"));
const leads = readFileSync(new URL("./leads.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((l) => split === "all" || l.split === split);
// --ids t07,h03 limits the run to those leads (e.g. rerun only another model's misses).
const onlyIds = args.ids ? new Set(args.ids.split(",")) : null;
if (onlyIds) leads.splice(0, leads.length, ...leads.filter((l) => onlyIds.has(l.id)));

async function runOne(item) {
  const t0 = performance.now();
  const r = await fetch(`${N8N}/webhook/lead`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...item.lead, source: "eval" }),
  });
  const ms = Math.round(performance.now() - t0);
  const json = await r.json().catch(() => ({}));
  return { status: r.status, ms, route: json.route ?? "error", json };
}

// Wilson score interval, 95%.
function wilson(k, n) {
  if (!n) return [0, 0];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const pct = (x) => `${(100 * x).toFixed(0)}%`;
const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

// pairs: [{ id, gold, pred }]. Repeats of one lead are not independent, so
// the confidence interval counts distinct leads: a lead is "right" only if
// every run of it was right.
function score(pairs) {
  const n = pairs.length;
  const correct = pairs.filter((p) => p.pred === p.gold).length;
  const ids = [...new Set(pairs.map((p) => p.id))];
  const allRight = ids.filter((id) => pairs.filter((p) => p.id === id).every((p) => p.pred === p.gold)).length;
  const deferred = pairs.filter((p) => p.pred === "human_review").length;
  const answered = pairs.filter((p) => p.pred !== "human_review");
  const answeredCorrect = answered.filter((p) => p.pred === p.gold).length;
  const hotGold = pairs.filter((p) => p.gold === "sales_now");
  const hotPred = pairs.filter((p) => p.pred === "sales_now");
  const confusion = Object.fromEntries(
    ROUTES.slice(0, 4).map((g) => [g, Object.fromEntries(ROUTES.map((r) => [r, pairs.filter((p) => p.gold === g && p.pred === r).length]))]),
  );
  return {
    n,
    accuracy: correct / n,
    leads: ids.length,
    leads_right_every_run: allRight,
    accuracy_ci95: wilson(allRight, ids.length),
    deferred,
    accuracy_when_answered: answered.length ? answeredCorrect / answered.length : 0,
    sales_recall: hotGold.filter((p) => p.pred === "sales_now").length / (hotGold.length || 1),
    sales_precision: hotPred.length ? hotPred.filter((p) => p.gold === "sales_now").length / hotPred.length : 0,
    hot_leads_missed: hotGold.filter((p) => p.pred !== "sales_now").length,
    hot_leads_to_disqualify: hotGold.filter((p) => p.pred === "disqualify").length,
    non_buyers_sent_to_sales: hotPred.filter((p) => p.gold === "disqualify").length,
    confusion,
  };
}

// --from <results.json> rescores a saved run without calling the API again.
const saved = args.from ? JSON.parse(readFileSync(args.from, "utf8")) : null;
const runs = saved ? saved.runs : [];
if (!saved) console.log(`Running ${leads.length} ${split} leads x ${repeats} through ${N8N} (label ${label})`);
for (let rep = 0; !saved && rep < repeats; rep++) {
  for (const item of leads) {
    const res = await runOne(item);
    runs.push({ rep, id: item.id, gold: item.gold, ...res });
    const mark = res.route === item.gold ? "ok  " : "MISS";
    console.log(`${mark} r${rep} ${item.id} gold=${item.gold} pred=${res.route} ${res.ms}ms ${res.route !== item.gold ? `(${res.json.reason ?? res.status})` : ""}`);
  }
}

if (!runs.some((r) => r.json.usage)) console.warn("No usage in replies: start n8n with REPLY_DETAIL=full to get cost numbers.");
const model = runs.find((r) => r.json.model)?.json.model ?? "unknown";
const [pin, pout] = PRICES[model] ?? [NaN, NaN];
const tokens = runs.reduce(
  (a, r) => ({ in: a.in + (r.json.usage?.input_tokens ?? 0), out: a.out + (r.json.usage?.output_tokens ?? 0) }),
  { in: 0, out: 0 },
);
const cost = (tokens.in * pin + tokens.out * pout) / 1e6;

const llm = score(runs.map((r) => ({ id: r.id, gold: r.gold, pred: r.route })));
const baseline = score(leads.map((l) => ({ id: l.id, gold: l.gold, pred: baselineRoute(normalizeLead(l.lead, cfg).lead) })));

const byLead = new Map();
for (const r of runs) byLead.set(r.id, [...(byLead.get(r.id) ?? []), r.route]);
const stable = [...byLead.values()].filter((rs) => rs.every((x) => x === rs[0])).length;

// What produced this run, so a saved result can be traced back to its code.
function provenance() {
  const sh = (cmd) => {
    try {
      return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return null;
    }
  };
  const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const wf = JSON.parse(read("../workflows/lead-triage.json"));
  const claude = wf.nodes.find((n) => n.name === "Claude: extract signals");
  return {
    git_sha: sh("git rev-parse HEAD"),
    git_dirty: sh("git status --porcelain")?.length > 0,
    n8n_image: read("../docker-compose.yml").match(/image:\s*(\S*n8n:\S+)/)?.[1] ?? null,
    anthropic_version: claude?.parameters.headerParameters.parameters.find((h) => h.name === "anthropic-version")?.value ?? null,
    effort: cfg.llm.effort,
    prices_usd_per_mtok: PRICES[model] ?? null,
    enrichment: process.env.ENRICHMENT ?? "on (assumed: set ENRICHMENT to match the n8n container)",
  };
}

const summary = {
  label,
  date: saved ? saved.summary.date : new Date().toISOString(),
  model,
  split,
  leads: leads.length,
  repeats: saved ? saved.summary.repeats : repeats,
  llm,
  baseline,
  stable_across_repeats: `${stable}/${byLead.size}`,
  latency_ms: { p50: quantile(runs.map((r) => r.ms), 0.5), p95: quantile(runs.map((r) => r.ms), 0.95) },
  tokens,
  cost_usd: Number(cost.toFixed(4)),
  cost_per_lead_usd: Number((cost / runs.length).toFixed(5)),
  http_errors: runs.filter((r) => r.status !== 200).length,
  provenance: saved ? saved.summary.provenance ?? null : provenance(),
};

const misses = runs
  .filter((r) => r.route !== r.gold)
  .map((r) => `| ${r.id} | r${r.rep} | ${r.gold} | ${r.route} | ${(r.json.reason ?? "").replace(/\|/g, "/")} |`);
const row = (name, s) =>
  `| ${name} | ${pct(s.accuracy)} (${pct(s.accuracy_ci95[0])}-${pct(s.accuracy_ci95[1])}) | ${s.deferred} | ${pct(s.sales_recall)} | ${pct(s.sales_precision)} | ${s.hot_leads_missed} | ${s.non_buyers_sent_to_sales} |`;
const md = `# Eval: ${label}

- Model: \`${model}\`${summary.provenance ? ` · code \`${String(summary.provenance.git_sha).slice(0, 7)}${summary.provenance.git_dirty ? "+dirty" : ""}\` · ${summary.provenance.n8n_image} · anthropic-version ${summary.provenance.anthropic_version} · effort ${summary.provenance.effort} · enrichment ${summary.provenance.enrichment}` : ""} · split: ${split} (${leads.length} leads) · repeats: ${summary.repeats} · ${summary.date.slice(0, 10)}
- Routes stable across repeats: ${summary.stable_across_repeats}
- Latency per lead (whole workflow): p50 ${summary.latency_ms.p50} ms, p95 ${summary.latency_ms.p95} ms
- Tokens: ${tokens.in} in / ${tokens.out} out · cost $${summary.cost_usd} total, $${summary.cost_per_lead_usd} per lead

| Router | Accuracy (95% CI over distinct leads) | Sent to human | Hot-lead recall | Hot-lead precision | Hot leads missed | Non-buyers sent to sales |
|---|---|---|---|---|---|---|
${row(`Claude + rules (${summary.repeats === 1 ? "1 run" : `${summary.repeats} runs pooled`})`, llm)}
${row("Keyword baseline", baseline)}

Accuracy is over all runs and counts "sent to human" as wrong. The 95% interval is over distinct leads (a lead counts as right only if every run was right), because repeats of the same lead are not independent. The baseline is deterministic, so it ran once.

## Misses (Claude + rules)

| Lead | Run | Gold | Predicted | Reason |
|---|---|---|---|---|
${misses.join("\n") || "| none | | | | |"}
`;

mkdirSync(new URL("./results/", import.meta.url), { recursive: true });
const stem = `${summary.date.slice(0, 10)}-${label}`;
writeFileSync(new URL(`./results/${stem}.json`, import.meta.url), JSON.stringify({ summary, runs }, null, 2));
writeFileSync(new URL(`./results/${stem}.md`, import.meta.url), md);
console.log("\n" + md);
