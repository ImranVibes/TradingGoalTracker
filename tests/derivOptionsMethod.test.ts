import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { withDerivMethod } from "../src/lib/derivClient.ts";

// Deriv's Options WebSocket resolves the call from a method key in the body and replies
// {"code":"UnknownMethod","message":"no recognized method in request"} when it finds none.
// These cases pin the wire shape that was verified against the live API.
describe("Deriv Options WebSocket method header", () => {
  it("adds the proposal method and maps symbol to underlying_symbol", () => {
    const out = withDerivMethod({
      symbol: "R_100",
      duration: 5,
      duration_unit: "m",
      contract_type: "CALL",
      amount: 1,
      basis: "stake",
      currency: "USD",
    });
    assert.equal(out.proposal, 1);
    assert.equal(out.underlying_symbol, "R_100");
    assert.equal(out.symbol, undefined);
    assert.equal(out.contract_type, "CALL");
  });

  it("leaves a request that already carries a method untouched", () => {
    const payload = { ticks_history: "R_100", count: 5, end: "latest", granularity: 60, style: "candles" };
    assert.deepEqual(withDerivMethod(payload), payload);
    assert.equal(withDerivMethod(payload).proposal, undefined);
  });

  it("flattens the legacy {proposal: {...}} object into proposal: 1", () => {
    const out = withDerivMethod({
      proposal: { underlying_symbol: "JD25", amount: 1, contract_type: "CALL" },
      currency: "USD",
    });
    assert.equal(out.proposal, 1);
    assert.equal(out.underlying_symbol, "JD25");
    assert.equal(out.currency, "USD");
  });

  it("never injects a method into an authorize frame", () => {
    // authorize is not a method key; adding proposal would corrupt the auth handshake.
    const out = withDerivMethod({ authorize: "pat_x" });
    assert.equal(out.proposal, 1);
    assert.equal(out.authorize, "pat_x");
  });
});