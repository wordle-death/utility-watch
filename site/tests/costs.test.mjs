import { test } from "node:test";
import assert from "node:assert/strict";
import { utilityCost, CPI, LONG_MAX_DAYS, WATER, MIN_STORM_SAIFI, longFactor, powerYear, stormMinutes, stormSplit, iceBusinessPerKw as perKw, advisoryCost, businessAverageKw, businessCustomers, businessPower, iceBusiness, iceBusinessPerKw, iceResidential, money, outageCost, powerPerCustomer, waterForYear } from "../src/costs.js";

const now = (x, year) => (x * CPI.current) / CPI[year];

test("ICE matches its published points and clamps outside them", () => {
  assert.ok(Math.abs(iceResidential(120) - now(10.49, 2023)) < 1e-9);
  assert.ok(Math.abs(iceResidential(1440) - now(54.52, 2023)) < 1e-9);
  assert.equal(iceResidential(1), iceResidential(5));
  // Past a day: the 24-hour cost times the Puerto Rico multiple; 14 days = 200/15 times; held at 30 days.
  assert.ok(Math.abs(iceResidential(14 * 1440) - iceResidential(1440) * (200 / 15)) < 1e-9);
  assert.equal(iceResidential(40 * 1440), iceResidential(30 * 1440));
});

test("power cost is outages times the cost of an average outage", () => {
  assert.ok(Math.abs(powerPerCustomer(240, 2) - 2 * iceResidential(120)) < 1e-9);
  assert.equal(powerPerCustomer(0, 0), 0);
  assert.equal(powerPerCustomer(null, 1), null);
  assert.equal(powerPerCustomer(30, 0), null); // contradictory filing
});

test("water cost counts households per advisory and reports gaps", () => {
  const r = waterForYear([
    { households: 100, hours: 10, upper_bound: false, flags: [] },
    { households: 50, hours: null, upper_bound: true, flags: ["concurrent_with_another_advisory_may_double_count"] },
    { households: null, hours: 5, flags: [] },
  ]);
  assert.equal(r.householdAdvisories, 150);
  assert.equal(r.missing, 1);
  assert.equal(r.inAdvisoriesWithUpperBound, 50);
  assert.equal(r.concurrentAdvisories, 1);
  assert.ok(Math.abs(r.high - 150 * WATER.high.perHousehold) < 1e-9);
  assert.equal(waterForYear([{ households: null, flags: [] }]), null);
});

test("money rounds before choosing a unit", () => {
  assert.deepEqual([5.13, 49999, 999600, 9960000, 26980000].map(money), ["$5", "$49,999", "$1.0M", "$10M", "$27M"]);
  assert.equal(money(null), "–");
  assert.equal(money(250000), "$250K");
  assert.deepEqual([999.4e6, 999.6e6, 1739e6].map(money), ["$999M", "$1.0B", "$1.7B"]);
});

test("incident costs", () => {
  assert.deepEqual(advisoryCost({ households: null }), null);
  assert.ok(Math.abs(advisoryCost({ households: 10 }).high - 10 * WATER.high.perHousehold) < 1e-9);
  const o = outageCost({ customer_hours: 200, duration_hours: 2 });
  assert.equal(o.customers, 100);
  assert.ok(Math.abs(o.cost - 100 * iceResidential(120)) < 1e-9);
  assert.equal(outageCost({ customer_hours: 0, duration_hours: 0 }), null);
});

test("business outage cost uses the ICE non-residential points", () => {
  assert.ok(Math.abs(iceBusiness(120) - now(2839, 2023)) < 1e-9);
  assert.ok(Math.abs(iceBusiness(5) - now(609, 2023)) < 1e-9);
  assert.ok(Math.abs(iceBusiness(1440) - now(12646, 2023)) < 1e-9);
  assert.ok(Math.abs(iceBusiness(14 * 1440) - iceBusiness(1440) * (13000 / 3700)) < 1e-9);
  assert.ok(Math.abs(perKw(3 * 1440) - perKw(1440) * longFactor("smallBusiness", 3 * 1440)) < 1e-9);
  assert.ok(Math.abs(powerPerCustomer(480, 2, iceBusiness) - 2 * iceBusiness(240)) < 1e-9);
  assert.ok(iceBusiness(240) > iceBusiness(120) && iceBusiness(240) < iceBusiness(480));
});

test("business customers are commercial plus industrial, unknown if either is missing", () => {
  assert.equal(businessCustomers({ commercial: 19293, industrial: 1216, residential: 188385, transportation: 1 }), 20509);
  assert.equal(businessCustomers({ commercial: 10 }), null);
  assert.equal(businessCustomers(null), null);
});

test("business power range covers both ICE readings and both long-outage shapes", () => {
  const y = { saidi_with: 240, saifi_with: 2, customers_by_class: { commercial: 90, industrial: 10 },
    mwh_by_class: { commercial: 8760, industrial: 8760 } }; // 20 kW each
  assert.ok(Math.abs(businessAverageKw(y.customers_by_class, y.mwh_by_class) - 20) < 1e-9);
  const r = businessPower(y);
  const perEvent = 2 * iceBusiness(120), perKw = 2 * iceBusinessPerKw(120) * 20;
  assert.ok(Math.abs(r.perCustomer.low - Math.min(perEvent, perKw)) < 1e-6);
  assert.ok(Math.abs(r.city.high - 100 * Math.max(perEvent, perKw)) < 1e-6);
  assert.equal(businessPower({ ...y, mwh_by_class: null }), null);
  assert.equal(businessPower({ ...y, customers_by_class: { commercial: 5 } }), null);
  assert.equal(businessPower({ ...y, mwh_by_class: { commercial: 0, industrial: 0 } }), null); // no sales: unknown
  const calm = businessPower({ ...y, saidi_without: 120, saifi_without: 1 }, false); // leaving out storms
  assert.ok(Math.abs(calm.perCustomer.low - Math.min(iceBusiness(120), iceBusinessPerKw(120) * 20)) < 1e-6);
  assert.ok(Math.abs(iceBusiness(120) / iceBusinessPerKw(120) - 2839 / 202) < 1e-9);
});

test("long-outage multiple", () => {
  assert.equal(longFactor("residential", 600), 1);
  assert.equal(longFactor("residential", 1440), 1);
  assert.ok(Math.abs(longFactor("smallBusiness", 14 * 1440) - 13000 / 3700) < 1e-12);
  assert.ok(Math.abs(longFactor("largeBusiness", 22 * 1440) - (12 + (8 / 16) * (520 / 15 - 12))) < 1e-12);
  assert.equal(longFactor("residential", 99 * 1440), 40);
  assert.equal(LONG_MAX_DAYS, 30);
});

test("storms are priced apart from everyday outages", () => {
  const y = { saidi_with: 4440, saifi_with: 3, saidi_without: 120, saifi_without: 1 }; // storms: 2 outages of 36 h
  assert.equal(stormMinutes(y), 2160);
  assert.ok(Math.abs(powerYear(y) - (iceResidential(120) + 2 * iceResidential(2160))) < 1e-9);
  // No storms: the same as the single average.
  const calm = { saidi_with: 120, saifi_with: 1, saidi_without: 120, saifi_without: 1 };
  assert.ok(Math.abs(powerYear(calm) - iceResidential(120)) < 1e-9);
  assert.equal(stormMinutes(calm), null);
  // Figures without storms missing, or larger than the totals: fall back to the single average.
  assert.ok(Math.abs(powerYear({ saidi_with: 240, saifi_with: 2 }) - 2 * iceResidential(120)) < 1e-9);
  assert.ok(Math.abs(powerYear({ ...y, saifi_without: 4 }) - 3 * iceResidential(1480)) < 1e-9);
});


test("a missing length is unknown, never $0", () => {
  for (const f of [iceResidential, iceBusiness, iceBusinessPerKw]) {
    assert.equal(f(NaN), null);
    assert.equal(f(undefined), null);
  }
});

test("cost is continuous at a day and grows between 1 and 14 days", () => {
  assert.ok(Math.abs(iceResidential(1440 - 1e-6) - iceResidential(1440)) < 1e-6);
  assert.ok(Math.abs(iceResidential(1440 + 1e-6) - iceResidential(1440)) < 1e-6);
  const seven = longFactor("residential", 7 * 1440);
  assert.ok(Math.abs(seven - (1 + (6 / 13) * (200 / 15 - 1))) < 1e-12);
});

test("too few storm outages are not priced apart", () => {
  const y = { saidi_with: 3000, saifi_with: 1.46, saidi_without: 173.2, saifi_without: 1.45 };
  assert.deepEqual(stormSplit(y), { split: false, reason: "too_few" });
  assert.ok(Math.abs(powerYear(y) - 1.46 * iceResidential(3000 / 1.46)) < 1e-9);
  assert.equal(stormMinutes(y), null);
  assert.equal(stormSplit({ ...y, saifi_with: 1.45 + MIN_STORM_SAIFI }).split, true);
  assert.equal(stormSplit({ ...y, saifi_with: 1.45, saidi_with: 500 }).reason, "too_few");
  assert.equal(stormSplit({ saidi_with: 100, saifi_with: 1 }).reason, "missing");
  assert.equal(stormSplit({ ...y, saifi_without: 0, saidi_without: 0 }).reason, "disagree");
});

test("utility cost from a national history row", () => {
  const row = { saidi_with: 240, saifi_with: 2, saidi_without: 240, saifi_without: 2, residential: 1000, business: 100,
    business_mwh: 100 * 20 * 8.76 }; // 20 kW each
  const c = utilityCost(row);
  assert.ok(Math.abs(c.perHome - 2 * iceResidential(120)) < 1e-9);
  assert.ok(Math.abs(c.homes - 1000 * c.perHome) < 1e-6);
  assert.ok(Math.abs(c.businessKw - 20) < 1e-9);
  assert.ok(c.business.low > 0 && c.business.high >= c.business.low);
  // Missing pieces are null, never zero.
  assert.equal(utilityCost({ ...row, residential: null }).homes, null);
  assert.equal(utilityCost({ ...row, business: null }).business, null);
  assert.equal(utilityCost({ ...row, saidi_with: null, saifi_with: null }).perHome, null);
});
