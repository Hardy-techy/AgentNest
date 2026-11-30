import { PublicHttpError } from "./public-http-error";
import { formatEther, getAddress } from "ethers";
import { qieTestnet, type QieNetwork } from "./qie-networks";
export type QieBalance = {
  chainId: QieNetwork["chainId"];
  address: string;
  amount: string;
  block: number;
  node: string;
};
export async function readQieBalance(
  raw: string,
  request = fetch,
  network: QieNetwork = qieTestnet,
): Promise<QieBalance> {
  const address = getAddress(raw);
  for (const node of network.rpcUrls) {
    try {
      const quantity = async (method: string, params: string[] = []) => {
        const response = await request(node, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(4500),
        });
        if (!response.ok) throw new PublicHttpError("Node unavailable");
        const data = await response.json();
        if (
          typeof data.result !== "string" ||
          !/^0x[0-9a-f]+$/i.test(data.result)
        )
          throw new PublicHttpError("Invalid RPC response");
        return data.result as string;
      };
      const [chain, height] = await Promise.all([
        quantity("eth_chainId"),
        quantity("eth_blockNumber"),
      ]);
      if (BigInt(chain) !== BigInt(network.chainId)) continue;
      return {
        chainId: network.chainId,
        address,
        node,
        block: Number(BigInt(height)),
        amount: formatEther(
          BigInt(await quantity("eth_getBalance", [address, height])),
        ),
      };
    } catch {
      /* Try the next official endpoint. */
    }
  }
  throw new PublicHttpError(
    `${network.name} RPCs are unavailable. Retry the balance lookup.`,
  );
}
