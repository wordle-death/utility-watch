import React, { useEffect, useMemo, useState } from "react";
import national from "./data/national.json";
import { MinutesLines } from "./charts.jsx";
import { Section, Tile } from "./App.jsx";
import { whole } from "./format.js";
import { CURRENT_DOLLARS, money, stormSplit, utilityCost } from "./costs.js";
import { latestRow, loadHistory } from "./history.js";

export const percentile = (better) => (better == null ? null : Math.min(99, Math.max(1, Math.round(100 - better))));
export function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
  return `${n}${tail}`;
}
export const range = (r) => (!r ? "–" : money(r.low) === money(r.high) ? money(r.low) : `${money(r.low)}–${money(r.high)}`);
export const TYPE_NOTE = "Same ownership type, half to double the customers.";
const usAverage = Object.fromEntries(national.by_year.map((y) => [y.year, y]));

/** Why a row has no standing: so a blank is never mistaken for a good or bad score. */
export function unranked(row) {
  if (!row) return "No report";
  if (row.with_below_without) return "Filing doesn't add up; not ranked";
  if (!row.ieee) return "Own method; not ranked";
  if (row.customers != null && row.customers < 1000) return "Too small to rank";
  return "Not reported";
}

/** Load the history once; returns { data, error }. */
export function useHistory() {
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    let live = true;
    loadHistory().then((data) => live && setState({ data, error: null }), (error) => live && setState({ data: null, error }));
    return () => { live = false; };
  }, []);
  return state;
}

export function Loading({ error }) {
  return (
    <main className="wrap flex flex-col gap-4">
      <p className="muted">{error ? `The utility history could not be loaded (${error.message}). Try reloading the page.`
        : "Loading the utility history…"}</p>
    </main>
  );
}

/** Why a household or business cost is blank, so a dash is never read as zero. */
export function costGap(row) {
  if (!row) return null;
  if (row.with_below_without) return "the filing's storm figures don't add up";
  if (row.saidi_with == null || row.saifi_with == null) return "outage figures not reported";
  if (!row.residential) return "residential customers not reported (common for Texas delivery utilities)";
  return null;
}

export default function Utility({ arg }) {
  const { data, error } = useHistory();
  const [measure, setMeasure] = useState("with");
  const u = data?.utilities[arg];
  const rows = useMemo(() => (u ? u.rows.map((r) => ({
    ...r, us: usAverage[r.year]?.[`saidi_${measure}_avg`] ?? null,
    mine: r[`saidi_${measure}`], peers: r[`peer_median_${measure}`], cost: utilityCost(r),
  })) : []), [u, measure]);
  if (!data) return <Loading error={error} />;
  if (!u) {
    return (
      <main className="wrap flex flex-col gap-4">
        <h1>Utility not found</h1>
        <p className="muted">No utility matches this link. <a href="#national">Look one up on the national page.</a></p>
      </main>
    );
  }
  const last = latestRow(u);
  const latest = rows.find((r) => r.year === last?.year);
  const p = percentile(latest?.[`pct_better_${measure}`]);
  const series = [
    { key: "mine", short: "This utility", color: "var(--series-1)" },
    { key: "us", short: "U.S. average", color: "var(--series-2)" },
    { key: "peers", short: "Similar", color: "var(--series-3)" },
  ];
  const split = last ? stormSplit(last) : null;
  return (
    <main className="wrap flex flex-col gap-12">
      <header className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="eyebrow"><a href="#national">National</a> · {u.state} · {u.type}</span>
          <h1>{u.name}</h1>
          <p className="muted">
            {whole(last?.customers)} customers in {u.state}, as reported to the federal government for {last?.year ?? "–"}.{" "}
            <a href={`#compare/${u.key}`}>Compare with other utilities</a>
            {u.key === "13478-LA" && <> · <a href="#new-orleans">New Orleans city page</a></>}
          </p>
        </div>
        <div className="seg" role="group" aria-label="Major storms">
          <button type="button" aria-pressed={measure === "with"} onClick={() => setMeasure("with")}>With major storms</button>
          <button type="button" aria-pressed={measure === "without"} onClick={() => setMeasure("without")}>Without major storms</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Tile service="power" label={`Minutes without power per customer, ${last?.year ?? ""}`} figure={whole(latest?.mine)}>
            measured, as the utility reported it; U.S. average {whole(latest?.us)}
            {latest?.peers != null ? `, median of ${latest[`peers_${measure}`]} similar utilities (including this one) ${whole(latest.peers)}` : ""}
            {latest?.with_below_without ? ". This year's filing reports fewer minutes with storms than without, which can't be right, so the with-storms figures are left out" : ""}
          </Tile>
          <Tile service="power" label="Reliability percentile" figure={p ? ordinal(p) : "–"}>
            {p ? `higher is better: as little outage time as, or less than, about ${p}% of ranked utilities` : unranked(latest)}
          </Tile>
          <Tile service="cost" label={`Cost of outages to households, ${last?.year ?? ""}, preliminary`} figure={money(latest?.cost.homes)}>
            {latest?.cost.homes == null && costGap(latest) ? `Not shown: ${costGap(latest)}. ` : ""}
            {latest?.cost.perHome != null ? `estimated: ${money(latest.cost.perHome)} per home a year` : ""}
            {latest?.cost.business ? <>. Separately, businesses: {range(latest.cost.business)}, a rough figure</> : ""}.
            In {CURRENT_DOLLARS}.
            {u.key === "13478-LA" ? " The New Orleans page counts Census households instead of Entergy's residential accounts, so its figure is a little lower." : ""}{" "}
            <a href="#method-cost">How</a>
          </Tile>
        </div>
      </header>

      <Section eyebrow="Trend" title="Outage minutes per customer, by year">
        <div className="panel flex flex-col gap-3">
          <div className="legend">
            {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.key === "mine" ? u.name : s.key === "us" ? "U.S. average" : "Similar utilities (median)"}</span>)}
          </div>
          <MinutesLines rows={rows} series={series} />
          <p className="small muted">Measured: the utility's own reports on federal Form EIA-861,{" "}
            {measure === "with" ? "every outage counted, storms included" : "leaving out days the utility counted as major storms"}.
            Similar utilities: {TYPE_NOTE.toLowerCase()} The median includes this utility. The U.S. average is weighted by
            customers.</p>
        </div>
      </Section>

      <Section eyebrow="Record" title="Year by year">
        <div className="panel scroll-x" style={{ padding: 0 }}>
          <table>
            <thead>
              <tr><th>Year</th><th className="num">Minutes, storms included</th><th className="num">Leaving out storms</th>
                <th className="num">Outages per customer</th><th>Percentile ({measure === "with" ? "with storms" : "without"})</th>
                <th className="num">Cost to households</th><th className="num">Cost to businesses</th></tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => {
                const rp = percentile(r[`pct_better_${measure}`]);
                return (
                  <tr key={r.year}>
                    <td>{r.year}</td>
                    <td className="num">{whole(r.saidi_with)}</td>
                    <td className="num">{whole(r.saidi_without)}</td>
                    <td className="num">{r.saifi_with == null ? "–" : r.saifi_with.toFixed(2)}</td>
                    <td>{rp ? ordinal(rp) : <span className="small muted">{unranked(r)}</span>}</td>
                    <td className="num">{money(r.cost.homes)}</td>
                    <td className="num">{range(r.cost.business)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section eyebrow="Method" title="How to read this">
        <ul className="muted flex flex-col gap-2" style={{ margin: 0, paddingLeft: 18, maxWidth: "68ch" }}>
          <li><b>Minutes and outages</b> are the utility's own reports to the federal government (SAIDI and SAIFI on
            Form EIA-861). Nobody audits them. Each utility decides which days count as major storms, within the
            standard's rules.</li>
          <li><b>Percentile</b> compares utilities that measure outages the standard way (IEEE 1366) and have at least
            1,000 customers. Others are shown but not ranked.</li>
          <li><b>Similar utilities:</b> {TYPE_NOTE} The median includes the utility itself.</li>
          <li id="method-cost"><b>Costs</b> are estimates, using the method on the{" "}
            <a href="#new-orleans">New Orleans page</a>: the federal ICE calculator's cost of an outage by its length, major
            storms priced apart from everyday outages, and outages past a day priced with a long-outage study from Puerto
            Rico. Households are the utility's residential customers; businesses are its commercial and industrial
            customers, assumed to have the same outages; a business cost is left blank when the utility did not report
            both commercial and industrial customers. Business figures are rough.
            {split && !split.split && split.reason === "too_few" ? " In the latest year, storms caused too few outages to price apart." : ""}</li>
        </ul>
      </Section>
    </main>
  );
}

/** A name short enough for a chart label: "Entergy New Orleans", "Georgia Power". */
export function shortName(name) {
  const trimmed = name.replace(/,?\s+(LLC|Inc\.?|Co\.?|Corp\.?|Company|Corporation)$/i, "").replace(/\s+/g, " ");
  return trimmed.length > 18 ? `${trimmed.slice(0, 17)}…` : trimmed;
}
