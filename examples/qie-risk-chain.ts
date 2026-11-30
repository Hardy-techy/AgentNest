import { FetchRequest, Interface, JsonRpcProvider, getAddress } from "ethers";
import { qieMainnet, qieTestnet } from "../src/lib/qie-networks";

export const networkName = (testnet: boolean) =>
  testnet ? "QIE Testnet" : "QIE Mainnet";

export function qieAddress(value: unknown) {
  if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value.trim()))
    throw new Error("Enter a valid QIE address.");
  return getAddress(value.trim().toLowerCase());
}

export async function readQie<T>(
  testnet: boolean,
  work: (
    rpc: JsonRpcProvider,
    block: { number: number; hash: string; timestamp: number },
  ) => Promise<T>,
  pin?: { blockNumber: number; blockHash: string },
) {
  const chain = testnet ? qieTestnet : qieMainnet;
  const failures: unknown[] = [];
  for (const url of chain.rpcUrls) {
    const request = new FetchRequest(url);
    request.timeout = 8000;
    const rpc = new JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
    try {
      if ((await rpc.getNetwork()).chainId !== BigInt(chain.chainId))
        throw new Error("Unexpected QIE chain.");
      const block = await rpc.getBlock(pin?.blockNumber ?? "latest");
      if (!block?.hash || (pin && pin.blockHash !== block.hash))
        throw new Error("The evidence block could not be verified.");
      const result = await work(rpc, {
        number: block.number,
        hash: block.hash,
        timestamp: block.timestamp,
      });
      // The confirmation must come from a fresh request after report reads.
      if (
        (
          await rpc.send("eth_getBlockByNumber", [
            "0x" + block.number.toString(16),
            false,
          ])
        )?.hash !== block.hash
      )
        throw new Error("The evidence block changed.");
      return result;
    } catch (error) {
      failures.push(error);
    } finally {
      rpc.destroy();
    }
  }
  throw new AggregateError(
    failures,
    "QIE report data was unavailable from the configured RPC nodes.",
  );
}

export function atBlock(
  rpc: JsonRpcProvider,
  block: number,
  signatures: string[],
) {
  const abi = new Interface(signatures);
  return async (address: string, method: string, args: unknown[] = []) => {
    const data = abi.encodeFunctionData(method, args);
    const result = await rpc.call({ to: address, data, blockTag: block });
    return abi.decodeFunctionResult(method, result);
  };
}
