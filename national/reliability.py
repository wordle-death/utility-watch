"""Build the national power-reliability comparison from federal data.

Source: EIA Form 861 reliability data, as cleaned and published by the
Public Utility Data Liberation project (PUDL, Catalyst Cooperative).

    python -m national.reliability            # download, write data/national/reliability.json
    python -m national.reliability --inspect  # download and print the table's shape, write nothing

Measures (minutes and counts per customer per year):
- SAIDI: total minutes the average customer was without power.
- SAIFI: number of outages the average customer had.
Each is reported with and without "major event days" (large storms).

Utilities report under the IEEE standard or their own method. The two are
not strictly comparable, so each row records which one it used, and
rankings use IEEE rows only.
"""

import argparse
import json
import sys
from pathlib import Path

import pandas as pd

URL = "https://s3.us-west-2.amazonaws.com/pudl.catalyst.coop/nightly/core_eia861__yearly_reliability.parquet"
# Customers by class (residential, commercial, industrial, transportation), from the same federal form.
SALES_URL = "https://s3.us-west-2.amazonaws.com/pudl.catalyst.coop/nightly/core_eia861__yearly_sales.parquet"
SALES_COLUMNS = {"report_date", "utility_id_eia", "state", "customer_class", "customers", "sales_mwh", "service_type"}
OUT = Path(__file__).resolve().parent.parent / "data" / "national" / "reliability.json"
# Every utility's yearly record, for the utility pages and the compare view (loaded by the site on demand).
HISTORY_OUT = OUT.parent / "utilities.json"
HISTORY_FIELDS = ["year", "customers", "ieee", "saidi_with", "saidi_without", "saifi_with", "saifi_without",
                  "residential", "business", "business_mwh",
                  "pct_better_with", "pct_better_without", "peer_median_with", "peer_median_without",
                  "peers_with", "peers_without", "with_below_without"]
MIN_HISTORY = 1000  # fewer utilities than this means the source table changed
MIN_CUSTOMERS = 1000  # ignore very small systems when ranking
MIN_POOL = 500  # fewer comparable utilities than this in the latest year means the source table changed
MINUTES_IN_YEAR = 366 * 24 * 60

COLUMNS = {
    "saidi_w_major_event_days_minutes": "saidi_with",
    "saidi_wo_major_event_days_minutes": "saidi_without",
    "saifi_w_major_event_days_customers": "saifi_with",
    "saifi_wo_major_event_days_customers": "saifi_without",
}


def tidy(raw):
    """One row per utility, state and year, preferring the IEEE standard."""
    df = raw.copy()
    df["year"] = pd.to_datetime(df["report_date"]).dt.year
    df = df.rename(columns=COLUMNS)
    df["standard"] = df["standard"].astype("string").str.lower().fillna("unknown")
    df["ieee"] = df["standard"].str.contains("ieee")
    # Blank out values that cannot be outage minutes: more than a year, or the
    # utility's own ID number typed into the field (City of Milan, TN: 12532).
    for measure in ("saidi_with", "saidi_without"):
        bad = (df[measure] < 0) | (df[measure] > MINUTES_IN_YEAR) | ((df[measure] == df["utility_id_eia"]) & (df["utility_id_eia"] >= 1000))
        df.loc[bad, measure] = float("nan")
    # With storms can never be less than without them. Nashville Electric Service filed 0 with storms and 83 without
    # (2024, 2025). Blank the with-storms figures and flag the row rather than rank a 0 as the best in the nation.
    broken = (df["saidi_with"] < df["saidi_without"]) | (df["saifi_with"] < df["saifi_without"])
    df["with_below_without"] = broken.fillna(False)
    df.loc[df["with_below_without"], ["saidi_with", "saifi_with"]] = float("nan")
    df = df.dropna(subset=["saidi_with", "saidi_without"], how="all")
    df = df.sort_values("ieee", ascending=False).drop_duplicates(["utility_id_eia", "state", "year"])
    if "data_maturity" not in df:
        df["data_maturity"] = None
    keep = ["utility_id_eia", "utility_name_eia", "state", "entity_type", "year", "customers",
            "standard", "ieee", "data_maturity", "with_below_without", *COLUMNS.values()]
    return df[keep].sort_values(["year", "utility_id_eia", "state"]).reset_index(drop=True)


def rank(df, year, measure="saidi_with"):
    """Utilities comparable for ranking in one year: IEEE method, not tiny, measure present."""
    pool = df[(df["year"] == year) & df["ieee"] & (df["customers"] >= MIN_CUSTOMERS)].dropna(subset=[measure])
    return pool[pool[measure] >= 0]


def percentile_worse_than(pool, value, measure):
    """Share of utilities in the pool with fewer outage minutes (a better score)."""
    if pool.empty or pd.isna(value):
        return None
    return round(float((pool[measure] < value).mean()) * 100, 1)


def weighted_mean(pool, measure):
    pool = pool.dropna(subset=[measure, "customers"])
    total = pool["customers"].sum()
    return round(float((pool[measure] * pool["customers"]).sum() / total), 1) if total else None


def profile(df, utility_id, state=None):
    """A utility's yearly record against the nation and its peers.

    Peers: same ownership type, between half and double its customer count.
    """
    rows = df[df["utility_id_eia"] == utility_id]
    if state:
        rows = rows[rows["state"] == state]
    out = []
    for row in rows.sort_values("year").itertuples():
        entry = {"year": int(row.year), "customers": _num(row.customers), "standard": row.standard}
        for measure in ("saidi_with", "saidi_without"):
            value = getattr(row, measure)
            pool = rank(df, row.year, measure)
            peers = pool[(pool["entity_type"] == row.entity_type)
                         & pool["customers"].between(row.customers * 0.5, row.customers * 2)]
            entry[measure] = _num(value)
            entry[f"{measure}_national_avg"] = weighted_mean(pool, measure)
            entry[f"{measure}_national_median"] = _num(pool[measure].median())
            entry[f"{measure}_pct_of_utilities_better"] = percentile_worse_than(pool, value, measure)
            entry[f"{measure}_peer_median"] = _num(peers[measure].median())
            entry[f"{measure}_peer_count"] = int(len(peers))
            entry[f"{measure}_pct_of_peers_better"] = percentile_worse_than(peers, value, measure)
        entry["saifi_with"] = _num(row.saifi_with)
        entry["saifi_without"] = _num(row.saifi_without)
        out.append(entry)
    return out


def _num(value):
    return None if pd.isna(value) else round(float(value), 2)


def build(df):
    latest = int(df["year"].max())
    if len(rank(df, latest)) < MIN_POOL:
        raise ValueError(f"only {len(rank(df, latest))} comparable utilities in {latest}; the source table has changed")
    maturity = sorted(str(v) for v in df[df["year"] == latest]["data_maturity"].dropna().unique())
    utilities = []
    for row in df[df["year"] == latest].itertuples():
        utilities.append({
            "id": int(row.utility_id_eia), "name": row.utility_name_eia, "state": row.state,
            "entity_type": row.entity_type, "customers": _num(row.customers), "standard": row.standard,
            "saidi_with": _num(row.saidi_with), "saidi_without": _num(row.saidi_without),
            "saifi_with": _num(row.saifi_with), "saifi_without": _num(row.saifi_without),
            "with_below_without": bool(row.with_below_without),
        })
    national = []
    for year in sorted(df["year"].unique()):
        pool_with, pool_without = rank(df, year, "saidi_with"), rank(df, year, "saidi_without")
        national.append({
            "year": int(year), "utilities_ranked": int(len(pool_with)),
            "saidi_with_avg": weighted_mean(pool_with, "saidi_with"),
            "saidi_without_avg": weighted_mean(pool_without, "saidi_without"),
            "saidi_with_median": _num(pool_with["saidi_with"].median()),
            "saidi_without_median": _num(pool_without["saidi_without"].median()),
        })
    return {
        "source": "EIA Form 861 reliability data via PUDL (Catalyst Cooperative)",
        "source_url": URL,
        "latest_year": latest,
        # "final" or "provisional", as PUDL labels the latest year; provisional figures can still change.
        "latest_year_data_maturity": maturity,
        "unit": "One row per utility per state. A utility that serves several states is ranked once in each.",
        "ranking_rule": f"IEEE-standard reporters with at least {MIN_CUSTOMERS} customers",
        "national_by_year": national,
        "utilities_latest_year": utilities,
    }


def sales_by_class(sales, utility_id, state):
    """({year: {class: customers}}, {year: {class: MWh sold}}) for one utility in one state.

    Customers who buy energy from one company and delivery from another appear twice
    (service types "energy" and "delivery"). Customers are counted from "bundled" and "delivery" rows, so each
    premise is counted once. MWh come from the same rows: a "delivery" row reports the energy the utility delivered
    to its own customers, whoever sold it; "energy" rows belong to the sellers and would count it again.
    Raises if the utility has no rows, or none of a known service type: a changed table is a failed run.
    """
    missing = SALES_COLUMNS - set(sales.columns)
    if missing:
        raise ValueError(f"sales table is missing columns {sorted(missing)}")
    mine = sales[(sales["utility_id_eia"] == utility_id) & (sales["state"] == state)]
    if mine.empty:
        raise ValueError(f"sales table has no rows for utility {utility_id} in {state}")
    service = mine["service_type"].astype("string").str.lower()
    if not service.isin(["bundled", "delivery", "energy"]).any():
        raise ValueError(f"sales table service types changed: {sorted(service.dropna().unique())}")
    years = pd.to_datetime(mine["report_date"]).dt.year

    def total(mask, column, cast):
        out = {}
        rows = mine[mask]
        for (year, cls), group in rows.groupby([years[mask], "customer_class"], observed=True):
            value = pd.to_numeric(group[column], errors="coerce").sum(min_count=1)
            if not pd.isna(value):
                out.setdefault(int(year), {})[str(cls)] = cast(value)
        return out

    counted = service.isin(["bundled", "delivery"])
    return total(counted, "customers", int), total(counted, "sales_mwh", float)


def customers_by_class(sales, utility_id, state):
    """{year: {class: customers}} for one utility in one state (see sales_by_class)."""
    return sales_by_class(sales, utility_id, state)[0]


def sales_table(sales):
    """Customers and MWh by utility, state and year: residential, and business (commercial plus industrial).

    Same counting rule as sales_by_class: bundled and delivery rows, so each premise and each MWh counts once.
    Business is blank when either commercial or industrial is missing, so a gap is never read as zero.
    """
    missing = SALES_COLUMNS - set(sales.columns)
    if missing:
        raise ValueError(f"sales table is missing columns {sorted(missing)}")
    service = sales["service_type"].astype("string").str.lower()
    rows = sales[service.isin(["bundled", "delivery"])].copy()
    if rows.empty:
        raise ValueError(f"sales table service types changed: {sorted(service.dropna().unique())}")
    rows["year"] = pd.to_datetime(rows["report_date"]).dt.year
    rows["customer_class"] = rows["customer_class"].astype("string")
    rows = rows[rows["customer_class"].isin(["residential", "commercial", "industrial"])]
    for column in ("customers", "sales_mwh"):
        rows[column] = pd.to_numeric(rows[column], errors="coerce").astype("float64")
    grouped = rows.groupby(["utility_id_eia", "state", "year", "customer_class"])[["customers", "sales_mwh"]] \
        .sum(min_count=1).unstack("customer_class")
    out = pd.DataFrame(index=grouped.index)
    get = lambda col, cls: grouped[(col, cls)] if (col, cls) in grouped.columns else float("nan")
    out["residential"] = get("customers", "residential")
    out["business"] = get("customers", "commercial") + get("customers", "industrial")
    out["business_mwh"] = get("sales_mwh", "commercial") + get("sales_mwh", "industrial")
    # Some utilities file all zeros (Texas delivery companies, whose customers are reported by the retail sellers).
    # No customers in any class means not reported, not a utility without customers.
    out.loc[(out["residential"].fillna(0) == 0) & (out["business"].fillna(0) == 0),
            ["residential", "business", "business_mwh"]] = float("nan")
    return out.reset_index()


def history(df, sales=None):
    """Every utility's yearly record, with its standing among all ranked utilities and among its peers.

    Peers: ranked utilities of the same ownership type with half to double its customers (as in profile).
    Standing is the share of the pool with fewer outage minutes; it is given only for rows that are themselves
    ranked (IEEE method, at least MIN_CUSTOMERS customers), since the others are not measured the same way.
    """
    table = df.copy()
    if sales is not None:
        table = table.merge(sales_table(sales), how="left", on=["utility_id_eia", "state", "year"])
    else:
        table[["residential", "business", "business_mwh"]] = float("nan")
    pools = {(year, m): rank(df, year, m) for year in df["year"].unique() for m in ("saidi_with", "saidi_without")}
    standing = {}
    for row in table.itertuples():
        ranked = bool(row.ieee) and not pd.isna(row.customers) and row.customers >= MIN_CUSTOMERS
        for m, short in (("saidi_with", "with"), ("saidi_without", "without")):
            pool, value = pools[(row.year, m)], getattr(row, m)
            if not ranked or pd.isna(value):
                standing[(row.Index, short)] = (None, None, None)
                continue
            peers = pool[(pool["entity_type"] == row.entity_type)
                         & pool["customers"].between(row.customers * 0.5, row.customers * 2)]
            standing[(row.Index, short)] = (percentile_worse_than(pool, value, m), _num(peers[m].median()), int(len(peers)))
    utilities = {}
    for row in table.sort_values("year").itertuples():
        key = f"{int(row.utility_id_eia)}-{row.state}"
        entry = utilities.setdefault(key, {"name": row.utility_name_eia, "state": row.state,
                                           "type": row.entity_type, "rows": []})
        entry["name"], entry["type"] = row.utility_name_eia, row.entity_type  # latest year's name wins
        w, wo = standing[(row.Index, "with")], standing[(row.Index, "without")]
        entry["rows"].append([
            int(row.year), _num(row.customers), bool(row.ieee), _num(row.saidi_with), _num(row.saidi_without),
            _num(row.saifi_with), _num(row.saifi_without), _num(row.residential), _num(row.business),
            _num(row.business_mwh), w[0], wo[0], w[1], wo[1], w[2], wo[2], bool(row.with_below_without),
        ])
    if len(utilities) < MIN_HISTORY:
        raise ValueError(f"only {len(utilities)} utilities in the history; the source table has changed")
    return {"fields": HISTORY_FIELDS, "peer_rule": "same ownership type, half to double the customers",
            "min_customers": MIN_CUSTOMERS, "utilities": utilities}


def find(df, name_part):
    names = df["utility_name_eia"].astype("string")
    return df[names.str.contains(name_part, case=False, na=False)]


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--inspect", action="store_true")
    parser.add_argument("--find", default="Entergy New Orleans")
    parser.add_argument("--no-sales", action="store_true", help="skip the customers-by-class table")
    parser.add_argument("--history-to", type=Path, help="with --inspect, also write the full history here")
    args = parser.parse_args(argv)

    raw = pd.read_parquet(URL)
    if args.inspect:
        print("rows", len(raw))
        print(raw.dtypes.to_string())
        for column in ("standard", "entity_type", "data_maturity"):
            if column in raw:
                print(raw[column].value_counts(dropna=False).head(12).to_string())
        print("years", sorted(pd.to_datetime(raw["report_date"]).dt.year.unique()))
    df = tidy(raw)
    # A utility's name can change over the years; keep its latest name per ID and state.
    matches = (find(df, args.find).sort_values("year")
               .drop_duplicates(["utility_id_eia", "state"], keep="last")[["utility_id_eia", "utility_name_eia", "state"]])
    print(matches.to_string())
    for match in matches.itertuples():
        print(json.dumps(profile(df, match.utility_id_eia, match.state), indent=1))
    sales = None if args.no_sales else pd.read_parquet(SALES_URL)
    if sales is not None and args.inspect:
        print("sales rows", len(sales))
        print(sales.dtypes.to_string())
        for column in ("customer_class", "service_type", "business_model"):
            if column in sales:
                print(sales[column].value_counts(dropna=False).head(12).to_string())
        for match in matches.itertuples():
            sample = sales[(sales["utility_id_eia"] == match.utility_id_eia) & (sales["state"] == match.state)]
            print(sample.sort_values("report_date").tail(12).to_string())
            print(json.dumps(customers_by_class(sales, match.utility_id_eia, match.state)))
        oncor = sales[(sales["utility_id_eia"] == 44372) & (sales["state"] == "TX")]
        print("Oncor (delivery-only) rows:")
        print(oncor.sort_values("report_date").tail(8).to_string())
        print(sales_table(sales).query("utility_id_eia in [13478, 44372]").tail(6).to_string())
        h = history(df, sales)
        print("history utilities", len(h["utilities"]), "json bytes", len(json.dumps(h, separators=(",", ":"))))
        if args.history_to:
            args.history_to.parent.mkdir(parents=True, exist_ok=True)
            args.history_to.write_text(json.dumps(h, separators=(",", ":")) + "\n", encoding="utf-8")
        print(json.dumps(h["utilities"].get("13478-LA"))[:1500])
    if args.inspect:
        return 0
    result = build(df)
    result["profiles"] = {}
    for m in matches.itertuples():
        years = profile(df, m.utility_id_eia, m.state)
        by_class, mwh = sales_by_class(sales, m.utility_id_eia, m.state) if sales is not None else ({}, {})
        for entry in years:
            entry["customers_by_class"] = by_class.get(entry["year"])
            entry["mwh_by_class"] = mwh.get(entry["year"])
        # The latest year's sales may lag the reliability filing; any earlier gap means the table changed.
        gaps = [e["year"] for e in years[:-1] if sales is not None and e["year"] >= 2013 and not e["customers_by_class"]]
        if gaps:
            raise ValueError(f"sales table has no customer counts for {m.utility_name_eia} in {gaps}")
        result["profiles"][f"{m.utility_id_eia}-{m.state}"] = {"name": m.utility_name_eia, "years": years}
    result["sales_source_url"] = SALES_URL
    full = history(df, sales)
    HISTORY_OUT.write_text(json.dumps(full, separators=(",", ":")) + "\n", encoding="utf-8")
    print("wrote", HISTORY_OUT, "utilities", len(full["utilities"]), "bytes", HISTORY_OUT.stat().st_size)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(result, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print("wrote", OUT, "utilities", len(result["utilities_latest_year"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
