/** Some services answer with JSON text; only the sentence in it is for people: `401 {"error":{"message":"invalid x-api-key"}}` becomes `401 invalid x-api-key`. */
export const sentence = (m: string): string => {
  const at = m.search(/\{\s*"/);
  if (at < 0) return m;
  try { const j = JSON.parse(m.slice(at)) as { message?: unknown; error?: { message?: unknown } }, s = j.error?.message ?? j.message; return typeof s === "string" ? `${m.slice(0, at).trim()} ${s}`.trim() : m; } catch { return m; }
};
