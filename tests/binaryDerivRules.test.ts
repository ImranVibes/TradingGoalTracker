import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  getMinStakeUsdForSymbol,
  isWithinDerivTradingWindow,
  type DerivTradingWindow,
} from "../src/lib/derivClient.ts";

// Live Deriv checks on the Options API: forex, metals and OTC indices reject less than $0.50,
// synthetic indices accept $0.35. OTC indices trade 07:00-20:00 GMT, Mon-Fri.
const otcWindow: DerivTradingWindow = {
  symbol: "OTC_SX5E",
  tradingDays: [1, 2, 3, 4, 5],
  openMinutes: 7 * 60,
  closeMinutes: 20 * 60,
  events: [],
  fetchedAt: 0,
};

describe("Deriv stake floors", () => {
  it("requires $0.50 for forex, metals and OTC indices", () => {
    assert.equal(getMinStakeUsdForSymbol("frxEURUSD"), 0.5);
    assert.equal(getMinStakeUsdForSymbol("frxXAUUSD"), 0.5);
    assert.equal(getMinStakeUsdForSymbol("OTC_SX5E"), 0.5);
  });

  it("allows the $0.35 floor on synthetic indices", () => {
    assert.equal(getMinStakeUsdForSymbol("R_100"), 0.35);
    assert.equal(getMinStakeUsdForSymbol("JD10"), 0.35);
  });
});

describe("Deriv trading window", () => {
  it("blocks a 15m order that would expire after the 20:00 close", () => {
    const at1950 = new Date("2026-12-10T19:50:00Z");
    const res = isWithinDerivTradingWindow(otcWindow, at1950, 15);
    assert.equal(res.ok, false);
  });

  it("allows trading inside the window", () => {
    const at1200 = new Date("2026-12-10T12:00:00Z");
    assert.equal(isWithinDerivTradingWindow(otcWindow, at1200, 15).ok, true);
  });

  it("blocks closed days and the first 10 minutes after open", () => {
    const saturday = new Date("2026-12-12T12:00:00Z");
    assert.equal(isWithinDerivTradingWindow(otcWindow, saturday, 15).ok, false);
    const atOpen = new Date("2026-12-10T07:05:00Z");
    assert.equal(isWithinDerivTradingWindow(otcWindow, atOpen, 15).ok, false);
  });
});
