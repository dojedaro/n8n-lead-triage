# Eval: opus-5-5-hard-haiku-misses

- Model: `claude-opus-5-5` · code `d7a42f9+dirty` · docker.n8n.io/n8nio/n8n:2.49.8 · anthropic-version 2026-10-21 · effort low · enrichment on · split: hard (3 leads) · repeats: 3 · 2026-11-30
- Routes stable across repeats: 3/3
- Latency per lead (whole workflow): p50 3101 ms, p95 5852 ms
- Tokens: 14079 in / 2458 out · cost $0.1055 total, $0.01172 per lead

| Router | Accuracy (95% CI over distinct leads) | Sent to human | Hot-lead recall | Hot-lead precision | Hot leads missed | Non-buyers sent to sales |
|---|---|---|---|---|---|---|
| Claude + rules (3 runs pooled) | 33% (6%-79%) | 0 | 0% | 0% | 3 | 0 |
| Keyword baseline | 33% (6%-79%) | 0 | 0% | 0% | 1 | 0 |

Accuracy is over all runs and counts "sent to human" as wrong. The 95% interval is over distinct leads (a lead counts as right only if every run was right), because repeats of the same lead are not independent. The baseline is deterministic, so it ran once.

## Misses (Claude + rules)

| Lead | Run | Gold | Predicted | Reason |
|---|---|---|---|---|
| h07 | r0 | nurture | disqualify | inquiry type is spam_or_test |
| h17 | r0 | sales_now | nurture | buying_evaluation with fit score 60 (bar 70) |
| h07 | r1 | nurture | disqualify | inquiry type is spam_or_test |
| h17 | r1 | sales_now | nurture | buying_evaluation with fit score 60 (bar 70) |
| h07 | r2 | nurture | disqualify | inquiry type is spam_or_test |
| h17 | r2 | sales_now | nurture | buying_evaluation with fit score 60 (bar 70) |
