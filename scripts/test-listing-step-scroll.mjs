import assert from "node:assert/strict";
import { shouldScrollToTopOnListingStepChange } from "../src/lib/listingStepScroll.ts";

assert.equal(
  shouldScrollToTopOnListingStepChange(null, 0),
  false,
  "first render must not trigger an unnecessary scroll",
);
assert.equal(
  shouldScrollToTopOnListingStepChange(0, 0),
  false,
  "updates within the same step must not change the scroll position",
);
assert.equal(
  shouldScrollToTopOnListingStepChange(0, 1),
  true,
  "moving to the next step must reset the page scroll",
);
assert.equal(
  shouldScrollToTopOnListingStepChange(4, 5),
  true,
  "moving to the final step must reset the page scroll",
);
assert.equal(
  shouldScrollToTopOnListingStepChange(5, 4),
  true,
  "moving back to a previous step must reset the page scroll",
);
assert.equal(
  shouldScrollToTopOnListingStepChange(1, 4),
  true,
  "jumping to an earlier available step must reset the page scroll",
);

console.log("Listing step scroll regression tests passed.");
