import assert from "node:assert/strict";
import { test } from "node:test";
import { readQieBalance } from "../src/lib/qie-balance";
import { qieMainnet } from "../src/lib/qie-networks";

const address = "0x0000000000000000000000000000000000000001";
test("a wrong-chain node never supplies the testnet balance", async () => {
  const calls: string[] = [];
  const result = await readQieBalance(address, async (url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    const primary = String(url).includes("rpc4");
    if (method === "eth_getBalance") {
      calls.push(String(url));
      assert.deepEqual(params, [address, "0x20"]);
    }
    const quantity =
      method === "eth_chainId"
        ? primary
          ? "0x7c6"
          : "0x7bf"
        : method === "eth_blockNumber"
          ? "0x20"
          : "0x1bc16d674ec80000";
    return Response.json({ jsonrpc: "2.0", id: 1, result: quantity });
  });
  assert.equal(result.amount, "2.0");
  assert.equal(result.block, 32);
  assert.deepEqual(calls, ["https://rpc5testnet.qie.digital"]);
});

test("unavailable or malformed balance responses cannot become a zero balance", async () => {
  await assert.rejects(
    readQieBalance(address, async (_url, init) => {
      const method = JSON.parse(String(init?.body)).method;
      if (method === "eth_getBalance") return Response.json({ result: null });
      return Response.json({
        result: method === "eth_chainId" ? "0x7bf" : "0x20",
      });
    }),
    /unavailable/,
  );
});

test("a Mainnet balance lookup rejects a Testnet response and reports the verified chain", async () => {
  const used: string[] = [];
  const balance = await readQieBalance(
    address,
    async (url, init) => {
      const { method } = JSON.parse(String(init?.body));
      const first = url === qieMainnet.rpcUrls[0];
      const result =
        method === "eth_chainId"
          ? first
            ? "0x7bf"
            : "0x7c6"
          : method === "eth_blockNumber"
            ? "0x20"
            : "0x1";
      if (method === "eth_getBalance") used.push(String(url));
      return Response.json({ result });
    },
    qieMainnet,
  );
  assert.equal(balance.chainId, 1990);
  assert.equal(balance.amount, "0.000000000000000001");
  assert.deepEqual(used, [qieMainnet.rpcUrls[1]]);
});
