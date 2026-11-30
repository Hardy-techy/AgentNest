import { localOnly, errorResponse } from "@/lib/http";
import { readQieBalance } from "@/lib/qie-balance";
import { qieMainnet } from "@/lib/qie-networks";
import { PublicHttpError } from "@/lib/public-http-error";
import { isAddress } from "ethers";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    localOnly(request);
    const { searchParams } = new URL(request.url);
    const address = searchParams.get("address");
    if (!address || !isAddress(address))
      throw new Error("Enter a valid public wallet address.");
    const chainId = searchParams.get("chainId");
    if (chainId !== null && chainId !== String(qieMainnet.chainId))
      throw new PublicHttpError("Select QIE Mainnet.", 400);
    return Response.json(await readQieBalance(address, fetch, qieMainnet), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
