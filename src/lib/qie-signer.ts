import { Wallet } from "ethers";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

type TestnetRole = "verifier" | "provider" | "relay-verifier";
const signerDirectory = () => path.join(process.cwd(), "data", "qie-testnet");

export async function localPilotSigner(role: TestnetRole) {
  return new Wallet(
    await fs.readFile(path.join(signerDirectory(), role + ".key"), "utf8"),
  );
}

export async function initializeTestnetPilotSigner(role: TestnetRole) {
  try {
    return await localPilotSigner(role);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const directory = signerDirectory();
  const key = path.join(directory, role + ".key");
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = path.join(directory, randomUUID());
  await fs.writeFile(temp, Wallet.createRandom().privateKey, {
    mode: 0o600,
    flag: "wx",
  });
  try {
    // Concurrent setup runs must keep the same signer.
    await fs.link(temp, key);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    await fs.unlink(temp);
  }
  return localPilotSigner(role);
}

export const pilotVerifier = () => localPilotSigner("verifier");
