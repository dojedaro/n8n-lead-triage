// Turns the model's signals into a route with fixed rules. The model never
// picks the route itself, so the growth team can read, test and change the
// rules (config/policy.json) without touching the prompt.

import { validateSignals } from "./schema.js";

export const ROUTES = ["sales_now", "nurture", "support", "disqualify", "human_review"];

const LIFECYCLE = {
  sales_now: "sql",
  nurture: "mql",
  support: "customer",
  disqualify: "disqualified",
  human_review: "needs_review",
};

export function scoreSignals(s, cfg) {
  const w = cfg.weights;
  return (
    w.company_size_band[s.company_size_band] +
    w.icp_industry_match[s.icp_industry_match] +
    w.use_case_match[s.use_case_match] +
    w.urgency[s.urgency] +
    w.seniority[s.seniority]
  );
}

export function routeFromSignals(s, cfg) {
  if (s.confidence === "low") return { route: "human_review", reason: "model confidence is low", score: null };
  if (cfg.disqualifyTypes.includes(s.inquiry_type)) {
    return { route: "disqualify", reason: `inquiry type is ${s.inquiry_type}`, score: null };
  }
  if (s.inquiry_type === "existing_customer_support") {
    return { route: "support", reason: "existing customer with a product problem", score: null };
  }
  if (s.inquiry_type === "existing_customer_expansion") {
    return { route: "sales_now", reason: "existing customer wants to expand", score: null };
  }
  const score = scoreSignals(s, cfg);
  const bar = cfg.thresholds.sales_now;
  if (s.inquiry_type === "buying_evaluation" && score >= bar) {
    return { route: "sales_now", reason: `buying evaluation with fit score ${score} (bar ${bar})`, score };
  }
  return { route: "nurture", reason: `${s.inquiry_type} with fit score ${score} (bar ${bar})`, score };
}

// Pulls the JSON out of a Messages API response, or says why it can't.
// With onError=continue, a failed HTTP call arrives here as { error: ... }.
export function parseModelResponse(resp) {
  if (!resp || typeof resp !== "object") return { error: "empty response from the model API" };
  if (resp.error) {
    const e = resp.error;
    const msg = typeof e === "string" ? e : e.message || e.description || JSON.stringify(e);
    return { error: `model API call failed: ${String(msg).slice(0, 200)}` };
  }
  if (resp.stop_reason === "refusal") return { error: "model refused" };
  if (resp.stop_reason === "max_tokens") return { error: "model output was cut off (max_tokens)" };
  const text = (resp.content || []).find((b) => b.type === "text")?.text;
  if (!text) return { error: "model returned no text block" };
  try {
    return { signals: JSON.parse(text) };
  } catch {
    return { error: "model returned invalid JSON" };
  }
}

function slackText(lead, d) {
  const who = [lead.name, lead.job_title, lead.company].filter(Boolean).join(", ") || lead.email;
  const head = d.route === "sales_now" ? ":fire: Hot lead" : ":eyes: Lead needs a human";
  const brief = d.signals?.rep_brief ? `\n>${slackEscape(d.signals.rep_brief, 400)}` : "";
  const score = d.score == null ? "" : ` · score ${d.score}`;
  return `${head}: ${slackEscape(who, 200)} (${slackEscape(lead.email, 200)})${score}\nWhy: ${slackEscape(d.reason, 300)}${brief}`;
}

// Slack treats <...> as links and mentions (<!channel>, <https://x|text>),
// so every stranger-typed or model-written string is escaped and capped.
export function slackEscape(s, max = 300) {
  return String(s ?? "")
    .slice(0, max)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function decide(lead, enrichment, resp, cfg) {
  const parsed = parseModelResponse(resp);
  let signals = null;
  let result;
  if (parsed.error) {
    result = { route: "human_review", reason: parsed.error, score: null };
  } else {
    const problems = validateSignals(parsed.signals);
    if (problems.length) {
      result = { route: "human_review", reason: `model output failed validation: ${problems.join("; ")}`, score: null };
    } else {
      signals = parsed.signals;
      result = routeFromSignals(signals, cfg);
    }
  }
  const decision = {
    lead_id: lead.lead_id,
    email: lead.email,
    route: result.route,
    score: result.score,
    reason: result.reason,
    signals,
    enrichment_used: Boolean(enrichment?.ok),
    enrichment_error: enrichment?.ok ? null : (enrichment?.error ?? "no enrichment"),
    model: resp?.model ?? null,
    usage: resp?.usage
      ? { input_tokens: resp.usage.input_tokens ?? 0, output_tokens: resp.usage.output_tokens ?? 0 }
      : null,
  };
  decision.slack_text = slackText(lead, decision);
  decision.crm = {
    email: lead.email,
    name: lead.name,
    company: lead.company,
    job_title: lead.job_title,
    lifecycle_stage: LIFECYCLE[result.route],
    lead_score: result.score,
    route_reason: result.reason,
    rep_brief: signals?.rep_brief?.slice(0, 1000) ?? null,
    source: lead.source,
  };
  return decision;
}
