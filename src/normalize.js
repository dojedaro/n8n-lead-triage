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

const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".corp"];

function isPublicIPv4(host) {
  // Strict dotted quad only: no leading zeros, so octal/short forms never match.
  const m = host.match(/^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((x) => x > 255)) return false;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this-net, private, loopback, multicast/reserved
  if (a === 169 && b === 254) return false; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
  return true;
}

// Decides whether the homepage fetch may call this URL. Allow-list style:
// a host passes only if it is (a) listed in allowHosts, (b) a strict public
// dotted-quad IPv4, or (c) a multi-label DNS name with an alphabetic TLD
// that is not an internal suffix. Everything else is refused: decimal, hex
// and octal IP forms, single-label names (Docker service names such as
// "n8n"), trailing-dot tricks and IPv6 literals.
// It does not resolve DNS or follow redirects itself, so a public name that
// points at a private IP still gets through; see the README's limitations.
// Parses with a regex, not new URL(): n8n's Code-node sandbox may not
// provide the URL class, and then every site would look unsafe.
export function isSafeUrl(url, { blockedHosts = [], allowHosts = [] } = {}) {
  const m = typeof url === "string" && url.match(/^(https?):\/\/(?:[^@\/?#]*@)?(\[[^\]]*\]|[^:\/?#]+)(?::(\d+))?(?:[\/?#]|$)/i);
  if (!m) return false;
  const host = m[2].toLowerCase();
  if (!host || host.endsWith(".") || host.startsWith("[")) return false;
  if (allowHosts.includes(host)) return true;
  if (blockedHosts.includes(host)) return false;
  if (/^[\d.]+$/.test(host) || /^0x/.test(host) || /\.0x/.test(host)) return isPublicIPv4(host);
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((l) => !/^[a-z0-9-]{1,63}$/.test(l))) return false;
  if (!/^[a-z]{2,63}$/.test(labels.at(-1))) return false;
  if (host === "localhost" || INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) return false;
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
  const enrichUrl = website && isSafeUrl(website, cfg.enrichment) ? website : null;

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
