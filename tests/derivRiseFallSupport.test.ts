import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getCachedDerivRiseFallSupport, isStructurallyNonBinarySymbol } from "../src/lib/derivClient.ts";

describe("Deriv Rise/Fall availability gating", () => {
  it("treats Boom/Crash and crypto as structurally non-binary", () => {
    for (const s of ["BOOM500", "CRASH300", "cryBTCUSD", "cryETHUSD"]) {
      assert.equal(isStructurallyNonBinarySymbol(s), true, s);
      const r = getCachedDerivRiseFallSupport(s);
      assert.equal(r?.supported, false, s);
      assert.equal(r?.error, undefined, `${s} must be a definitive answer, not a lookup error`);
    }
  });

  it("does not treat synthetic indices as structurally non-binary (RB must be checked live)", () => {
    for (const s of ["R_100", "R_75", "1HZ25V", "RDBULL", "JD100", "stpRNG4", "frxEURUSD"]) {
      assert.equal(isStructurallyNonBinarySymbol(s), false, s);
    }
  });

  it("returns null (unknown) for uncached symbols so the scanner keeps scanning them", () => {
    assert.equal(getCachedDerivRiseFallSupport("SOME_UNCACHED_SYMBOL"), null);
  });
});