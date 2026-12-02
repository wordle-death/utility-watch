import React, { useMemo, useState } from "react";
import { feature } from "topojson-client";
import { geoPath } from "d3-geo";
import states from "us-atlas/states-albers-10m.json";
import { whole } from "./format.js";

// One hue, light to dark: more outage minutes, darker. Bins differ by measure because storms change the scale.
const RAMP = ["#b7d3f6", "#6da7ec", "#3987e5", "#256abf", "#104281"];
const BINS = { with: [120, 180, 270, 400], without: [75, 100, 130, 175] };
const ABBR = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT",
  Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL",
  Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD",
  Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT",
  Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
  "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA",
  "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT",
  Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY",
};
const shapes = feature(states, states.objects.states).features;
const path = geoPath();

const coverage = (v) => `${Math.round((v.customers / Math.max(v.all_customers, v.customers)) * 100)}%`;
const NAMES = Object.fromEntries(Object.entries(ABBR).map(([name, abbr]) => [abbr, name]));

export function binOf(value, measure) {
  if (value == null) return null;
  const edges = BINS[measure];
  const i = edges.findIndex((e) => value < e);
  return i === -1 ? edges.length : i;
}

/** States shaded by customer-weighted outage minutes; click a state to filter the lookup below. */
export default function StateMap({ values, measure, selected, onPick }) {
  const [hover, setHover] = useState(null);
  const edges = BINS[measure];
  const labels = [`under ${edges[0]}`, ...edges.slice(1).map((e, i) => `${edges[i]}–${e}`), `${edges[edges.length - 1]}+`];
  const drawn = useMemo(() => shapes.map((f) => ({ f, abbr: ABBR[f.properties.name], d: path(f) })), []);
  const info = hover && values[hover];
  return (
    <div className="flex flex-col gap-2">
      <div style={{ position: "relative" }}>
        <svg viewBox="0 0 975 610" role="img" aria-label="Map of average outage minutes by state; the same figures are in the table below the map" style={{ width: "100%", height: "auto" }}>
          {drawn.map(({ f, abbr, d }) => {
            const v = values[abbr];
            const bin = binOf(v?.avg, measure);
            return (
              <path key={f.id} d={d} fill={bin == null ? "var(--wash)" : RAMP[bin]}
                stroke={selected === abbr ? "var(--ink)" : "var(--surface)"} strokeWidth={selected === abbr ? 2.5 : 1}
                style={{ cursor: v ? "pointer" : "default" }}
                onMouseEnter={() => setHover(abbr)} onMouseLeave={() => setHover(null)}
                onClick={() => v && onPick(selected === abbr ? "all" : abbr)}>
                <title>{f.properties.name}: {v ? `${whole(v.avg)} minutes, ${v.utilities} ranked ${v.utilities === 1 ? "utility" : "utilities"}` : "no ranked utilities"}</title>
              </path>
            );
          })}
        </svg>
        <div className="small" aria-live="polite" style={{ minHeight: "1.5em" }}>
          {hover ? <><b>{Object.keys(ABBR).find((k) => ABBR[k] === hover)}</b>{" "}
            {info ? `· ${whole(info.avg)} minutes per customer · ${info.utilities} ranked ${info.utilities === 1 ? "utility" : "utilities"}, covering ${coverage(info)} of the state's customers`
              : "· no ranked utilities"}</> : <span className="muted">Point at a state for its figure; click to list its utilities.</span>}
        </div>
      </div>
      <div className="legend" aria-label="Minutes per customer">
        {RAMP.map((c, i) => <span key={c}><i style={{ background: c }} />{labels[i]} min</span>)}
        <span><i style={{ background: "var(--wash)" }} />no ranked utility</span>
      </div>
      <details>
        <summary className="small">The map's numbers as a table</summary>
        <div className="scroll-x">
          <table>
            <thead><tr><th>State</th><th className="num">Minutes per customer</th><th className="num">Ranked utilities</th>
              <th className="num">Share of customers covered</th><th>List</th></tr></thead>
            <tbody>
              {Object.entries(values).sort((a, b) => NAMES[a[0]]?.localeCompare(NAMES[b[0]] ?? b[0]) ?? 0).map(([abbr, v]) => (
                <tr key={abbr}><td>{NAMES[abbr] ?? abbr}</td><td className="num">{whole(v.avg)}</td>
                  <td className="num">{v.utilities}</td><td className="num">{coverage(v)}</td>
                  <td><button type="button" className="link" onClick={() => onPick(abbr)}>Show utilities</button></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
