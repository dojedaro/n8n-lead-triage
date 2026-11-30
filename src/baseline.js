// Keyword baseline: what a growth-ops person might build in an afternoon
// without an LLM. Written before any model run and not tuned on results.
// It sees the same form fields but cannot read the website.

const FREE = /@(gmail|yahoo|hotmail|outlook|naver|daum|icloud|proton|protonmail|qq|163)\./i;

export function baselineRoute(lead) {
  const m = (lead.message || "").toLowerCase();
  const has = (re) => re.test(m);
  if (m.replace(/\W/g, "").length < 10 || has(/\b(test|asdf|qwerty)\b/)) return "disqualify";
  if (has(/\b(unsubscribe|crypto|followers)\b/)) return "disqualify";
  if (has(/\b(resume|cv|job|role|position|hiring|internship|recruit\w*|candidates?)\b/)) return "disqualify";
  if (has(/\b(student|thesis|class project|phd|survey|dissertation)\b/)) return "disqualify";
  if (has(/\b(agency|we help|we offer|partnership|reseller|seo|outsourc\w*)\b/)) return "disqualify";
  if (has(/\b(login|log in|password|invoice|charged|bug|error|not working|stopped|export|429)\b/)) return "support";
  const bigEnough = ["51-200", "201-1000", "1000+"].includes(lead.employees);
  const buyingWord = has(/\b(demo|pricing|price|quote|cost|trial|rfp|buy|purchase|contract)\b/);
  if (buyingWord && bigEnough && !FREE.test(lead.email)) return "sales_now";
  return "nurture";
}
