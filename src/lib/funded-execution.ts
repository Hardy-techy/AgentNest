import { Contract } from "ethers";
import { z } from "zod";
import type { authorizeExecution } from "./authorize-execution";
import { hashObject } from "./hash";
import { PublicHttpError } from "./public-http-error";
import { nativeOrderTerms, type JobDelivery } from "./qie-pilot";
import { commitments, jobTaskSchema, type JobTask } from "./qie-spec";
import {
  isMainnetOrder,
  mainnetCheckout,
  marketplaceEscrowAbi,
  marketplaceOrderId,
} from "./qie-mainnet-checkout";
import { mainnetSettings, withMainnetCheckout } from "./qie-mainnet-server";

type Session = NonNullable<Awaited<ReturnType<typeof authorizeExecution>>>;
type Execution =
  | { action: "deliver"; caseId?: string; task?: JobTask; alterPrice: boolean }
  | {
      action: "verify";
      caseId?: string;
      task?: JobTask;
      escrow: string;
      jobId: string;
      delivery: JobDelivery;
    };

const address = z.string().regex(/^0x[0-9a-f]{40}$/i);
const identifier = z.string().regex(/^0x[0-9a-f]{64}$/i);
const snapshotSchema = z.object({
  checkout: z.literal("native"),
  nativeVersion: z.literal(2).optional(),
  escrow: address,
  buyer: address,
  provider: address,
  verifier: address,
  task: jobTaskSchema,
  step: z.enum(["generate", "submit"]),
  cases: z
    .array(
      z.object({
        id: identifier,
        output: z.object({ delivery: z.unknown() }).optional(),
      }),
    )
    .length(1),
});

const denied = () =>
  new PublicHttpError(
    "A funded order assigned to your wallet is required.",
    403,
  );
const same = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

export function executionSnapshot(
  raw: unknown,
  request: Execution,
  wallet: string,
) {
  const parsed = snapshotSchema.safeParse(raw);
  if (!parsed.success || !request.task) throw denied();
  const snapshot = parsed.data;
  const [job] = snapshot.cases;
  const id = isMainnetOrder(snapshot)
    ? marketplaceOrderId(snapshot.buyer, job.id)
    : job.id;
  if (
    !same(snapshot.provider, wallet) ||
    hashObject(snapshot.task) !== hashObject(request.task)
  )
    throw denied();
  if (request.action === "deliver") {
    if (snapshot.step !== "generate" || request.alterPrice) throw denied();
  } else if (
    snapshot.step !== "submit" ||
    !same(request.escrow, snapshot.escrow) ||
    !same(request.jobId, id) ||
    !job.output ||
    hashObject(job.output.delivery) !== hashObject(request.delivery)
  )
    throw denied();
  return snapshot;
}

export async function requireFundedExecution(
  session: Session,
  request: Execution,
) {
  if (!request.caseId) throw denied();
  const { data, error } = await session.db
    .from("agentcourt_cases")
    .select("snapshot")
    .eq("id", request.caseId)
    .eq("provider_id", session.userId)
    .maybeSingle();
  if (error || !data) throw denied();
  const snapshot = executionSnapshot(data.snapshot, request, session.wallet);
  if (!isMainnetOrder(snapshot)) throw denied();
  mainnetSettings();
  return withMainnetCheckout(async (rpc) => {
    const escrow = new Contract(
      mainnetCheckout.escrow,
      marketplaceEscrowAbi,
      rpc,
    );
    const block = await rpc.getBlock("latest");
    if (!block) throw denied();
    const jobId = marketplaceOrderId(snapshot.buyer, snapshot.cases[0].id);
    const job = await escrow.jobs(jobId, { blockTag: block.number });
    if (
      job.state !== 1n ||
      BigInt(block.timestamp) >= job.deadline ||
      !same(job.buyer, snapshot.buyer) ||
      !same(job.provider, snapshot.provider) ||
      snapshot.verifier !== mainnetCheckout.verifier ||
      job.settlement !== 0n ||
      job.specHash !== commitments(snapshot.task).specHash ||
      job.amount !== nativeOrderTerms(snapshot.task).amount
    )
      throw denied();
    return snapshot;
  });
}
