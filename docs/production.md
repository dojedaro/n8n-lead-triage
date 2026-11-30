# Production notes

*What it would take to run this for a real sales team. The repo is a working demo with local stand-ins; this page lists what changes before real leads flow through it.*

## Connecting real systems

| Stand-in | Real system | Change |
|---|---|---|
| `SLACK_SALES_WEBHOOK_URL`, `SLACK_REVIEW_WEBHOOK_URL` → local sink | Slack incoming webhooks | Set the two URLs. The payload is already Slack's `{ "text": ... }` format with mrkdwn escaping. |
| `CRM_WEBHOOK_URL` → local sink | HubSpot, Salesforce, … | Replace the **CRM: upsert contact** node with n8n's built-in HubSpot or Salesforce node (upsert by email), mapping fields from `$json.crm`. `lifecycle_stage` needs a small mapping to the CRM's own values (in HubSpot, `sql` → `salesqualifiedlead`, `mql` → `marketingqualifiedlead`). |
| `ANTHROPIC_API_KEY` from the environment | n8n credential | Create a Header Auth credential (`x-api-key`) and select it on **Claude: extract signals**. Leave `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` for now: seven other expressions still read `$env` (`ANTHROPIC_BASE_URL`, `LLM_MODEL`, the CRM and Slack URLs, `REPLY_DETAIL`). To lock env access down, move those values into credentials or hard-code them in the nodes first, then set the flag to `true`. |
| `sink` in `enrichment.allowHosts` | (none) | Remove it from `config/policy.json` and rebuild. |
| Fixture homepages | Real websites | Route the **Fetch homepage** node through an egress proxy that blocks private address ranges after DNS resolution and caps response size. |

## Checklist before going live

**Security**
- [ ] Put the webhook behind the form backend, or require a shared-secret header (n8n's Webhook node supports Header Auth).
- [ ] Rate-limit per IP and per email domain. Every request costs a model call.
- [ ] Egress proxy for the homepage fetch (see above).
- [ ] Keep `REPLY_DETAIL=minimal`.

**Reliability**
- [ ] Answer the form at once and process asynchronously: one workflow acknowledges and queues the lead, a second does the triage. That takes the model latency out of the visitor's page load.
- [ ] Add a circuit breaker for model-API outages, so the review channel gets one "outage" message instead of one alert per lead.
- [ ] Dedupe by email over a time window (n8n's Remove Duplicates node can compare against previous executions) so a double submit doesn't ping sales twice.
- [ ] Add an error workflow (n8n *Settings → Error workflow*) for failures outside the handled paths, including the review alert itself failing.
- [ ] Pin the model to a snapshot ID if one is available, and rerun the eval on every model change.

**Correctness**
- [ ] Verify "existing customer" claims against the CRM before fast-tracking expansion requests. Today a self-declared customer skips the score bar.
- [ ] Rebuild the eval on real, anonymized submissions (see [evaluation](evaluation.md#the-next-eval-id-run)) and set the score threshold from the sales team's own cost of a missed lead against a wasted ping.

## Running costs

Measured on the test set: about 1,530 input and 220 output tokens per lead.

| Model | Per lead | Per 1,000 leads | Per 10,000 leads / month |
|---|---|---|---|
| Claude Haiku 5.5 | $0.00026 | $0.26 | $2.60 |
| Claude Opus 5.5 | $0.0105 | $10.50 | $105 |

At typical B2B inbound volumes the model bill is small next to the value of one recovered hot lead. Model choice comes down to accuracy on harder data, not cost.

## What to monitor

| Metric | Why | Where from |
|---|---|---|
| Share of leads per route, weekly | Spots drift: a jump in `human_review` or `disqualify` means a problem with the model, the form or a spam wave | n8n executions, or CRM `lifecycle_stage` counts |
| `human_review` reasons | Separates outages (API errors) from genuinely unclear leads (low confidence) | `route_reason` field in the CRM |
| Rep overrides | When a rep moves a lead to a different stage, that's a labeled error, free eval data | CRM stage-change history |
| Time from form to first touch on `sales_now` | The business outcome this exists to improve | CRM activity timestamps |
| Meeting rate on `sales_now` | Whether "hot" really means hot | CRM / calendar |
| Cost per lead and p95 latency | Budget and form experience | `usage` field with `REPLY_DETAIL=full` logging, or the Anthropic console |

## Changing the policy

All routing numbers live in [`config/policy.json`](../config/policy.json): target-profile description, score weights, the sales threshold, and which inquiry types are disqualified. To change one:

1. Edit `config/policy.json`.
2. `npm run build` to regenerate the workflow, then `npm test`.
3. Rerun the eval on the labeled set (`npm run eval`). A policy change that drops hot-lead recall should not ship.
4. Re-import the workflow into n8n.
