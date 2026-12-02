// Every utility's yearly record, loaded on demand (about 1.4 MB, compressed in transit) for utility pages and compare.
let pending = null;

/** { utilities: { "13478-LA": { name, state, type, rows: [{ year, saidi_with, ... }] } }, peer_rule } */
export function loadHistory() {
  if (!pending) {
    pending = fetch(`${import.meta.env.BASE_URL}data/utilities.json`)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((raw) => {
        const utilities = {};
        for (const [key, u] of Object.entries(raw.utilities)) {
          utilities[key] = { ...u, key, rows: u.rows.map((row) => Object.fromEntries(raw.fields.map((f, i) => [f, row[i]]))) };
        }
        return { ...raw, utilities };
      })
      .catch((error) => { pending = null; throw error; });
  }
  return pending;
}

/** The latest year with an outage figure, or null. */
export const latestRow = (u) => [...u.rows].reverse().find((r) => r.saidi_with != null || r.saidi_without != null) || null;
