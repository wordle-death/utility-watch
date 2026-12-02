export const MAX_COMPARE = 4;

/** "13478-la,6452-GA" → valid, distinct, upper-cased keys, at most four. */
export function parseKeys(arg) {
  return [...new Set((arg || "").split(",").map((k) => k.trim().toUpperCase()).filter((k) => /^\d+-[A-Z]{2}$/.test(k)))]
    .slice(0, MAX_COMPARE);
}
