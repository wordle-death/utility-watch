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
        <svg viewBox="0 0 975 610" role="img" aria-label="Map of average outage minutes by state" style={{ width: "100%", height: "auto" }}>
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
            {info ? `· ${whole(info.avg)} minutes per customer · ${info.utilities} ranked ${info.utilities === 1 ? "utility" : "utilities"}, ${whole(info.customers)} customers`
              : "· no ranked utilities"}</> : <span className="muted">Point at a state for its figure; click to list its utilities.</span>}
        </div>
      </div>
      <div className="legend" aria-label="Minutes per customer">
        {RAMP.map((c, i) => <span key={c}><i style={{ background: c }} />{labels[i]} min</span>)}
        <span><i style={{ background: "var(--wash)" }} />no ranked utility</span>
      </div>
    </div>
  );
}
