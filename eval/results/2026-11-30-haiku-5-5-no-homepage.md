# Eval: haiku-5-5-no-homepage

- Model: `claude-haiku-5-5` · code `2a02cc7+dirty` · docker.n8n.io/n8nio/n8n:2.49.8 · anthropic-version 2026-10-21 · effort low · enrichment off · split: test (36 leads) · repeats: 3 · 2026-11-30
- Routes stable across repeats: 36/36
- Latency per lead (whole workflow): p50 2037 ms, p95 3275 ms
- Tokens: 163182 in / 21934 out · cost $0.0273 total, $0.00025 per lead

| Router | Accuracy (95% CI over distinct leads) | Sent to human | Hot-lead recall | Hot-lead precision | Hot leads missed | Non-buyers sent to sales |
|---|---|---|---|---|---|---|
| Claude + rules (3 runs pooled) | 97% (86%-100%) | 0 | 90% | 100% | 3 | 0 |
| Keyword baseline | 75% (59%-86%) | 0 | 50% | 83% | 5 | 1 |

Accuracy is over all runs and counts "sent to human" as wrong. The 95% interval is over distinct leads (a lead counts as right only if every run was right), because repeats of the same lead are not independent. The baseline is deterministic, so it ran once.

## Misses (Claude + rules)

| Lead | Run | Gold | Predicted | Reason |
|---|---|---|---|---|
| t07 | r0 | sales_now | nurture | buying_evaluation with fit score 52 (bar 70) |
| t07 | r1 | sales_now | nurture | buying_evaluation with fit score 52 (bar 70) |
| t07 | r2 | sales_now | nurture | buying_evaluation with fit score 52 (bar 70) |
