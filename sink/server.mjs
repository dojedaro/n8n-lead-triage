// Local stand-ins for the services the workflow talks to, so it runs end to
// end with no Slack, CRM or (in fake mode) Anthropic account.
//
//   POST /hook/<name>     records the JSON body (Slack and CRM webhooks)
//   GET  /calls/<name>    returns what was recorded
//   DELETE /calls         clears all recordings
//   GET  /sites/<file>    serves fixture company homepages
//   POST /v1/messages     fake Messages API for CI (no model, keyword rules)

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const calls = new Map();

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

// Deterministic fake signals. Enough to exercise every route and the
// error path; it says nothing about model quality.
function fakeSignals(text) {
  const t = text.toLowerCase();
  const base = {
    company_size_band: "201-1000",
    industry: "e-commerce",
    icp_industry_match: "strong",
    use_case_match: "strong",
    urgency: "now",
    seniority: "manager",
    evidence: ["fake"],
    rep_brief: "Fake model output for CI.",
    confidence: "high",
  };
  if (t.includes("fake:support")) return { ...base, inquiry_type: "existing_customer_support" };
  if (t.includes("fake:spam")) return { ...base, inquiry_type: "spam_or_test" };
  if (t.includes("fake:unsure")) return { ...base, inquiry_type: "general_interest", confidence: "low" };
  if (t.includes("fake:nurture")) return { ...base, inquiry_type: "general_interest", urgency: "later" };
  if (t.includes("fake:badschema")) return { ...base, inquiry_type: "maybe" };
  return { ...base, inquiry_type: "buying_evaluation" };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://sink");
  const parts = url.pathname.split("/").filter(Boolean);
  try {
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });
    if (req.method === "POST" && parts[0] === "hook" && parts[1]) {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
      // Lets the e2e test simulate a CRM outage for one lead.
      if (parts[1] === "crm" && typeof body === "object" && String(body.email).startsWith("crmfail")) {
        return send(res, 500, { error: "fake CRM outage" });
      }
      if (!calls.has(parts[1])) calls.set(parts[1], []);
      calls.get(parts[1]).push(body);
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && parts[0] === "calls" && parts[1]) return send(res, 200, calls.get(parts[1]) ?? []);
    if (req.method === "DELETE" && parts[0] === "calls") {
      calls.clear();
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && parts[0] === "sites" && parts[1]) {
      const html = await readFile(join(here, "sites", basename(parts[1])), "utf8");
      return send(res, 200, html, "text/html; charset=utf-8");
    }
    if (req.method === "POST" && url.pathname === "/v1/messages") {
      const body = JSON.parse(await readBody(req));
      const text = body.messages?.map((m) => m.content).join("\n") ?? "";
      if (text.includes("fake:error")) return send(res, 500, { type: "error", error: { type: "api_error", message: "fake outage" } });
      return send(res, 200, {
        id: "msg_fake",
        type: "message",
        role: "assistant",
        model: `fake-${body.model}`,
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify(fakeSignals(text)) }],
        usage: { input_tokens: 0, output_tokens: 0 },
      });
    }
    send(res, 404, { error: "not found" });
  } catch (err) {
    send(res, err.code === "ENOENT" ? 404 : 500, { error: String(err.message) });
  }
});

server.listen(8080, () => console.log("sink listening on :8080"));
