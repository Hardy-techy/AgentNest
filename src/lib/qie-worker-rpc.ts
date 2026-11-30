import {
  JsonRpcProvider,
  keccak256,
  type JsonRpcPayload,
  type JsonRpcResult,
} from "ethers";
import { qieTestnet, type QieNetwork } from "./qie-networks";

export class QieWorkerRpc extends JsonRpcProvider {
  constructor(private readonly qie: QieNetwork = qieTestnet) {
    super(qie.rpcUrls[0], qie.chainId, {
      staticNetwork: true,
      cacheTimeout: -1,
      batchMaxCount: 1,
    });
  }

  async _send(
    payload: JsonRpcPayload | JsonRpcPayload[],
  ): Promise<JsonRpcResult[]> {
    for (const node of this.qie.rpcUrls) {
      try {
        const response = await fetch(node, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) continue;
        const data = await response.json();
        if (!data || typeof data !== "object") continue;
        if (
          !Array.isArray(payload) &&
          payload.method === "eth_sendRawTransaction" &&
          /already known|already exists|already in mempool/i.test(
            data.error?.message ?? "",
          )
        )
          return [
            {
              id: payload.id,
              result: keccak256((payload.params as string[])[0]),
            },
          ];
        if (data.error?.code === -32005 || data.error?.code === -32603)
          continue;
        return Array.isArray(data) ? data : [data];
      } catch {
        /* Try the next official endpoint with the same request. */
      }
    }
    throw new Error(
      `${this.qie.name} RPCs are temporarily unavailable. The worker will retry.`,
    );
  }
}
