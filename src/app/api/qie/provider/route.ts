import { errorResponse } from "@/lib/http";
import { workerOnline } from "@/lib/qie-worker-status";
import { qieConfig } from "@/lib/qie-checkout-config";
import { mainnetProvider } from "@/lib/qie-mainnet-server";

export const runtime = "nodejs";

export async function GET() {
  try {
    const config = await qieConfig();
    const provider = mainnetProvider();
    return Response.json(
      {
        provider: provider?.address,
        online: Boolean(provider && (await workerOnline())),
        openCheckout: config.openCheckout,
        relayEnabled: config.relayEnabled,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
