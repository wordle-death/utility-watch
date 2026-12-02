import { test } from "node:test";
import assert from "node:assert/strict";
import { parseKeys } from "../src/keys.js";

test("compare keys: upper-cased, deduplicated, at most four, junk dropped", () => {
  assert.deepEqual(parseKeys("13478-la, 7140-GA,13478-LA,x,6452-FL,1-TX,2-TX"), ["13478-LA", "7140-GA", "6452-FL", "1-TX"]);
  assert.deepEqual(parseKeys(""), []);
});
