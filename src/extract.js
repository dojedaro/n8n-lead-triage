// Turns a fetched homepage into a short block of plain text for the prompt.

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

function decode(s) {
  return s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m);
}

export function extractPage(html, maxChars) {
  const src = typeof html === "string" ? html : "";
  const title = decode((src.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").trim());
  const description = decode(
    src.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? "",
  ).trim();
  const text = decode(
    src
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
  return {
    title: title.slice(0, 200),
    description: description.slice(0, 400),
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars,
  };
}
