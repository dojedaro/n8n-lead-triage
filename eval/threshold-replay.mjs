// Replays saved eval runs at different sales thresholds. No model calls:
// the signals and fit scores Claude produced are already saved, and only
// the last rule ("buying evaluation with score >= threshold -> sales_now")
// depends on the threshold.
//
//   node eval/threshold-replay.mjs [results.json ...]
//
// Writes eval/results/threshold-replay.md.

import { readFileSync, writeFileSync } from "node:fs";

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["eval/results/2026-11-30-opus-5-5.json", "eval/results/2026-11-30-haiku-5-5.json"];
const THRESHOLDS = [50, 60, 70, 80, 90];

function routeAt(run, t) {
  const j = run.json;
  // Only buying evaluations with a score depend on the threshold; every
  // other route (support, disqualify, expansion, review) is unchanged.
  if (j.signals?.inquiry_type === "buying_evaluation" && typeof j.score === "number") {
    return j.score >= t ? "sales_now" : "nurture";
  }
  return j.route;
}

const sections = [];
for (const file of files) {
  const { summary, runs } = JSON.parse(readFileSync(file, "utf8"));
  const rows = THRESHOLDS.map((t) => {
    const preds = runs.map((r) => ({ gold: r.gold, pred: routeAt(r, t) }));
    const hot = preds.filter((p) => p.gold === "sales_now");
    const toSales = preds.filter((p) => p.pred === "sales_now");
    const correct = preds.filter((p) => p.pred === p.gold).length;
    return {
      t,
      accuracy: `${correct}/${preds.length}`,
      hotRecall: `${hot.filter((p) => p.pred === "sales_now").length}/${hot.length}`,
      wrongToSales: toSales.filter((p) => p.gold !== "sales_now").length,
      toSales: toSales.length,
    };
  });
  const scores = runs
    .filter((r) => r.json.signals?.inquiry_type === "buying_evaluation")
    .map((r) => `${r.id}:${r.json.score}`);
  sections.push(
    `## ${summary.model} (${summary.split}, ${summary.repeats} runs per lead)\n\n` +
      "| Sales threshold | Correct routes | Hot leads reaching sales | Wrong leads sent to sales | Runs sent to sales |\n|---|---|---|---|---|\n" +
      rows.map((r) => `| ${r.t}${r.t === 70 ? " (current)" : ""} | ${r.accuracy} | ${r.hotRecall} | ${r.wrongToSales} | ${r.toSales} |`).join("\n") +
      `\n\nFit scores of buying evaluations (lead:score, all runs): ${[...new Set(scores)].sort().join(", ")}\n`,
  );
}

const md = `# Threshold replay

Re-scores the saved runs at sales thresholds 50 to 90, using the fit scores the model already produced. No new model calls, so this costs $0. The "Hot leads" column counts runs whose gold label is \`sales_now\`.

${sections.join("\n")}
This is a sensitivity check on 36 synthetic leads, not a tuned threshold: with so few buying evaluations, a real threshold should come from real leads and the sales team's cost of a missed lead against a wasted alert.
`;
writeFileSync("eval/results/threshold-replay.md", md);
console.log(md);
