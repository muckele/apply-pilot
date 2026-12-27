// Runs a test file as if it were mid-December 2026, inside Gemini 3.8 Flash's first price
// window in lib/ai/pricing.ts. The exact-cost assertions in the files that import this
// helper were written against that window's prices. Without a fixed clock they start
// failing on 2027-01-01, when the registry's doubled price takes over, although nothing
// in the app changed.
//
// Import this module first, before any module that reads the clock. Time still moves
// forward at its real rate from the pinned start, so timeouts and elapsed-time checks
// behave as usual. `new Date()` still returns a plain Date, so deepStrictEqual on dates
// keeps working.
//
// If the December window is ever removed from the registry, these files fail with an
// "AI pricing ... has expired" or "not yet effective" error: update their expected costs
// to the current window and move the pinned instant into it.
import { after } from "node:test";

export const GEMINI_DECEMBER_PRICE_INSTANT = "2026-12-15T12:00:00.000Z";

const RealDate = globalThis.Date;
const offsetMs = new RealDate(GEMINI_DECEMBER_PRICE_INSTANT).getTime() - RealDate.now();

function pinnedNow() {
  return RealDate.now() + offsetMs;
}

const PinnedDate = function PinnedDate(this: unknown, ...args: unknown[]) {
  if (!new.target) return new RealDate(pinnedNow()).toString();
  return args.length === 0
    ? new RealDate(pinnedNow())
    : new (RealDate as unknown as new (...values: unknown[]) => Date)(...args);
} as unknown as DateConstructor;

// Writable and configurable like the real Date's statics, so node:test's mock.timers can
// still take over Date inside a single test.
const staticProperty = (value: unknown) => ({ value, writable: true, configurable: true });
Object.defineProperties(PinnedDate, {
  prototype: { value: RealDate.prototype },
  now: staticProperty(pinnedNow),
  parse: staticProperty(RealDate.parse),
  UTC: staticProperty(RealDate.UTC)
});

globalThis.Date = PinnedDate;

after(() => {
  globalThis.Date = RealDate;
});
