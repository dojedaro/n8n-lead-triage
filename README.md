# n8n lead triage: Claude reads the lead, rules decide the route

[![CI](https://github.com/dojedaro/n8n-lead-triage/actions/workflows/ci.yml/badge.svg)](https://github.com/dojedaro/n8n-lead-triage/actions/workflows/ci.yml)

An [n8n](https://n8n.io) workflow for a growth team. It takes every inbound "contact sales" form, reads the company's homepage, has Claude pull out buying signals as schema-checked JSON, and sends the lead to one of five routes: **sales now** (Slack alert to the sales channel), **nurture**, **support**, **disqualify**, or **human review**. Each lead is written to the CRM with a score, a reason and a one-line brief for the rep.

**Result on a 36-lead synthetic test set, 3 runs each:** Claude + rules routed **all 108 runs correctly**, with the same answer on every repeat. A keyword-rule baseline got **75%** and missed **5 of 10 hot leads**. Claude Haiku 5.5 and Opus 5.5 both hit that 100% ceiling, so this set can't tell them apart; Haiku cost **$0.00026 per lead**, Opus $0.0105. I wrote the test set, so read the [limits](#what-this-does-not-show) before quoting these numbers.

The import-ready workflow is [`workflows/lead-triage.json`](workflows/lead-triage.json).

![The workflow in the n8n editor](docs/images/workflow-canvas.png)
*The workflow running in n8n 2.49.8 (18 nodes). Screenshot from the local Docker setup in this repo.*

## For reviewers

| Read this | If you want |
|---|---|
| [Overview](docs/overview.md) | The problem, what it does, and the results, in plain language (5 min) |
| [Architecture](docs/architecture.md) | Every node, the data passed between them, failure handling, security controls |
| [Design decisions](docs/design-decisions.md) | The 11 main choices, what I didn't choose, and what each costs |
| [Evaluation](docs/evaluation.md) | How the test set was built and labeled, metrics, per-lead results, limits, the next eval |
| [Production notes](docs/production.md) | Connecting real Slack and a CRM, a go-live checklist, running costs, what to monitor |

**What this project demonstrates:** growth-ops workflow design in n8n; using an LLM for the language understanding while keeping the decision in auditable rules; structured outputs with validation and a human fallback on every failure; an eval with a frozen test set, a baseline and honest limits; SSRF and prompt-injection controls; and tested, CI-checked workflow code (16 unit tests, plus 10 end-to-end checks in real n8n on every push).

## Why it's built this way

Inbound demo requests lose value the longer they wait, and inbound forms carry a lot of noise (vendors pitching, job seekers, students, spam). Keyword rules can't tell "can we demo *our* SEO tool to you?" from "can we see a demo?". An LLM can, but an LLM picking routes on its own is hard to audit and easy to steer through the form. So the work is split:

| Step | Who does it | Why |
|---|---|---|
| Read the message and website, judge intent, size, fit, urgency | **Claude**, via structured outputs (`output_config.format` with a JSON schema) | This is the language-understanding part. It isn't tied to English keywords (the test set has a few Korean and Spanish leads, too few to measure by language). |
| Turn those signals into a score and a route | **Fixed rules** in [`src/decide.js`](src/decide.js), weights in [`config/policy.json`](config/policy.json) | The growth team can read, unit-test and retune the policy without touching the prompt. A prompt injection can't name a route directly, but it can still try to distort the signals the route is built from, so the risk is reduced, not removed. |
| Anything goes wrong (API down, refusal, cut-off output, invalid JSON, schema violation, low confidence) | **human_review**, plus a Slack alert to the review channel | A lead should never be silently dropped into nurture because a model call failed. |

```mermaid
flowchart LR
  F[Website form] -->|POST /webhook/lead| N[Normalize + validate]
  N -->|invalid| R422[422 reply]
  N --> S{Safe website?}
  S -->|yes| H[Fetch homepage] --> X[Extract text]
  S -->|no| Z[No enrichment]
  X --> B[Build Claude request]
  Z --> B
  B --> C[Claude: extract signals<br/>JSON schema output]
  C --> D[Decide route<br/>fixed rules]
  D --> CRM[CRM upsert]
  CRM -->|error| A1[Alert review channel] --> SW
  CRM -->|ok| SW{Route}
  SW -->|sales_now| SL1[Slack: hot lead]
  SL1 -->|error| A2[Alert review channel] --> OK
  SW -->|human_review| SL2[Slack: needs review]
  SW -->|nurture / support / disqualify| OK[Reply with decision]
  SL1 --> OK
  SL2 --> OK
```

### What a decision looks like

A real output from the Opus run (test lead t04: a COO writing from Gmail because the company domain is being migrated; keyword rules sent this hot lead to nurture). Shown in the current Slack format: the eval ran before Slack escaping was added, so the saved text used a `mailto:` link instead of the plain email:

```text
:fire: Hot lead: Grace Liu, COO, Kettle & Crate (grace.liu.coo@gmail.com) · score 105
Why: buying evaluation with fit score 105 (bar 70)
> Grace Liu, COO of Kettle & Crate, a ~150-person online kitchenware retailer, wants to automate
  refund and where-is-my-order tickets before the holiday peak in three weeks (she wrote from a
  personal Gmail address, citing a domain migration, so verify the company).
```

The webhook replies with just the route by default (`{ok, lead_id, route}`), so a form backend could show a "book a call" link to hot leads. Score, reason and quoted evidence stay internal: evidence can quote fetched page text, and echoing the score would let a spammer tune messages against the policy. `REPLY_DETAIL=full` returns everything; the eval uses it.

## Results

Run on 2026-11-30 through the real n8n workflow (n8n 2.49.8 in Docker), with the real Claude API. Each test lead was sent 3 times. Full per-run outputs are in [`eval/results/`](eval/results/).

Cost is computed from the token counts the API returned and hard-coded list prices (Opus 5.5: $4 / $20 per million input / output tokens; Haiku 5.5: $0.10 / $0.50), not from billing. Latency is for the whole workflow with homepages served by the local mock, so real-site fetches (up to 4 s) aren't included. 7 of the 36 test leads have a homepage to read, and there is no no-homepage comparison, so how much enrichment helps is unmeasured.

| Router | Accuracy (36 leads × 3) | 95% CI (per lead) | Hot-lead recall | Hot leads missed | Non-buyers sent to sales | Cost per lead | p50 latency |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.5 + rules | **100%** (108/108) | 90–100% | 10/10 | 0 | 0 | $0.0105 | 3.3 s |
| Claude Haiku 5.5 + rules | **100%** (108/108) | 90–100% | 10/10 | 0 | 0 | $0.00026 | 2.2 s |
| Keyword baseline | 75% (27/36) | 59–86% | 5/10 | 5 | 1 | $0 | — |

The interval counts distinct leads, not runs, because three runs of the same lead are not independent. 36 of 36 correct still leaves a plausible true accuracy as low as 90% on leads like these.

**Where keywords failed** (and Claude didn't): a hot lead with no buying words ("leadership approved budget this quarter, who do I talk to?"); a form that said 11–50 employees when the homepage said 2,400; a COO on Gmail; a Spanish request; "we tried building it ourselves and it's *not working*" (keywords read it as a support ticket); a product bug described without words like "error"; a competitor fishing for the price sheet (keywords sent it to sales); and a vendor pitch opening with "we're evaluating". One baseline miss, a Korean lead sent to disqualify, is a bug in the baseline rather than a limit of keywords: its "message too short" check counts only ASCII characters. I found it after the run and left the baseline as committed. Fixing it would give the baseline 28/36 (78%).

**What I'd do with this as a growth lead:** no difference between the models is detectable here, and Haiku costs about 1/40 as much (roughly $0.26 per 1,000 leads against $10.50). The next step is a harder eval to see whether that holds, not a switch based on this evidence. The default stays `claude-opus-5-5` until then; switching is one variable (`LLM_MODEL=claude-haiku-5-5`).

## What this does not show

- **The test set is mine and synthetic.** I wrote the 48 leads (12 dev, 36 test) and their labels, including cases designed to trip keyword rules. So the gap over the baseline is partly by design. It shows Claude handles those patterns, not what accuracy would be on real traffic. All companies are fictional (`.example` domains).
- **It hits a ceiling.** Both models scored 100%, so this set can't tell them apart or find where Claude breaks. The next step is to replay a few hundred real, anonymized form submissions labeled by a sales rep, and to add harder cases (ambiguous intent, mixed signals, injection hidden in the website text).
- **Labels are one person's judgment** about what an SDR team would want. No second labeler, so no agreement number.
- **The policy was not tuned on the test set.** Labels, routing policy and baseline were committed in [`4f9960e`](https://github.com/dojedaro/n8n-lead-triage/commit/4f9960e) before the first saved eval run, and the scoring and routing rules haven't changed since. "Held-out" means only "not used for tuning": the same person wrote the policy and the leads, knowing where keywords break. After the eval, a security review led to changes that don't touch routing (SSRF guard, Slack escaping, a minimal webhook reply, failure alerts, a shorter API timeout). The end-to-end test was rerun after those changes; the paid eval was not.
- **Per-class counts are tiny** (10 sales, 9 nurture, 5 support, 12 disqualify), and leads were sent one at a time, so there's nothing on load or concurrency.
- **No business outcome is measured.** Routing accuracy is a proxy. The numbers that matter are time to first touch, meeting rate on `sales_now` leads, and rep time wasted on bad alerts, and those need live traffic.
- **The homepage fetch has an allow-list-style SSRF guard.** It accepts only http/https with a strict public IPv4 or a multi-label DNS name. It refuses decimal, hex and octal IP forms, single-label and `.internal`/`.local` names, and trailing-dot tricks (22 bypass cases in the tests). It does not resolve DNS, and n8n follows up to 3 redirects, so a public name that points or redirects to a private address would get through. Page size isn't capped either. In production, run the fetch through an egress proxy. (`sink` is allow-listed only so the demo can serve fixture pages.)
- **Slack and the CRM are stand-ins.** In this repo they are generic JSON webhooks captured by a local mock (`sink/`). Pointing them at real Slack incoming webhooks works as is. A real CRM (HubSpot, Salesforce) would need its upsert endpoint, or n8n's built-in node, in place of the generic POST.
- **The webhook has no auth or rate limit**, and every POST costs a model call. Put it behind the form backend, or add a shared-secret header and a rate limit, before exposing it.
- **It answers synchronously.** The form waits for the model call: about 2 to 5 s typically (median 3.3 s on Opus, 2.2 s on Haiku), and about a minute in the worst case (2 attempts with a 30 s timeout). At volume, reply at once and process in a second workflow.
- **"Existing customer" is self-declared.** A message claiming to be a customer who wants more seats goes straight to `sales_now` without the score bar, and nothing checks the CRM. A CRM lookup before routing is the fix.
- **Failure alerting stops at Slack.** If the CRM write or the hot-lead alert fails after retries, the review channel is alerted (tested end to end). If that alert also fails, nothing else catches it. Retries also fire on 4xx errors, where they can't help.
- **The model alias can drift.** `claude-opus-5-5` is not pinned to a snapshot, so rerun the eval when the model changes.
- **No dedupe yet.** The same person submitting twice is upserted twice. The CRM upsert by email absorbs this, but a repeat hot lead would ping Slack twice.

## Run it

Needs Docker and Node 22+.

```bash
# $0 mode: fake Messages API, proves the wiring end to end
bash scripts/up.sh --fake
npm run e2e          # 10 checks: every route, Slack/CRM calls, enrichment, SSRF block, API and CRM outages

# Real Claude
cp .env.example .env   # add ANTHROPIC_API_KEY
bash scripts/up.sh
curl -X POST http://localhost:5679/webhook/lead -H 'content-type: application/json' \
  -d '{"name":"Ana","email":"ana@brightcart.example","employees":"201-1000",
       "website":"http://sink:8080/sites/brightcart.html",
       "message":"We need ticket automation before Black Friday. Demo this week?"}'

# The eval needs the full reply, so start n8n with: REPLY_DETAIL=full bash scripts/up.sh
npm run eval -- --label opus-5-5 --split test --repeats 3   # about $1.10 on Opus 5.5, $0.03 on Haiku 5.5
```

n8n's editor is at http://localhost:5679, bound to localhost only (ports 5679 and 8089 avoid clashing with an n8n you may already run on 5678). To use it in your own n8n, import `workflows/lead-triage.json`, set the environment variables from `.env.example`, and publish it.

## How the code is organized

n8n Code nodes can't import files, so the logic lives in plain modules that are unit-tested, and a build script pastes them into the workflow:

```
src/normalize.js     validate + clean the form, derive the website, SSRF guard
src/extract.js       homepage HTML -> short plain text
src/schema.js        the JSON schema Claude must fill, plus a validator
src/prompt.js        system prompt + request body (untrusted text is fenced and escaped)
src/decide.js        signals -> score -> route; every failure -> human_review
src/baseline.js      keyword baseline (frozen before any model run)
config/policy.json   ICP, weights, threshold, disqualify types: the knobs a growth team owns
scripts/build-workflow.mjs   builds workflows/lead-triage.json (CI fails if it is stale)
sink/server.mjs      local Slack/CRM/website stand-ins + a fake Messages API for CI
eval/                labeled leads, eval runner, saved results, e2e test
```

CI runs the unit tests, checks that the workflow JSON matches `src/`, then starts the real n8n image in Docker and runs the end-to-end checks against the fake API.

Design notes: the HTTP node calls the Messages API directly (`anthropic-version: 2026-10-21`, structured outputs, `effort: low`), so the exact request body is visible, versioned and tested. Claude calls get up to 2 attempts with a 30 s timeout, then fall through to `human_review` instead of failing the webhook. The API key is read from the environment so the repo runs with one command; in a shared n8n instance, store it as an n8n credential instead.

## License

MIT
