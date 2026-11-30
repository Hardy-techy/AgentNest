import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  initializeTestnetPilotSigner,
  localPilotSigner,
} from "../src/lib/qie-signer";

test("runtime signing fails closed and explicit testnet setup preserves the signer", async () => {
  const previousDirectory = process.cwd();
  const directory = await mkdtemp(path.join(os.tmpdir(), "qie-signer-test-"));
  try {
    process.chdir(directory);
    await assert.rejects(localPilotSigner("verifier"), { code: "ENOENT" });
    assert.deepEqual(await readdir(directory), []);

    const [first, second] = await Promise.all([
      initializeTestnetPilotSigner("verifier"),
      initializeTestnetPilotSigner("verifier"),
    ]);
    assert.equal(first.address, second.address);
    assert.equal((await localPilotSigner("verifier")).address, first.address);
  } finally {
    process.chdir(previousDirectory);
    await rm(directory, { recursive: true });
  }
});
