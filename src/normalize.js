// Validates and cleans one raw form submission. Pure function: no I/O.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIZE_BANDS = ["1-10", "11-50", "51-200", "201-1000", "1000+"];

// FNV-1a, 32-bit. Stable lead IDs without needing the crypto module,
// which n8n Code nodes block by default.
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function clean(v, max = 300) {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

// Blocks obvious SSRF targets: non-http(s) schemes, localhost, and IP
// literals in private, loopback, link-local and metadata ranges.
// It does not resolve DNS, so a public name that points at a private IP
// still gets through; see the README's limitations.
// Parses with a regex, not new URL(): n8n's Code-node sandbox may not
// provide the URL class, and then every site would look unsafe.
export function isSafeUrl(url, blockedHosts = []) {
  const m = typeof url === "string" && url.match(/^(https?):\/\/(?:[^@\/?#]*@)?(\[[^\]]*\]|[^:\/?#]+)(?::(\d+))?(?:[\/?#]|$)/i);
  if (!m) return false;
  const host = m[2].toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (blockedHosts.includes(host) || host.endsWith(".localhost")) return false;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  if (host.includes(":")) return false; // IPv6 literals: refuse rather than parse
  return true;
}

export function normalizeLead(raw, cfg) {
  const body = raw && typeof raw === "object" ? raw : {};
  const errors = [];

  const email = clean(body.email, 200).toLowerCase();
  if (!EMAIL_RE.test(email)) errors.push("email is missing or invalid");

  const rawMessage = typeof body.message === "string" ? body.message.trim() : "";
  if (!rawMessage) errors.push("message is missing");
  const message = rawMessage.slice(0, cfg.limits.maxMessageChars);

  const emailDomain = email.includes("@") ? email.split("@")[1] : "";
  const isFreeEmail = cfg.freeEmailDomains.includes(emailDomain);

  let employees = clean(body.employees, 20);
  if (!SIZE_BANDS.includes(employees)) employees = "unknown";

  let website = clean(body.website, 300);
  if (website && !/^https?:\/\//i.test(website)) website = "https://" + website;
  if (!website && emailDomain && !isFreeEmail && cfg.enrichment.deriveWebsiteFromEmail) {
    website = "https://" + emailDomain;
  }
  const enrichUrl = website && isSafeUrl(website, cfg.enrichment.blockedHosts) ? website : null;

  return {
    ok: errors.length === 0,
    errors,
    lead: {
      lead_id: email ? fnv1a(email) : null,
      name: clean(body.name, 120),
      email,
      email_domain: emailDomain,
      is_free_email: isFreeEmail,
      company: clean(body.company, 160),
      job_title: clean(body.job_title, 160),
      employees,
      website: website || null,
      message,
      message_truncated: rawMessage.length > message.length,
      source: clean(body.source, 80) || null,
    },
    enrich_url: enrichUrl,
  };
}
