import React, { useMemo, useState } from "react";
import national from "./data/national.json";
import { MinutesLines } from "./charts.jsx";
import { Section } from "./App.jsx";
import { whole } from "./format.js";
import { CURRENT_DOLLARS, money, utilityCost } from "./costs.js";
import { latestRow } from "./history.js";
import { MAX_COMPARE, parseKeys } from "./keys.js";
export { MAX_COMPARE };
import { Loading, TYPE_NOTE, costGap, ordinal, percentile, range, shortName, unranked, useHistory } from "./Utility.jsx";

const COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)"];
const key = (u) => `${u.id}-${u.state}`;

export default function Compare({ arg }) {
  const { data, error } = useHistory();
  const keys = parseKeys(arg);
  const [query, setQuery] = useState("");
  const [measure, setMeasure] = useState("with");
  const go = (next) => { window.location.hash = `compare/${next.join(",")}`; };
  const pool = useMemo(() => (data ? Object.values(data.utilities).map((u) => {
    const [id, state] = u.key.split("-");
    return { id: Number(id), state, name: u.name, customers: latestRow(u)?.customers ?? null };
  }) : national.utilities), [data]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return pool.filter((u) => u.name.toLowerCase().includes(q) && !keys.includes(key(u)))
      .sort((a, b) => (b.customers || 0) - (a.customers || 0)).slice(0, 8);
  }, [query, keys.join(","), pool]);
  if (!data) return <Loading error={error} />;
  const picked = keys.map((k) => data.utilities[k]).filter(Boolean);
  const go2 = (k) => { setQuery(""); go([...keys.filter((x) => data.utilities[x]), k]); };
  const missing = keys.filter((k) => !data.utilities[k]);

  // One row per year, one column per utility.
  const years = [...new Set(picked.flatMap((u) => u.rows.map((r) => r.year)))].sort();
  const rows = years.map((year) => Object.fromEntries([["year", year],
    ...picked.map((u, i) => [`u${i}`, u.rows.find((r) => r.year === year)?.[`saidi_${measure}`] ?? null])]));
  const series = picked.map((u, i) => ({ key: `u${i}`, short: shortName(u.name), color: COLORS[i] }));
  const latest = picked.map((u) => {
    const r = latestRow(u);
    return r && { ...r, cost: utilityCost(r) };
  });
  const sameYear = new Set(latest.filter(Boolean).map((r) => r.year)).size <= 1;

  const facts = [
    ["Latest year reported", (r) => r?.year ?? "–"],
    ["Customers", (r) => whole(r?.customers)],
    ["Minutes without power per customer, storms included", (r) => whole(r?.saidi_with)],
    ["Minutes, leaving out major storms", (r) => whole(r?.saidi_without)],
    ["Outages per customer, storms included", (r) => (r?.saifi_with == null ? "–" : r.saifi_with.toFixed(2))],
    ["Average outage, storms included", (r) => (r?.saidi_with != null && r?.saifi_with ? `${whole(r.saidi_with / r.saifi_with)} min` : "–")],
    [`Reliability percentile (${measure === "with" ? "with storms" : "without"}; higher is better)`,
      (r) => { const p = percentile(r?.[`pct_better_${measure}`]); return p ? ordinal(p) : <span className="small muted">{unranked(r)}</span>; }],
    ["Similar utilities' median minutes", (r) => whole(r?.[`peer_median_${measure}`])],
    ["Cost to households a year, per home (estimated)", (r) => money(r?.cost.perHome)],
    ["Cost to all households (estimated)", (r) => (r?.cost.homes == null && costGap(r)
      ? <span className="small muted">Not shown: {costGap(r)}</span> : money(r?.cost.homes))],
    ["Cost to businesses (rough estimate)", (r) => range(r?.cost.business)],
  ];

  return (
    <main className="wrap flex flex-col gap-12">
      <header className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="eyebrow"><a href="#national">National</a> · Compare</span>
          <h1>Compare power companies</h1>
          <p className="muted">Pick up to {MAX_COMPARE} utilities to see their outage records side by side. This page's
            link keeps your picks, so you can share it.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {picked.map((u, i) => (
            <span key={u.key} className="chip" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <i aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 2, background: COLORS[i], display: "inline-block" }} />
              <a href={`#utility/${u.key}`}>{u.name}</a> ({u.state})
              <button type="button" className="link" aria-label={`Remove ${u.name}`}
                onClick={() => go(keys.filter((k) => k !== u.key))}>×</button>
            </span>
          ))}
        </div>
        {missing.length > 0 && (
          <p className="small muted">Not found and left out: {missing.join(", ")}.{" "}
            <button type="button" className="link" onClick={() => go(keys.filter((k) => !missing.includes(k)))}>Remove</button></p>
        )}
        {picked.length < MAX_COMPARE && (
          <div className="flex flex-col gap-1" style={{ maxWidth: 520 }}>
            <label className="small muted" htmlFor="compare-search">Add a utility</label>
            <input id="compare-search" type="search" placeholder="Entergy, Georgia Power, City of…" value={query}
              onChange={(e) => setQuery(e.target.value)} />
            {matches.length > 0 && (
              <ul className="panel flex flex-col" style={{ margin: 0, padding: 6, listStyle: "none" }}>
                {matches.map((u) => (
                  <li key={key(u)}>
                    <button type="button" className="link" style={{ textAlign: "left", width: "100%", padding: "6px 8px" }}
                      onClick={() => go2(key(u))}>
                      {u.name} <span className="muted">· {u.state} · {whole(u.customers)} customers</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </header>

      {picked.length === 0 ? <p className="muted">Add a utility above to start.</p> : <>
        <Section eyebrow="Trend" title="Outage minutes per customer, by year">
          <div className="seg" role="group" aria-label="Major storms">
            <button type="button" aria-pressed={measure === "with"} onClick={() => setMeasure("with")}>With major storms</button>
            <button type="button" aria-pressed={measure === "without"} onClick={() => setMeasure("without")}>Without major storms</button>
          </div>
          <div className="panel flex flex-col gap-3">
            <div className="legend">
              {picked.map((u, i) => <span key={u.key}><i style={{ background: COLORS[i] }} />{u.name} ({u.state})</span>)}
            </div>
            <MinutesLines rows={rows} series={series} />
            <p className="small muted">Measured: each utility's own reports on federal Form EIA-861. A gap in a line is a
              year the utility did not report.</p>
          </div>
        </Section>

        <Section eyebrow="Side by side" title="Latest year">
          {!sameYear && <div className="note">These utilities' latest reports are from different years.</div>}
          <div className="panel scroll-x" style={{ padding: 0 }}>
            <table>
              <thead>
                <tr><th />{picked.map((u, i) => (
                  <th key={u.key} style={{ minWidth: 150 }}>
                    <i aria-hidden="true" style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: COLORS[i], marginRight: 6 }} />
                    {shortName(u.name)} ({u.state})
                  </th>))}</tr>
              </thead>
              <tbody>
                {facts.map(([label, value]) => (
                  <tr key={label}><td style={{ minWidth: 220 }}>{label}</td>
                    {latest.map((r, i) => <td key={picked[i].key} className="num">{value(r)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted">Similar utilities: {TYPE_NOTE.toLowerCase()} Costs are preliminary estimates in{" "}
            {CURRENT_DOLLARS}, using the <a href="#new-orleans">New Orleans method</a>; businesses are assumed to have the
            same outages as homes.</p>
        </Section>
      </>}
    </main>
  );
}
