import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import {
  buildExnessSignedHeaders,
  loadExnessSigningKey,
  normalizeExnessAccountId,
  normalizeHttpsOrigin,
  sanitizeIdempotencyKey,
} from "../src/lib/goldExnessAuth.ts";

test("normalizeExnessAccountId strips # and validates uint64", () => {
  assert.equal(normalizeExnessAccountId("#31000302298"), "31000302298");
  assert.equal(normalizeExnessAccountId("31000302298"), "31000302298");
  assert.throws(() => normalizeExnessAccountId("0"));
  assert.throws(() => normalizeExnessAccountId("abc"));
});

test("normalizeHttpsOrigin accepts clean https origin and rejects unsafe URLs", () => {
  assert.equal(normalizeHttpsOrigin("https://api.exness.com/"), "https://api.exness.com");
  assert.equal(normalizeHttpsOrigin("api.exness.com"), "https://api.exness.com");
  assert.throws(() => normalizeHttpsOrigin("http://api.exness.com"));
  assert.throws(() => normalizeHttpsOrigin("https://api.exness.com/v1"));
});

test("loadExnessSigningKey supports 128-hex-char 64-byte Ed25519 key and verifies EXN-SIGN", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const privJwk = privateKey.export({ format: "jwk" });
  const pubJwk = publicKey.export({ format: "jwk" });
  const seed = Buffer.from(privJwk.d!, "base64url");
  const pub = Buffer.from(pubJwk.x!, "base64url");
  const hex128 = Buffer.concat([seed, pub]).toString("hex");

  const loaded = loadExnessSigningKey(hex128);
  const headers = buildExnessSignedHeaders({
    apiKey: "exnsk-test-key",
    privateKey: loaded,
    method: "GET",
    pathWithQuery: "/v1/trading/access-point?account_id=31000302298",
    timestampMs: 1773656070123,
  });

  assert.equal(headers["EXN-API-KEY"], "exnsk-test-key");
  assert.equal(headers["EXN-IDEMPOTENCY-KEY"], "");
  assert.equal(headers["EXN-SIGN-VERSION"], "1");
  assert.equal(headers["EXN-TIMESTAMP"], "1773656070123");
  assert.ok(!headers["EXN-DATA"].includes("="));
  assert.ok(!headers["EXN-SIGN"].includes("="));

  const decodedPayload = Buffer.from(headers["EXN-DATA"], "base64url");
  const parsed = JSON.parse(decodedPayload.toString("utf8"));
  assert.equal(parsed.body_hash, "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
  assert.equal(parsed.path, "/v1/trading/access-point?account_id=31000302298");

  const sigBuf = Buffer.from(headers["EXN-SIGN"], "base64url");
  assert.equal(verify(null, decodedPayload, publicKey, sigBuf), true);
});

test("loadExnessSigningKey rejects mismatched public half in 128-hex-char key", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const privJwk = privateKey.export({ format: "jwk" });
  const seed = Buffer.from(privJwk.d!, "base64url");
  const wrongPub = Buffer.alloc(32, 0xaa);
  assert.throws(() => loadExnessSigningKey(Buffer.concat([seed, wrongPub]).toString("hex")));
});

test("buildExnessSignedHeaders enforces non-empty idempotency key and body hash for POST", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const rawBody = JSON.stringify({ instrument: "XAUUSD", side: "buy", volume: "0.01" });
  const headers = buildExnessSignedHeaders({
    apiKey: "exnsk-test-key",
    privateKey,
    method: "POST",
    pathWithQuery: "/v1/trading/accounts/31000302298/positions",
    rawBody,
    idempotencyKey: "open order #1!",
  });

  assert.equal(headers["EXN-IDEMPOTENCY-KEY"], sanitizeIdempotencyKey("open order #1!"));
  assert.ok(headers["EXN-IDEMPOTENCY-KEY"].length >= 5);
  assert.equal(headers["Content-Type"], "application/json");

  const decodedPayload = Buffer.from(headers["EXN-DATA"], "base64url");
  const sigBuf = Buffer.from(headers["EXN-SIGN"], "base64url");
  assert.equal(verify(null, decodedPayload, publicKey, sigBuf), true);
});
