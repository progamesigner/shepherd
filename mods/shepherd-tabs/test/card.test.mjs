import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the tab bar's hover card is the pane header's", () => {
  const read = (mod) => readFileSync(new URL(`../../${mod}/card.js`, import.meta.url), "utf8");
  assert.equal(read("shepherd-tabs"), read("shepherd-pane"));
});
