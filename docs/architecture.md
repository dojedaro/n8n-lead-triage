# Architecture

*For engineers and technical reviewers: what each node does, what data moves between them, and how failures are handled.*

![The workflow in the n8n editor](images/workflow-canvas.png)

## The flow at a glance

```mermaid
flowchart LR
  F[Website form] -->|POST /webhook/lead| N[Normalize lead]
  N --> V{Valid?}
  V -->|no| R422[Reply 422]
  V -->|yes| S{Has safe website?}
  S -->|yes| H[Fetch homepage] --> X[Extract page text]
  S -->|no| Z[No enrichment]
  X --> B[Build Claude request]
  Z --> B
  B --> C[Claude: extract signals]
  C --> D[Decide route]
  D --> CRM[CRM: upsert contact]
  CRM -->|error| A1[Alert: CRM write failed] --> SW
  CRM -->|success| SW{Route}
  SW -->|sales_now| SL1[Slack: hot lead]
  SL1 -->|error| A2[Alert: Slack alert failed] --> OK
  SW -->|human_review| SL2[Slack: needs review]
  SW -->|nurture / support / disqualify| OK[Reply with decision]
  SL1 --> OK
  SL2 --> OK
```

There is one lead per execution: the form posts one submission and the webhook waits for the reply.

## Node by node

The workflow has 18 nodes plus a sticky note. Code nodes run logic from [`src/`](../src), pasted in at build time (see [How the code gets into n8n](#how-the-code-gets-into-n8n)).

| # | Node | Type | What it does |
|---|---|---|---|
| 1 | **Lead form webhook** | Webhook | `POST /webhook/lead`. Replies later, from a Respond node, so the caller gets the decision. |
| 2 | **Normalize lead** | Code: [`normalize.js`](../src/normalize.js) | Trims and caps every field, lower-cases the email, flags free email providers (Gmail, Naver, …), maps the employee dropdown to a known band, and caps the message at 4,000 characters. It works out the homepage URL from the `website` field, or from the email domain when that isn't a free provider, then runs the SSRF guard on it. It also makes a stable `lead_id` (FNV-1a hash of the email, because n8n Code nodes block the `crypto` module). |
| 3 | **Valid?** | IF | Needs a valid email and a non-empty message. |
| 4 | **Reply 422** | Respond to Webhook | `{ ok: false, errors: [...] }` for invalid input. No model call is made. |
| 5 | **Has safe website?** | IF | True only if the URL passed the SSRF guard. |
| 6 | **Fetch homepage** | HTTP Request | GET with a 4 s timeout and up to 3 redirects. Errors continue on the normal output, so a dead website never blocks the lead. |
| 7 | **Extract page text** | Code: [`extract.js`](../src/extract.js) | Pulls the `<title>` and meta description, strips scripts, styles and tags, and keeps 3,000 characters. On any fetch error it records `enrichment.ok = false` and why. |
| 8 | **No enrichment** | Code | Same output shape as node 7, with `ok: false`, so the next node doesn't care which branch ran. |
| 9 | **Build Claude request** | Code: [`prompt.js`](../src/prompt.js) | Builds the Messages API body: system prompt, user content with the lead and website text fenced in `<lead>` / `<website>` tags (with `<` escaped), `output_config.format` set to the JSON schema from [`schema.js`](../src/schema.js), and `effort: low`. |
| 10 | **Claude: extract signals** | HTTP Request | `POST {ANTHROPIC_BASE_URL}/v1/messages`, `anthropic-version: 2026-10-21`. The model comes from `LLM_MODEL`. 30 s timeout, 2 attempts. Errors continue on the normal output so node 11 can route them to review. |
| 11 | **Decide route** | Code: [`decide.js`](../src/decide.js) | Parses and validates the model output, scores it, picks the route, and builds the CRM record and the Slack text. |
| 12 | **CRM: upsert contact** | HTTP Request | POSTs the CRM record to `CRM_WEBHOOK_URL`. Up to 3 attempts. On failure it takes the **error output**. |
| 13 | **Alert: CRM write failed** | HTTP Request | Warns the review channel, then routing carries on. A lost CRM write never stops the hot-lead alert. |
| 14 | **Route** | Switch | Five named outputs: `sales_now`, `nurture`, `support`, `disqualify`, `human_review`. |
| 15 | **Slack: hot lead** | HTTP Request | Alert to `SLACK_SALES_WEBHOOK_URL`. On failure it takes the error output. |
| 16 | **Alert: Slack alert failed** | HTTP Request | Warns the review channel that the hot-lead alert didn't go out. |
| 17 | **Slack: needs review** | HTTP Request | Alert to `SLACK_REVIEW_WEBHOOK_URL` for `human_review`. |
| 18 | **Reply with decision** | Respond to Webhook | `{ ok, lead_id, route }` by default. With `REPLY_DETAIL=full` it returns the whole decision (used by the eval and the end-to-end test). |

## Data contracts

### 1. Form input (what the website posts)

```json
{
  "name": "Omar Haddad",
  "email": "omar@lendwise.example",
  "company": "LendWise",
  "job_title": "Customer Operations Lead",
  "employees": "11-50",
  "website": "https://lendwise.example",
  "message": "Looking for pricing for an enterprise rollout to about 120 support agents...",
  "source": "pricing-page"
}
```

(In the eval, `website` pointed at a fixture page served by the local sink.) Only `email` and `message` are required. `employees` is one of `1-10`, `11-50`, `51-200`, `201-1000`, `1000+`, and anything else becomes `unknown`.

### 2. Signals (what Claude must return)

Enforced by structured outputs (`output_config.format: { type: "json_schema", ... }`) and validated again in node 11. This is a real output for the lead above (test lead t03), cut down to the main fields:

```json
{
  "inquiry_type": "buying_evaluation",
  "company_size_band": "1000+",
  "icp_industry_match": "strong",
  "use_case_match": "strong",
  "urgency": "this_quarter",
  "seniority": "manager",
  "evidence": [
    "Looking for pricing for an enterprise rollout to about 120 support agents ...",
    "LendWise is a fintech lender with 2,400 employees across 14 countries."
  ],
  "confidence": "high"
}
```

Note `company_size_band: "1000+"`: the form said `11-50`, but the homepage said 2,400 employees, and the schema tells the model to trust concrete evidence over the form field. The full schema also has `industry` (free text) and `rep_brief` (one sentence for the rep). All enum values are in [`src/schema.js`](../src/schema.js).

### 3. Decision (output of node 11)

```json
{
  "lead_id": "488d1b83",
  "email": "omar@lendwise.example",
  "route": "sales_now",
  "score": 92,
  "reason": "buying evaluation with fit score 92 (bar 70)",
  "signals": { "...": "as above" },
  "enrichment_used": true,
  "enrichment_error": null,
  "model": "claude-opus-5-5",
  "usage": { "input_tokens": 1641, "output_tokens": 285 },
  "slack_text": ":fire: Hot lead: ...",
  "crm": { "email": "...", "lifecycle_stage": "sql", "lead_score": 92, "route_reason": "...", "rep_brief": "..." }
}
```

`crm.lifecycle_stage` maps routes to CRM stages: `sales_now → sql`, `nurture → mql`, `support → customer`, `disqualify → disqualified`, `human_review → needs_review`. These values are from the real Opus run of test lead t03; every per-run output is in [`eval/results/`](../eval/results).

## How the route is decided

All of this is in [`src/decide.js`](../src/decide.js), and all the numbers are in [`config/policy.json`](../config/policy.json). The checks run in order:

1. Model output is missing, refused, cut off, not JSON, or fails the schema → **human_review** (with the reason).
2. `confidence` is `low` → **human_review**.
3. `inquiry_type` is a job/recruiting request, student/research, vendor/partnership pitch, competitor, or spam/test → **disqualify**.
4. `existing_customer_support` → **support**.
5. `existing_customer_expansion` → **sales_now** (no score bar; see the caveat in [production notes](production.md)).
6. Otherwise a fit score is computed:

| Signal | Points |
|---|---|
| Company size | 1–10: 0 · 11–50: 10 · 51–200: 25 · 201–1000: 30 · 1000+: 20 · unknown: 10 |
| Industry fit | strong 25 · partial 12 · none 0 · unknown 8 |
| Use-case fit | strong 25 · partial 12 · none 0 |
| Urgency | now 20 · this quarter 15 · later 0 · unknown 5 |
| Seniority | executive 10 · manager 7 · individual contributor 3 · unknown 3 |

7. `buying_evaluation` with a score of **70 or more** → **sales_now**. Anything else → **nurture**.

1000+ scores below 201–1000 on purpose: the made-up product targets mid-market companies, and enterprise deals follow a different sales motion.

## Failure handling

| What fails | What happens | Tested by |
|---|---|---|
| Form missing email or message | 422 reply, no model call | e2e (invalid email), unit (both) |
| Homepage down, slow or blocked | Lead continues without enrichment; `enrichment_error` records why | e2e and unit cover the *blocked* case only; a down or slow site is not tested |
| Claude API error or timeout (after 2 attempts) | `human_review` + review alert | e2e (fake 500), unit |
| Refusal, `max_tokens` cut-off, invalid JSON, no text, schema violation | `human_review` + review alert | unit (7 failure cases, incl. API error and empty response), e2e (schema violation) |
| CRM write fails (after 3 attempts) | Review channel alerted, routing continues | e2e (fake CRM outage) |
| Hot-lead Slack alert fails | Review channel alerted | unit (wiring check) |
| The review alert itself fails | Not caught (disclosed in the README) | n/a |

## Security controls

- **SSRF guard** on the homepage fetch, written in allow-list style (`isSafeUrl` in [`normalize.js`](../src/normalize.js)). It refuses non-http(s) schemes, private and metadata IPs, decimal/hex/octal IP forms, single-label and internal names, and trailing-dot tricks, with 22 blocked-URL cases in the tests, including encoded-IP and trailing-dot bypasses. Known gaps (no DNS resolution, redirects) are listed in the README.
- **Prompt-injection hygiene:** stranger-typed text is fenced and `<`-escaped so it can't close the tags, the system prompt says to treat it as data, and the model never picks the route.
- **Slack escaping:** `&`, `<` and `>` are escaped and lengths capped, so a form can't send `<!channel>` pings or disguised links.
- **Minimal reply:** the submitter gets only the route, not the score, reason or evidence.
- **Secrets:** the API key comes from the environment, and a unit test fails if `sk-ant-` ever appears in the workflow JSON.

## How the code gets into n8n

n8n Code nodes can't `import` files, and a workflow JSON is awkward to review or test. So:

1. The logic is written as ordinary ES modules in [`src/`](../src) and unit-tested with `node --test`.
2. [`scripts/build-workflow.mjs`](../scripts/build-workflow.mjs) builds `workflows/lead-triage.json`. It strips `import`/`export`, inlines `config/policy.json` as a `CONFIG` constant, and pastes the bundle plus a short entry point into each Code node.
3. CI runs `npm run check`, which fails if the committed JSON doesn't match what `src/` and `config/` would produce. The tested code and the deployed workflow can't drift apart.

## Local test harness

[`sink/server.mjs`](../sink/server.mjs) is a small Node server that runs next to n8n in Docker Compose. It:

- records POSTs to `/hook/<name>`, standing in for Slack and the CRM;
- serves the fictional companies' homepages from `sink/sites/`;
- fakes the Messages API at `/v1/messages`, returning keyword-driven signals (and a 500 for `fake:error`), so CI can run the whole workflow at $0.

[`eval/e2e-fake.mjs`](../eval/e2e-fake.mjs) drives the 10 end-to-end checks against it.
