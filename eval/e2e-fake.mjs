// End-to-end check of the running workflow against the fake Messages API
// in the sink (start it with: scripts/up.sh --fake). Costs $0 and proves
// the wiring: every route, the Slack and CRM calls, enrichment, the 422
// path, that an API outage goes to human_review, and that a CRM outage
// still routes the lead and alerts the review channel.
//
// This says nothing about model quality; eval/run.mjs measures that.

import assert from "node:assert/strict";

const N8N = process.env.N8N_URL ?? "http://localhost:5679";
const SINK = process.env.SINK_URL ?? "http://localhost:8089";

async function post(body) {
  const r = await fetch(`${N8N}/webhook/lead`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() };
}
const calls = async (name) => (await fetch(`${SINK}/calls/${name}`)).json();
const lead = (message, extra = {}) => ({ name: "Test Person", email: "t@co.example", employees: "201-1000", message, ...extra });

const cases = [
  { name: "buying lead -> sales_now + Slack sales", body: lead("fake:buy need it now", { website: "http://sink:8080/sites/brightcart.html" }), route: "sales_now", slack: "slack-sales", enriched: true },
  { name: "support", body: lead("fake:support my login fails"), route: "support" },
  { name: "spam -> disqualify", body: lead("fake:spam"), route: "disqualify" },
  { name: "nurture", body: lead("fake:nurture maybe next year"), route: "nurture" },
  { name: "low confidence -> human_review + Slack review", body: lead("fake:unsure"), route: "human_review", slack: "slack-review" },
  { name: "schema violation -> human_review", body: lead("fake:badschema"), route: "human_review", slack: "slack-review" },
  { name: "API outage -> human_review", body: lead("fake:error"), route: "human_review", slack: "slack-review" },
  { name: "CRM outage -> still routed, review channel alerted", body: lead("fake:buy", { email: "crmfail@co.example" }), route: "sales_now", slack: "both", crm: 0 },
  { name: "SSRF website is not fetched", body: lead("fake:buy", { website: "http://169.254.169.254/latest/meta-data" }), route: "sales_now", slack: "slack-sales", enriched: false },
];

await fetch(`${SINK}/calls`, { method: "DELETE" });
let failed = 0;

const bad = await post({ email: "nope" });
try {
  assert.equal(bad.status, 422);
  assert.equal(bad.json.ok, false);
  console.log("ok   invalid form -> 422");
} catch (e) {
  failed++;
  console.log("FAIL invalid form -> 422:", e.message);
}

for (const c of cases) {
  const before = { crm: (await calls("crm")).length, sales: (await calls("slack-sales")).length, review: (await calls("slack-review")).length };
  const { status, json } = await post(c.body);
  try {
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.route, c.route, json.reason);
    if (c.enriched !== undefined) assert.equal(json.enrichment_used, c.enriched, "enrichment_used");
    const crm = await calls("crm");
    assert.equal(crm.length, before.crm + (c.crm ?? 1), "CRM upserts");
    if ((c.crm ?? 1) === 1) assert.equal(crm.at(-1).email, c.body.email);
    const sales = (await calls("slack-sales")).length - before.sales;
    const review = (await calls("slack-review")).length - before.review;
    assert.equal(sales, ["slack-sales", "both"].includes(c.slack) ? 1 : 0, "Slack sales alerts");
    assert.equal(review, ["slack-review", "both"].includes(c.slack) ? 1 : 0, "Slack review alerts");
    console.log(`ok   ${c.name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${c.name}: ${e.message}`);
  }
}

console.log(failed ? `\n${failed} check(s) failed` : `\nAll ${cases.length + 1} end-to-end checks passed`);
process.exit(failed ? 1 : 0);
