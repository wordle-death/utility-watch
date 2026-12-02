// Preliminary cost estimates. Every input is listed here with its source, so the method can be read in one place.
// All results are in current dollars, adjusted with the consumer price index (CPI-U, U.S. city average).

export const CPI = {
  2012: 229.594, // annual average
  2014: 236.736, // annual average
  2023: 304.702, // annual average
  current: 337.511, // October 2026, latest release (BLS, Nov 10, 2026)
};
export const CURRENT_DOLLARS = "October 2026 dollars";
export const CPI_SOURCE = "https://www.bls.gov/news.release/cpi.nr0.htm";
const inflate = (amount, year) => (amount * CPI.current) / CPI[year];

// Boil-water advisories: cost per household for one advisory. No official standard exists for an advisory
// (FEMA's standard value covers a complete loss of water), so the range spans two published studies,
// neither of which measured a boil-water advisory exactly.
export const WATER = {
  low: {
    perHousehold: inflate(3.6, 2014),
    source: "extra bottled water bought per household during Toledo, Ohio's three-day do-not-drink advisory in 2014",
    cite: "Don't Drink the Water! The Impact of Harmful Algal Blooms on Household Averting Expenditure (Environmental and Resource Economics, 2023)",
    url: "https://link.springer.com/article/10.1007/s10640-023-00786-2",
  },
  high: {
    perHousehold: inflate(93.96, 2012),
    source: "money and time each household spent per incident in routine local water disruptions, from interviews in 2012",
    cite: "Heflin et al., Understanding the economic impacts of disruptions in water service (Evaluation and Program Planning, 2014)",
    url: "https://www.sciencedirect.com/science/article/abs/pii/S0149718914000500",
  },
};

// Power outages: the Department of Energy's Interruption Cost Estimate (ICE) Calculator 2.0, residential
// customers, cost per outage by length (2023 dollars). Valid for outages up to 24 hours.
const ICE_RESIDENTIAL = [
  [5, 1.8], // momentary, taken as 5 minutes
  [120, 10.49],
  [480, 25.55],
  [1440, 54.52],
];
// Non-residential (commercial and industrial) customers, one combined class in ICE 2.0, cost per outage by length
// (2023 dollars). ES Table 3, p. xiii of the report below. Same valid range: up to 24 hours.
const ICE_BUSINESS = [
  [5, 609],
  [120, 2839],
  [480, 6172],
  [1440, 12646],
];
// The same table per kW of a customer's average demand (2023 dollars). Per event ÷ per kW implies ICE's average
// business uses about 14 kW, so this lets the cost follow the local businesses' size instead.
const ICE_BUSINESS_PER_KW = [
  [5, 43],
  [120, 202],
  [480, 440],
  [1440, 902],
];
export const ICE_MAX_MINUTES = 1440;

// Past a day, ICE stops. Longer outages follow the shape Berkeley Lab measured in Puerto Rico for outages of 1 to 30
// days: each class's median cost at 14 and 30 days as a multiple of its cost at 1 day, applied to ICE's 24-hour
// figure. Residential: $15, $200, $600. Small and medium businesses: $3,700, $13,000, $33,000. Large businesses and
// public agencies: $15,000, $180,000, $520,000. Straight line between those points; held at 30 days beyond.
export const LONG_SOURCE = {
  cite: "Baik et al., Beyond linear outage costs: Estimating duration-dependent economic impacts in Puerto Rico (The Electricity Journal, 2026)",
  url: "https://escholarship.org/uc/item/38m844zw",
};
const LONG = {
  residential: [[1, 1], [14, 200 / 15], [30, 600 / 15]],
  smallBusiness: [[1, 1], [14, 13000 / 3700], [30, 33000 / 3700]],
  largeBusiness: [[1, 1], [14, 180000 / 15000], [30, 520000 / 15000]],
};
export const LONG_MAX_DAYS = 30;

/** Multiple of the 24-hour cost for an outage of the given length; 1 up to a day. */
export function longFactor(shape, minutes) {
  const points = LONG[shape];
  const days = Math.min(minutes / 1440, LONG_MAX_DAYS);
  if (days <= 1) return 1;
  for (let i = 1; i < points.length; i++) {
    const [a, fa] = points[i - 1], [b, fb] = points[i];
    if (days <= b) return fa + ((days - a) / (b - a)) * (fb - fa);
  }
  return points[points.length - 1][1];
}
export const ICE_SOURCE = {
  cite: "Berkeley Lab, ICE Calculator 2.0 Phase I final report (2025)",
  url: "https://eta-publications.lbl.gov/sites/default/files/2025-06/ice_2.0_phase_i_final_report_29may2025.pdf",
};

/** Cost of one outage from a table of published points, in current dollars; straight line on a log-time scale. */
function interpolate(points, minutes) {
  const m = Math.min(Math.max(minutes, points[0][0]), points[points.length - 1][0]);
  for (let i = 1; i < points.length; i++) {
    const [a, ca] = points[i - 1], [b, cb] = points[i];
    if (m <= b) return inflate(ca + (Math.log(m / a) / Math.log(b / a)) * (cb - ca), 2023);
  }
  return null;
}
/** ICE up to a day; past a day, ICE's 24-hour cost times the Puerto Rico multiple for that length. */
const priced = (points, shape) => (minutes) => {
  const base = Number.isFinite(minutes) ? interpolate(points, minutes) : null;
  return base == null ? null : base * longFactor(shape, minutes);
};
export const iceResidential = priced(ICE_RESIDENTIAL, "residential");
// Businesses past a day use the small and medium business shape: New Orleans businesses average about 18 kW, close to
// ICE's own average of about 14 kW. The large-business shape (19 large firms and 45 public agencies in the survey)
// would roughly double the cost of a multi-day outage; it is not used.
export const iceBusiness = priced(ICE_BUSINESS, "smallBusiness");
export const iceBusinessPerKw = priced(ICE_BUSINESS_PER_KW, "smallBusiness");

/**
 * Yearly cost per customer: outages per customer (SAIFI) × cost of an average-length outage (CAIDI = SAIDI ÷ SAIFI).
 * The utility reports SAIFI and SAIDI for all its customers together, so homes and businesses are assumed to have
 * the same outages. Pass iceBusiness for a business customer.
 */
export function powerPerCustomer(saidi, saifi, cost = iceResidential) {
  if (saidi == null || saifi == null) return null;
  if (saifi === 0 && saidi === 0) return 0; // no outages reported
  if (saifi === 0 || saidi === 0) return null; // the two figures disagree: treat as unknown, not as zero
  return saifi * cost(saidi / saifi);
}

/**
 * Yearly cost per customer with major storms priced apart from everyday outages. The filing gives both figures with
 * and without major storms; the difference is the storms' own outages and minutes. Pricing the two groups at their
 * own average length keeps one hurricane from turning every short outage that year into a multi-day one.
 * Falls back to the single average when the figures without storms are missing or do not fit inside the totals.
 */
// The storm share of outages per customer is rounded to 0.01 in the filing, so a very small share gives a meaningless
// average length (0.01 outages carrying 47 hours would be a 196-day "average outage"). Below this, no split.
export const MIN_STORM_SAIFI = 0.05;

/**
 * How a year's outages divide between major storms and everyday outages.
 * { split: true, everyday, storm } with each part's { saidi, saifi }, or { split: false, reason } when the year is
 * priced as one average instead: "no_storms", "missing" figures, figures that "disagree", or "too_few" storm outages.
 */
export function stormSplit(y) {
  if ([y.saidi_with, y.saifi_with, y.saidi_without, y.saifi_without].some((v) => v == null)) {
    return { split: false, reason: "missing" };
  }
  const saidi = y.saidi_with - y.saidi_without, saifi = y.saifi_with - y.saifi_without;
  if (saidi < 0 || saifi < 0 || y.saifi_without <= 0 || y.saidi_without <= 0) return { split: false, reason: "disagree" };
  if (saidi === 0 && saifi === 0) return { split: false, reason: "no_storms" };
  if (saifi < MIN_STORM_SAIFI - 1e-9 || saidi <= 0) return { split: false, reason: "too_few" };
  return { split: true, everyday: { saidi: y.saidi_without, saifi: y.saifi_without }, storm: { saidi, saifi } };
}

export function powerYear(y, cost = iceResidential) {
  const all = powerPerCustomer(y.saidi_with, y.saifi_with, cost);
  const s = stormSplit(y);
  if (all == null || !s.split) return all;
  const everyday = powerPerCustomer(s.everyday.saidi, s.everyday.saifi, cost);
  const storm = powerPerCustomer(s.storm.saidi, s.storm.saifi, cost);
  return everyday == null || storm == null ? all : everyday + storm;
}

/** Average length of the year's major-storm outages in minutes, when they are priced apart; otherwise null. */
export function stormMinutes(y) {
  const s = stormSplit(y);
  return s.split ? s.storm.saidi / s.storm.saifi : null;
}

export const SALES_SOURCE = "https://www.eia.gov/electricity/data/eia861/";

/**
 * Business customers in a year, from the utility's federal sales filing: commercial plus industrial.
 * Transportation (in New Orleans, one account: the streetcar system) and "other" are left out.
 * Null when either class is missing, so a gap is never read as zero businesses.
 */
export function businessCustomers(byClass) {
  if (!byClass || byClass.commercial == null || byClass.industrial == null) return null;
  return byClass.commercial + byClass.industrial;
}

/** Average demand of a business customer in kW: commercial and industrial MWh sold ÷ customers ÷ hours in a year. */
export function businessAverageKw(customersByClass, mwhByClass) {
  const n = businessCustomers(customersByClass);
  if (!n || !mwhByClass || mwhByClass.commercial == null || mwhByClass.industrial == null) return null;
  return ((mwhByClass.commercial + mwhByClass.industrial) * 1000) / n / 8760;
}

/**
 * Yearly power cost to businesses, as a range between two ways of applying ICE: its cost per event (ICE's own
 * average business) and its cost per kW times the local businesses' average demand. Null if anything is missing.
 */
export function businessPower(y, withStorms = true) {
  // Either the city's class breakdown, or the national history's business totals (commercial plus industrial).
  const customers = y.customers_by_class ? businessCustomers(y.customers_by_class) : y.business ?? null;
  const kw = y.customers_by_class ? businessAverageKw(y.customers_by_class, y.mwh_by_class)
    : customers && y.business_mwh != null ? (y.business_mwh * 1000) / customers / 8760 : null;
  const figures = withStorms ? y : { saidi_with: y.saidi_without, saifi_with: y.saifi_without };
  if (customers == null || !kw) return null; // no customers or no sales: unknown, not zero
  const perEvent = powerYear(figures, iceBusiness), perKw = powerYear(figures, iceBusinessPerKw);
  if (perEvent == null || perKw == null) return null;
  const options = [perEvent, perKw * kw];
  const low = Math.min(...options), high = Math.max(...options);
  return { customers, kw, perCustomer: { low, high }, city: { low: low * customers, high: high * customers } };
}

/** Water cost for a year's advisories: households in each advisory × the per-household range. */
export function waterForYear(advisories) {
  // The cost is per advisory, so an advisory needs a household count but not its length.
  const counted = advisories.filter((a) => a.households != null);
  if (advisories.length && !counted.length) return null; // nothing countable: unknown, not zero
  const householdAdvisories = counted.reduce((sum, a) => sum + a.households, 0);
  return {
    low: householdAdvisories * WATER.low.perHousehold,
    high: householdAdvisories * WATER.high.perHousehold,
    householdAdvisories,
    advisories: advisories.length,
    missing: advisories.length - counted.length,
    // Households in advisories that include at least one very small area counted generously (most of each such
    // advisory is usually counted exactly), and the number of advisories that overlap another in time.
    inAdvisoriesWithUpperBound: counted.filter((a) => a.upper_bound).reduce((sum, a) => sum + a.households, 0),
    concurrentAdvisories: counted.filter((a) => a.flags.includes("concurrent_with_another_advisory_may_double_count")).length,
  };
}

/** Cost range of one boil-water advisory: its households × the per-household range. */
export function advisoryCost(a) {
  if (a.households == null) return null;
  return { low: a.households * WATER.low.perHousehold, high: a.households * WATER.high.perHousehold };
}

/**
 * Cost of one logged power outage, valued as if every affected customer were a home: average customers out
 * (customer-hours ÷ length) × the ICE residential cost of an outage that long. Businesses cost more, so this is low.
 */
export function outageCost(e) {
  if (!e.customer_hours || !e.duration_hours || e.duration_hours <= 0) return null;
  const customers = e.customer_hours / e.duration_hours;
  return { customers, cost: customers * iceResidential(e.duration_hours * 60) };
}

/** "$6", "$1,200", "$950K", "$1.0M", "$27M", "$1.7B": rounded first, then given a unit. */
export function money(n) {
  if (n == null || Number.isNaN(n)) return "–";
  const r = (x, d) => Number(x.toFixed(d));
  if (n < 1e5) return `$${Math.round(n).toLocaleString("en-US")}`;
  if (r(n / 1e3, 0) < 1000) return `$${r(n / 1e3, 0)}K`;
  const m = n / 1e6;
  if (r(m, 0) >= 1000) return `$${r(n / 1e9, 1).toFixed(1)}B`;
  return m < 9.95 ? `$${r(m, 1).toFixed(1)}M` : `$${Math.round(m)}M`;
}

/**
 * One utility's yearly power cost from a national history row: per home, all homes (residential customers), and
 * businesses as a range. Any piece that cannot be computed is null, never zero.
 */
export function utilityCost(y) {
  const perHome = powerYear(y);
  const homes = perHome != null && y.residential ? perHome * y.residential : null;
  const business = businessPower(y);
  return { perHome, homes, business: business?.city ?? null, perBusiness: business?.perCustomer ?? null,
    businessKw: business?.kw ?? null };
}
