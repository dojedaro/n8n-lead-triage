// The JSON the model must return. Claude only extracts these signals;
// decide.js turns them into a route with fixed, testable rules.

export const ENUMS = {
  inquiry_type: [
    "buying_evaluation",
    "existing_customer_expansion",
    "general_interest",
    "existing_customer_support",
    "job_or_recruiting",
    "student_or_research",
    "vendor_or_partnership_pitch",
    "competitor",
    "spam_or_test",
  ],
  company_size_band: ["1-10", "11-50", "51-200", "201-1000", "1000+", "unknown"],
  icp_industry_match: ["strong", "partial", "none", "unknown"],
  use_case_match: ["strong", "partial", "none"],
  urgency: ["now", "this_quarter", "later", "unknown"],
  seniority: ["executive", "manager", "individual_contributor", "unknown"],
  confidence: ["high", "medium", "low"],
};

const enumProp = (key, description) => ({ type: "string", enum: ENUMS[key], description });

export const SIGNALS_SCHEMA = {
  type: "object",
  properties: {
    inquiry_type: enumProp(
      "inquiry_type",
      "What the sender actually wants, judged from the whole message, not from keywords.",
    ),
    company_size_band: enumProp(
      "company_size_band",
      "Best estimate of employee count. Prefer concrete evidence (message, website) over the form field when they conflict.",
    ),
    industry: { type: "string", description: "The sender's company industry in a few words, or 'unknown'." },
    icp_industry_match: enumProp("icp_industry_match", "How well the industry matches the ideal customer profile."),
    use_case_match: enumProp("use_case_match", "How well the stated need matches what the product does."),
    urgency: enumProp("urgency", "When they need a solution. 'now' means within about a month."),
    seniority: enumProp("seniority", "Seniority of the sender."),
    evidence: {
      type: "array",
      items: { type: "string" },
      description: "Up to 3 short quotes from the message or website that support the classification.",
    },
    rep_brief: {
      type: "string",
      description: "One sentence, in English, for a sales rep: who this is and what they want.",
    },
    confidence: enumProp("confidence", "low means the message is ambiguous and a human should look."),
  },
  required: [
    "inquiry_type",
    "company_size_band",
    "industry",
    "icp_industry_match",
    "use_case_match",
    "urgency",
    "seniority",
    "evidence",
    "rep_brief",
    "confidence",
  ],
  additionalProperties: false,
};

// Structured outputs should guarantee this shape. We still check, because
// the route depends on it and a proxy or a model change could break it.
export function validateSignals(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return ["not an object"];
  const errors = [];
  for (const [key, allowed] of Object.entries(ENUMS)) {
    if (!allowed.includes(s[key])) errors.push(`${key}=${JSON.stringify(s[key])} is not allowed`);
  }
  if (typeof s.industry !== "string") errors.push("industry must be a string");
  if (typeof s.rep_brief !== "string") errors.push("rep_brief must be a string");
  if (!Array.isArray(s.evidence) || s.evidence.some((e) => typeof e !== "string")) {
    errors.push("evidence must be a list of strings");
  }
  return errors;
}
