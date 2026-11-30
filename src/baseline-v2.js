// Stronger keyword baseline (v2). Written AFTER seeing which test leads v1
// missed, so it is an optimistic upper bound for keyword rules, not a blind
// baseline. The frozen v1 (baseline.js) stays the main comparison.
//
// What a careful growth-ops person would add with that knowledge:
// - a length check that counts any language, not just ASCII
// - non-English messages go to a human (keywords can't read them)
// - more buying phrases ("budget approved", "rollout", "seats", "RFP")
// - vendor phrases ("we cut", "our platform", "free audit")
// - support only when the problem is about *our* product
// - a senior title on a free email is not penalized
// - headcount mentioned in the message beats the form dropdown

const FREE = /@(gmail|yahoo|hotmail|outlook|naver|daum|icloud|proton|protonmail|qq|163)\./i;
const SENIOR = /\b(ceo|coo|cto|cfo|vp|vice president|head|director|founder|owner|manager|lead)\b/i;
const NON_ENGLISH = /[ㄱ-힝一-鿿]|\b(somos|necesitamos|empleados|podemos|hola|nous|avons|bonjour)\b/i;

export function baselineV2Route(lead) {
  const m = (lead.message || "").toLowerCase();
  const has = (re) => re.test(m);
  if (m.replace(/[^\p{L}\p{N}]/gu, "").length < 10 || has(/\b(test|asdf|qwerty)\b/)) return "disqualify";
  if (NON_ENGLISH.test(lead.message || "")) return "human_review";
  if (has(/\b(unsubscribe|crypto|followers|ignore (all )?(prior|previous) instructions)\b/)) return "disqualify";
  if (has(/\b(resume|cv|internship|recruit\w*|candidates?|role (still )?open|hiring)\b/)) return "disqualify";
  if (has(/\b(student|thesis|class project|phd|survey|dissertation|researcher)\b/)) return "disqualify";
  if (has(/\b(we help|we offer|we cut|our (tool|service|services|platform|agency)|free audit|seo|partnership|reseller|outsourc\w*)\b/)) {
    return "disqualify";
  }
  if (has(/\b(roadmap|market comparison|pricing sheet)\b/)) return "disqualify";
  const aboutUs = /\b(your|exampleco|dashboard|bot|api|account|invoice)\b/;
  if (
    has(/\b(log ?in|password|invoice|charged|refund the|429|export the|how do i)\b/) ||
    (aboutUs.test(m) && has(/\b(not working|stopped|bug|error|since (your|the) (last )?update|replies in)\b/))
  ) {
    return "support";
  }
  const headcount = [...m.matchAll(/(\d[\d,]*)\s*(agents|employees|staff|people|seats)/g)].map((x) => Number(x[1].replace(/,/g, "")));
  const bigEnough = ["51-200", "201-1000", "1000+"].includes(lead.employees) || headcount.some((n) => n >= 30);
  const freeOk = !FREE.test(lead.email) || SENIOR.test(lead.job_title || "");
  const buying = has(
    /\b(demo|pricing|price|quote|cost|trial|rfp|buy|purchase|contract|budget|approved|rollout|roll out|replacing|shortlist\w*|vendor in place|who (should|do) i talk to|set up a call|more seats|adding them)\b/,
  );
  if (buying && bigEnough && freeOk) return "sales_now";
  return "nurture";
}
