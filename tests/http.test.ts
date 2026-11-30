import { test } from "node:test";
import assert from "node:assert/strict";
import {
  errorResponse,
  localOnly,
  jsonBody,
  privateJson,
} from "../src/lib/http";
import { authorizeExecution } from "../src/lib/authorize-execution";
import { PublicHttpError } from "../src/lib/public-http-error";
import { z } from "zod";

test("loopback guard handles Next URL normalization without allowing remote origins", () => {
  const valid = new Request("http://localhost:3000/api/preview", {
    headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
  });
  assert.doesNotThrow(() => localOnly(valid));
  const malicious = new Request("http://localhost:3000/api/preview", {
    headers: { host: "localhost:3000", origin: "https://attacker.example" },
  });
  assert.throws(() => localOnly(malicious), /Cross-origin/);
  const otherPort = new Request("http://localhost:3000/api/preview", {
    headers: { host: "localhost:3000", origin: "http://localhost:4000" },
  });
  assert.throws(() => localOnly(otherPort), /Cross-origin/);
  assert.throws(
    () => localOnly(new Request("https://attacker.example/api/jobs")),
    /loopback/,
  );
});
test("bounded JSON reader rejects malformed bodies and excessive payloads", async () => {
  await assert.rejects(
    jsonBody(
      new Request("http://127.0.0.1:3000/api/preview", {
        method: "POST",
        body: "broken",
      }),
    ),
    /valid JSON/,
  );
  await assert.rejects(
    jsonBody(
      new Request("http://127.0.0.1:3000/api/preview", {
        method: "POST",
        body: '"' + "a".repeat(2_200_000) + '"',
      }),
    ),
    /too large/,
  );
});

test("production rejects unsigned execution and disables loopback development APIs", async (t) => {
  const old = process.env.NODE_ENV;
  Reflect.set(process.env, "NODE_ENV", "production");
  t.after(() => {
    if (old === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", old);
  });
  const request = new Request("http://127.0.0.1:3000/api/qie");
  assert.throws(
    () => localOnly(request),
    (error) => error instanceof PublicHttpError && error.status === 404,
  );
  await assert.rejects(
    authorizeExecution(request),
    (error) => error instanceof PublicHttpError && error.status === 401,
  );
});

test("unexpected and validation errors omit private data and are never cached", async () => {
  const marker = "fictional-private-marker";
  const problem = Object.assign(new Error(marker), { shortMessage: marker });
  const unexpected = errorResponse(problem);
  assert.equal(unexpected.status, 500);
  assert.equal(unexpected.headers.get("Cache-Control"), "no-store");
  assert.doesNotMatch(await unexpected.text(), /fictional-private-marker/);

  const invalid = z.strictObject({}).safeParse({ [marker]: true });
  assert.equal(invalid.success, false);
  const badInput = errorResponse(invalid.error);
  assert.equal(badInput.status, 400);
  assert.doesNotMatch(await badInput.text(), /fictional-private-marker/);

  const expected = errorResponse(new PublicHttpError("Sign in again.", 401));
  assert.equal(expected.status, 401);
  assert.deepEqual(await expected.json(), { error: "Sign in again." });
  assert.equal(
    privateJson({ ok: true }).headers.get("Cache-Control"),
    "no-store",
  );
});
