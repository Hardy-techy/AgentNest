import { spawn } from "node:child_process";

const children = [];
async function rpcReady() {
  try {
    const result = await fetch("http://127.0.0.1:8545", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_chainId",
        params: [],
      }),
      signal: AbortSignal.timeout(800),
    });
    const body = await result.json();
    if (body.result !== "0x7a69")
      throw new Error(
        "Port 8545 belongs to a different chain. Stop that process before starting AgentCourt.",
      );
    return true;
  } catch (error) {
    if (error.message.includes("different chain")) throw error;
    return false;
  }
}
function launch(file, args, quiet = false) {
  const child = spawn(process.execPath, [file, ...args], {
    stdio: quiet ? ["ignore", "ignore", "pipe"] : "inherit",
    windowsHide: true,
  });
  if (quiet) child.stderr.on("data", (data) => process.stderr.write(data));
  children.push(child);
  child.on("error", (error) => {
    console.error(error);
    shutdown(1);
  });
  child.on("exit", (code) => {
    if (code) shutdown(code);
  });
  return child;
}
let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 300).unref();
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

try {
  if (!(await rpcReady())) {
    console.log(
      "Starting private local EVM at 127.0.0.1:8545 (chain 31337, test funds only).",
    );
    const chain = launch(
      "node_modules/hardhat/dist/src/cli.js",
      ["node", "--hostname", "127.0.0.1"],
      true,
    );
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (chain.exitCode !== null)
        throw new Error("Local chain exited before becoming ready.");
      if (await rpcReady()) {
        ready = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!ready) throw new Error("Local chain did not start within 20 seconds.");
  } else console.log("Using the existing local EVM on chain 31337.");
  launch("node_modules/next/dist/bin/next", ["dev", "--hostname", "127.0.0.1"]);
} catch (error) {
  console.error(error.message);
  shutdown(1);
}
