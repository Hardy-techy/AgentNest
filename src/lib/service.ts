import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Contract } from "ethers";
import { readCsv, validateColumns } from "./csv";
import { hashObject, hashText } from "./hash";
import { executeRecipe } from "./executor";
import { checkGeminiJob, generateDelivery } from "./gemini";
import { verifyDelivery } from "./verifier";
import { recipeSchema, PROVIDERS, type Job, type ProviderId } from "./schema";
import {
  assignOnChain,
  connectChain,
  displayAmount,
  fundOnChain,
  settleOnChain,
  submitOnChain,
  units,
} from "./chain";
import { exclusive, listJobs, saveJobs } from "./store";

const createSchema = z
  .object({
    title: z.string().trim().min(3).max(100),
    fileName: z.string().max(150),
    input: z.string().min(1).max(2_097_152),
    recipe: recipeSchema,
  })
  .strict();
const event = (title: string, detail: string, txHash?: string) => ({
  at: new Date().toISOString(),
  title,
  detail,
  ...(txHash ? { txHash } : {}),
});

export function createJob(raw: unknown) {
  return exclusive(async () => {
    const value = createSchema.parse(raw);
    const { headers } = readCsv(value.input);
    validateColumns(headers, [
      value.recipe.idColumn,
      value.recipe.nameColumn,
      value.recipe.priceColumn,
    ]);
    const inputHash = hashText(value.input);
    const job: Job = {
      id: randomUUID(),
      ...value,
      inputHash,
      specHash: hashObject({ inputHash, recipe: value.recipe }),
      createdAt: new Date().toISOString(),
      budget: "5.00",
      bond: "1.00",
      penalty: "0.50",
      phase: "FUNDED",
      events: [],
    };
    const chain = await connectChain();
    try {
      const tx = await fundOnChain(chain, job);
      job.events.push(
        event(
          "Rules committed and escrow funded",
          "5.00 TEST deposited on local chain 31337. No real money moved.",
          tx,
        ),
      );
      const jobs = await listJobs();
      jobs.unshift(job);
      await saveJobs(jobs);
      return job;
    } finally {
      chain.rpc.destroy();
    }
  });
}

export function actOnJob(id: string, raw: unknown) {
  return exclusive(async () => {
    const action = z
      .discriminatedUnion("action", [
        z
          .object({
            action: z.literal("assign"),
            provider: z.enum(["atlas", "swift", "faulty", "gemini"]),
          })
          .strict(),
        z
          .object({
            action: z.enum([
              "execute",
              "verify",
              "settle",
              "recover",
              "cancel",
            ]),
          })
          .strict(),
      ])
      .parse(raw);
    const jobs = await listJobs();
    const job = jobs.find((j) => j.id === id);
    if (!job) throw new Error("Case not found.");
    // Verification intentionally has no wallet or chain dependency.
    if (action.action === "verify") {
      if (job.phase !== "SUBMITTED" || !job.delivery || !job.deliveryHash)
        throw new Error("A submitted delivery is required.");
      if (job.report) return job;
      job.report = verifyDelivery({
        ...job,
        delivery: job.delivery,
        deliveryHash: job.deliveryHash,
      });
      job.events.push(
        event(
          "Independent verification complete",
          job.report.passed
            ? "Every committed check passed. Settlement is ready."
            : "Delivery failed the committed checks. Buyer refund is ready.",
        ),
      );
      await saveJobs(jobs);
      return job;
    }
    const chain = await connectChain();
    try {
      const state = await chain.escrow.jobs(hashText(job.id));
      if (Number(state.state) === 0)
        throw new Error(
          "This case belongs to a previous local-chain session. Create a new case after restarting the chain.",
        );
      if (action.action === "cancel") {
        if (job.phase !== "FUNDED")
          throw new Error("Only an unassigned case can be cancelled.");
        const tx = await chain.escrow.cancel(hashText(job.id));
        await tx.wait();
        job.phase = "CANCELLED";
        job.allocation = {
          buyer: job.budget,
          provider: "0.00",
          reason:
            "Unassigned case cancelled. The buyer's entire deposit is available to withdraw.",
          txHash: tx.hash,
        };
        job.events.push(
          event("Case cancelled", job.allocation.reason, tx.hash),
        );
      } else if (action.action === "assign") {
        if (job.phase !== "FUNDED")
          throw new Error("Only a funded case can be assigned.");
        const provider = PROVIDERS.find((p) => p.id === action.provider)!;
        if (provider.id === "gemini") checkGeminiJob(job.input, job.recipe);
        const result = await assignOnChain(chain, job, provider.price);
        job.provider = provider.id as ProviderId;
        job.price = provider.price;
        job.deliveryDeadline = result.deliveryDeadline;
        job.verificationDeadline = result.verificationDeadline;
        job.phase = "ASSIGNED";
        job.events.push(
          event(
            `${provider.name} assigned`,
            `${provider.price} TEST quote accepted with 1.00 TEST bond. All provider options share the development wallet.`,
            result.txHash,
          ),
        );
      } else if (action.action === "execute") {
        if (job.phase !== "ASSIGNED" || !job.provider)
          throw new Error("Assign a provider first.");
        if (!job.delivery) {
          if (job.provider === "gemini") {
            const result = await generateDelivery(job.input, job.recipe);
            job.delivery = result.delivery;
            job.execution = result.execution;
          } else {
            job.delivery = executeRecipe(job.input, job.recipe, job.provider);
          }
        }
        const delivery = job.delivery;
        const deliveryHash = hashObject(delivery);
        // Persist the exact bytes before committing their hash on-chain.
        job.delivery = delivery;
        job.deliveryHash = deliveryHash;
        await saveJobs(jobs);
        const tx =
          Number(state.state) === 3 && state.deliveryHash === deliveryHash
            ? (
                await chain.escrow.queryFilter(
                  chain.escrow.filters.Submitted(hashText(job.id)),
                )
              )[0]?.transactionHash
            : await submitOnChain(chain, job, deliveryHash);
        job.phase = "SUBMITTED";
        job.events.push(
          event(
            "Delivery committed",
            `${delivery.products.length} products and ${delivery.excluded.length} exclusions submitted by ${job.execution?.model ?? "a scripted local worker"}.`,
            tx,
          ),
        );
      } else if (action.action === "settle") {
        if (job.phase !== "SUBMITTED" || !job.report)
          throw new Error("Verify a submitted delivery before settlement.");
        const txHash = await settleOnChain(chain, job);
        const passed = job.report.passed;
        job.phase = passed ? "PASSED" : "FAILED";
        job.allocation = {
          buyer: passed
            ? displayAmount(units(job.budget) - units(job.price!))
            : job.budget,
          provider: passed
            ? displayAmount(units(job.price!) + units(job.bond))
            : job.bond,
          reason: passed
            ? "Provider earns the quoted price and gets its bond back. Buyer retains unused budget."
            : "Buyer gets its full budget back. Provider receives only its own bond; invalid quality is not slashed.",
          txHash,
        };
        job.events.push(
          event(
            passed ? "Payment allocated" : "Refund allocated",
            job.allocation.reason,
            txHash,
          ),
        );
      } else if (action.action === "recover") {
        if (job.phase !== "ASSIGNED" && job.phase !== "SUBMITTED")
          throw new Error("This case has no pending deadline.");
        const tx = await chain.escrow.recover(hashText(job.id));
        await tx.wait();
        const deliveryTimeout = job.phase === "ASSIGNED";
        job.phase = deliveryTimeout ? "DELIVERY_TIMEOUT" : "VERIFIER_TIMEOUT";
        job.allocation = {
          buyer: displayAmount(
            units(job.budget) + (deliveryTimeout ? units(job.penalty) : 0n),
          ),
          provider: displayAmount(
            units(job.bond) - (deliveryTimeout ? units(job.penalty) : 0n),
          ),
          reason: deliveryTimeout
            ? "Non-delivery refund plus the agreed bond penalty."
            : "Verifier unavailable: buyer refunded and provider bond returned.",
          txHash: tx.hash,
        };
        job.events.push(
          event("Timeout recovery allocated", job.allocation.reason, tx.hash),
        );
      }
      await saveJobs(jobs);
      return job;
    } finally {
      chain.rpc.destroy();
    }
  });
}

export function withdrawCredits(role: "buyer" | "provider") {
  return exclusive(async () => {
    const chain = await connectChain();
    try {
      const escrow = new Contract(
        chain.deployment.escrowAddress,
        chain.compiled.AgentCourtEscrow.abi,
        chain.actors[role],
      );
      const amount: bigint = await escrow.credits(chain.actors[role].address);
      if (amount === 0n)
        throw new Error("This local account has no available credit.");
      const tx = await escrow.withdraw();
      await tx.wait();
      return { txHash: tx.hash as string, amount: displayAmount(amount) };
    } finally {
      chain.rpc.destroy();
    }
  });
}
