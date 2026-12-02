"""Tests for the national reliability comparison, on a small made-up table."""

import unittest

try:
    import pandas as pd
    from national import reliability
except ImportError:  # pandas is only needed for the national job
    pd = None


def table():
    rows = []
    # Ten investor-owned IEEE utilities in 2025 with SAIDI 100..1000, 100k customers each.
    for i in range(1, 11):
        rows.append((i, f"Utility {i}", "LA", "Investor Owned", "2025-01-01", 100_000, "ieee_standard",
                     i * 100.0, i * 50.0, 1.0, 0.8))
    # Same utility reported twice: the IEEE row must win.
    rows.append((3, "Utility 3", "LA", "Investor Owned", "2025-01-01", 100_000, "other_standard", 9999.0, 9999.0, 9, 9))
    # A tiny system and a non-IEEE reporter are left out of rankings.
    rows.append((50, "Tiny", "LA", "Cooperative", "2025-01-01", 200, "ieee_standard", 5.0, 5.0, 0.1, 0.1))
    rows.append((51, "Own Method", "TX", "Municipal", "2025-01-01", 500_000, "other_standard", 1.0, 1.0, 0.1, 0.1))
    columns = ["utility_id_eia", "utility_name_eia", "state", "entity_type", "report_date", "customers", "standard",
               "saidi_w_major_event_days_minutes", "saidi_wo_major_event_days_minutes",
               "saifi_w_major_event_days_customers", "saifi_wo_major_event_days_customers"]
    return pd.DataFrame(rows, columns=columns)


@unittest.skipIf(pd is None, "pandas not installed")
class ReliabilityTests(unittest.TestCase):
    def setUp(self):
        self.df = reliability.tidy(table())

    def test_ieee_row_preferred(self):
        row = self.df[self.df["utility_id_eia"] == 3].iloc[0]
        self.assertEqual(row["saidi_with"], 300.0)

    def test_ranking_pool_excludes_tiny_and_non_ieee(self):
        pool = reliability.rank(self.df, 2025)
        self.assertEqual(len(pool), 10)

    def test_profile_percentiles(self):
        entry = reliability.profile(self.df, 8, "LA")[0]
        # Seven of ten utilities have fewer outage minutes than utility 8.
        self.assertEqual(entry["saidi_with_pct_of_utilities_better"], 70.0)
        self.assertEqual(entry["saidi_with_national_avg"], 550.0)
        self.assertEqual(entry["saidi_with_peer_count"], 10)

    def test_national_average_is_weighted_by_customers(self):
        df = reliability.tidy(pd.concat([table(), pd.DataFrame([
            (60, "Big", "TX", "Investor Owned", "2025-01-01", 9_000_000, "ieee_standard", 0.0, 0.0, 0, 0)],
            columns=table().columns)]))
        # Ten utilities of 100k averaging 550, plus one of 9 million at 0.
        self.assertEqual(reliability.weighted_mean(reliability.rank(df, 2025), "saidi_with"), 55.0)
        # The big one is outside the half-to-double peer range of utility 8.
        self.assertEqual(reliability.profile(df, 8, "LA")[0]["saidi_with_peer_count"], 10)

    def test_impossible_values_are_dropped(self):
        extra = pd.DataFrame([
            (12532, "ID typed as minutes", "TN", "Municipal", "2025-01-01", 5000, "ieee_standard", 12532.0, 90.0, 1, 1),
            (70, "Over a year", "TX", "Municipal", "2025-01-01", 5000, "ieee_standard", 900_000.0, 80.0, 1, 1)],
            columns=table().columns)
        df = reliability.tidy(pd.concat([table(), extra]))
        self.assertEqual(len(reliability.rank(df, 2025, "saidi_with")), 10)
        self.assertEqual(len(reliability.rank(df, 2025, "saidi_without")), 12)

    def test_build_fails_when_too_few_utilities(self):
        with self.assertRaises(ValueError):
            reliability.build(self.df)

    def test_build_shape(self):
        reliability.MIN_POOL, saved = 5, reliability.MIN_POOL
        self.addCleanup(setattr, reliability, "MIN_POOL", saved)
        result = reliability.build(self.df)
        self.assertEqual(result["latest_year"], 2025)
        self.assertEqual(len(result["utilities_latest_year"]), 12)
        self.assertEqual(result["national_by_year"][0]["saidi_with_median"], 550.0)


class SalesTests(unittest.TestCase):
    def test_customers_by_class_counts_each_premise_once(self):
        sales = pd.DataFrame([
            ("2025-01-01", 1, "LA", "residential", 100, 1000.0, "bundled"),
            ("2025-01-01", 1, "LA", "commercial", 20, 500.0, "bundled"),
            ("2025-01-01", 1, "LA", "commercial", 5, 0.0, "delivery"),
            ("2025-01-01", 1, "LA", "commercial", 5, 50.0, "energy"),   # same premises as the delivery row
            ("2025-01-01", 1, "TX", "commercial", 99, 9.0, "bundled"),  # another state
            ("2024-01-01", 1, "LA", "industrial", None, None, "bundled"),
        ], columns=["report_date", "utility_id_eia", "state", "customer_class", "customers", "sales_mwh", "service_type"])
        sales["customer_class"] = sales["customer_class"].astype("category")
        customers, mwh = reliability.sales_by_class(sales, 1, "LA")
        self.assertEqual(customers, {2025: {"residential": 100, "commercial": 25}})
        self.assertEqual(mwh, {2025: {"residential": 1000.0, "commercial": 500.0}})

    def test_customers_by_class_rejects_a_changed_table(self):
        with self.assertRaises(ValueError):
            reliability.customers_by_class(pd.DataFrame({"report_date": []}), 1, "LA")

    def test_no_rows_or_unknown_service_types_fail(self):
        columns = ["report_date", "utility_id_eia", "state", "customer_class", "customers", "sales_mwh", "service_type"]
        other = pd.DataFrame([("2025-01-01", 2, "LA", "commercial", 5, 1.0, "bundled")], columns=columns)
        with self.assertRaises(ValueError):
            reliability.sales_by_class(other, 1, "LA")
        renamed = pd.DataFrame([("2025-01-01", 1, "LA", "commercial", 5, 1.0, "full_service")], columns=columns)
        with self.assertRaises(ValueError):
            reliability.sales_by_class(renamed, 1, "LA")



class HistoryTests(unittest.TestCase):
    def sales(self):
        columns = ["report_date", "utility_id_eia", "state", "customer_class", "customers", "sales_mwh", "service_type"]
        return pd.DataFrame([
            ("2025-01-01", 1, "LA", "residential", 100, 1000.0, "bundled"),
            ("2025-01-01", 1, "LA", "commercial", 20, 500.0, "bundled"),
            ("2025-01-01", 1, "LA", "industrial", 2, 300.0, "bundled"),
            ("2025-01-01", 2, "TX", "commercial", 10, 80.0, "delivery"),
            ("2025-01-01", 3, "TX", "commercial", 10, 80.0, "energy"),   # the seller's row: not counted
            ("2025-01-01", 2, "TX", "residential", 50, 400.0, "delivery"),
            ("2025-01-01", 4, "TX", "residential", 0, 0.0, "delivery"),   # all zeros: not reported
            ("2025-01-01", 4, "TX", "commercial", 0, 0.0, "delivery"),
            ("2025-01-01", 4, "TX", "industrial", 0, 0.0, "delivery"),
        ], columns=columns)

    def test_sales_table(self):
        t = reliability.sales_table(self.sales()).set_index(["utility_id_eia", "state", "year"])
        self.assertEqual(t.loc[(1, "LA", 2025), "business"], 22)
        self.assertEqual(t.loc[(1, "LA", 2025), "business_mwh"], 800.0)
        self.assertTrue(pd.isna(t.loc[(2, "TX", 2025), "business"]))  # no industrial class: unknown, not zero
        self.assertNotIn((3, "TX", 2025), t.index)
        self.assertTrue(pd.isna(t.loc[(4, "TX", 2025), "residential"]))
        self.assertTrue(pd.isna(t.loc[(4, "TX", 2025), "business"]))

    def test_history_standing_only_for_ranked_rows(self):
        rows = []
        for i in range(1, 1201):
            rows.append({"report_date": "2025-01-01", "utility_id_eia": i, "utility_name_eia": f"U{i}", "state": "LA",
                         "entity_type": "Cooperative", "customers": 5000 if i > 1 else 500,
                         "standard": "ieee" if i != 2 else "other",
                         "saidi_w_major_event_days_minutes": i / 10, "saidi_wo_major_event_days_minutes": i / 10,
                         "saifi_w_major_event_days_customers": 1.0, "saifi_wo_major_event_days_customers": 1.0})
        df = reliability.tidy(pd.DataFrame(rows))
        h = reliability.history(df, self.sales())
        f = h["fields"].index
        row = lambda key: h["utilities"][key]["rows"][0]
        self.assertIsNone(row("1-LA")[f("pct_better_with")])        # under 1,000 customers: not ranked
        self.assertIsNone(row("2-LA")[f("pct_better_with")])        # not IEEE: not ranked
        r = row("600-LA")
        self.assertEqual(r[f("pct_better_with")], round(597 / 1198 * 100, 1))  # utilities 3..599 are better
        self.assertEqual(r[f("peers_with")], 1198)
        self.assertEqual(row("1-LA")[f("business")], 22)

    def test_history_rejects_a_shrunken_table(self):
        df = reliability.tidy(pd.DataFrame([{"report_date": "2025-01-01", "utility_id_eia": 1, "utility_name_eia": "U",
            "state": "LA", "entity_type": "Cooperative", "customers": 5000, "standard": "ieee",
            "saidi_w_major_event_days_minutes": 1.0, "saidi_wo_major_event_days_minutes": 1.0,
            "saifi_w_major_event_days_customers": 1.0, "saifi_wo_major_event_days_customers": 1.0}]))
        with self.assertRaises(ValueError):
            reliability.history(df)



class ImpossibleFilingTests(unittest.TestCase):
    def test_with_storms_below_without_is_blanked_and_flagged(self):
        df = reliability.tidy(pd.DataFrame([{"report_date": "2025-01-01", "utility_id_eia": 13216, "utility_name_eia": "NES",
            "state": "TN", "entity_type": "Municipal", "customers": 461000, "standard": "ieee",
            "saidi_w_major_event_days_minutes": 0.0, "saidi_wo_major_event_days_minutes": 83.0,
            "saifi_w_major_event_days_customers": 0.0, "saifi_wo_major_event_days_customers": 0.9}]))
        row = df.iloc[0]
        self.assertTrue(row["with_below_without"])
        self.assertTrue(pd.isna(row["saidi_with"]) and pd.isna(row["saifi_with"]))
        self.assertEqual(row["saidi_without"], 83.0)
        self.assertTrue(reliability.rank(df, 2025, "saidi_with").empty)


if __name__ == "__main__":
    unittest.main()
