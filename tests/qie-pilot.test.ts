import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import {
  BrowserProvider,
  Contract,
  ContractFactory,
  JsonRpcProvider,
  Wallet,
  parseUnits,
  parseEther,
} from "ethers";
import {
  compileCheckout,
  compileContracts,
  compileNativeOrders,
} from "../src/lib/compiler";
import { CHECKOUT_PRICE } from "../src/lib/qie-spec";
import { executeRecipe } from "../src/lib/executor";
import {
  advancePilot,
  newPilot,
  pilotSteps,
  type JobDelivery,
  type Pilot,
} from "../src/lib/qie-pilot";
import { attestPilot, pilotDelivery } from "../src/lib/qie-verifier";
import { DEFAULT_RECIPE, SAMPLE_CSV, type Delivery } from "../src/lib/schema";
import { runService } from "../src/lib/service-worker";
import { treasuryTask } from "../src/lib/service-jobs";
import { customTask } from "../src/lib/custom-service";

test(
  "wallet pilot resumes a deployment, pays a verified worker, and refunds the altered case",
  { timeout: 150_000 },
  async () => {
    const port = 18546;
    const child = spawn(
      process.execPath,
      [
        "node_modules/hardhat/dist/src/cli.js",
        "node",
        "--chain-id",
        "1983",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(port),
      ],
      { stdio: "ignore", windowsHide: true },
    );
    const raw = new JsonRpcProvider("http://127.0.0.1:" + port, undefined, {
      cacheTimeout: -1,
    });
    const rpc = new BrowserProvider(
      { request: ({ method, params }) => raw.send(method, params ?? []) },
      undefined,
      { cacheTimeout: -1 },
    );
    rpc.pollingInterval = 90;
    try {
      for (let i = 0; ; i++) {
        try {
          assert.equal(await raw.send("eth_chainId", []), "0x7bf");
          break;
        } catch {
          if (i >= 90 || child.exitCode !== null)
            throw new Error("Isolated pilot chain did not start.");
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
      const buyer = await rpc.getSigner(0),
        provider = await rpc.getSigner(1);
      const verifier = new Wallet(Wallet.createRandom().privateKey);
      const config = {
        contracts: compileContracts(),
        verifier: verifier.address,
      };
      const buyerAddress = await buyer.getAddress(),
        providerAddress = await provider.getAddress();
      assert.throws(
        () => newPilot(buyerAddress, buyerAddress, verifier.address),
        /distinct/,
      );
      let state = newPilot(buyerAddress, providerAddress, verifier.address);
      const save = (next: Pilot) => {
        state = structuredClone(next);
      };
      const api: Parameters<typeof advancePilot<Delivery>>[3] = {
        deliver: async (alterPrice) => {
          if (process.env.QIE_PILOT_LIVE_GEMINI === "1")
            return pilotDelivery(alterPrice);
          const original = executeRecipe(SAMPLE_CSV, DEFAULT_RECIPE, "atlas");
          const delivery = structuredClone(original);
          if (alterPrice) delivery.products[0].price = "12.51";
          return {
            original,
            delivery,
            altered: alterPrice,
            execution: { model: "test fixture", durationMs: 0 },
          };
        },
        verify: (escrow, id, delivery) =>
          attestPilot(verifier, escrow, id, delivery),
      };
      await assert.rejects(
        advancePilot(structuredClone(state), config, provider, api, save),
        /Select the buyer account/,
      );
      await assert.rejects(
        advancePilot(structuredClone(state), config, buyer, api, (p) => {
          save(p);
          if (p.pending) throw new Error("Simulated page reload");
        }),
        /Simulated page reload/,
      );
      assert.ok(state.pending);
      for (let i = 0; i < 30 && state.step !== "done"; i++) {
        const signer = pilotSteps[state.step][0] === "buyer" ? buyer : provider;
        await advancePilot(structuredClone(state), config, signer, api, save);
      }
      assert.equal(state.step, "done");
      assert.deepEqual(
        state.cases.map((c) => c.outcome),
        ["Payment allocated", "Refund allocated"],
      );
      assert.deepEqual(
        state.cases.map(
          (c) => c.attestation?.report.checks.filter((x) => x.passed).length,
        ),
        [7, 6],
      );
      assert.equal(
        state.receipts.filter((r) => r.label === "Deploy TEST token").length,
        1,
      );
      assert.ok(
        state.cases[1].attestation?.report.checks
          .find((x) => x.id === "values")
          ?.detail.includes("12.51"),
      );
      const escrow = new Contract(
        state.escrow!,
        config.contracts.AgentCourtEscrow.abi,
        rpc,
      );
      assert.equal(await escrow.credits(buyerAddress), parseUnits("8", 6));
      assert.equal(await escrow.credits(providerAddress), parseUnits("4", 6));
      console.log(
        "Pilot receipts:",
        state.receipts.length,
        "· model:",
        state.cases[0].output?.execution.model,
      );
      const task = treasuryTask.parse({
        kind: "treasury",
        title: "Check payout totals",
        expected: "id,amount\nA,120.50\nB,1.00",
        actual: "id,amount\nA,120.50",
      });
      const honest = await runService(task);
      assert.equal(honest.kind, "treasury");
      if (honest.kind !== "treasury")
        throw new Error("Expected a treasury report");
      for (const altered of [false, true]) {
        let typedState: Pilot<JobDelivery> = newPilot(
          buyerAddress,
          providerAddress,
          verifier.address,
          task,
        );
        let closedBuyerTab = false;
        let preloadedProvider = false;
        for (let i = 0; i < 15 && typedState.step !== "done"; i++) {
          if (
            !altered &&
            typedState.step === "transfer" &&
            !preloadedProvider
          ) {
            const token = new Contract(
              typedState.token!,
              config.contracts.LocalDollar.abi,
              buyer,
            );
            await (
              await token.transfer(providerAddress, parseUnits("1", 6))
            ).wait();
            preloadedProvider = true;
          }
          const simulateClose =
            typedState.step === "assign" &&
            !typedState.pending &&
            !closedBuyerTab;
          const signer =
            typedState.step === "settle" ||
            (typedState.step === "assign" && typedState.pending) ||
            pilotSteps[typedState.step][0] === "provider"
              ? provider
              : buyer;
          const advance = advancePilot(
            structuredClone(typedState),
            config,
            signer,
            {
              allowProviderSettlement: true,
              deliver: async () => ({
                original: honest,
                delivery: altered ? { ...honest, actualCents: 12150 } : honest,
                altered,
                execution: { model: "test fixture", durationMs: 0 },
              }),
              verify: (address, id, delivery, approved) =>
                attestPilot(verifier, address, id, delivery, approved),
            },
            (p) => {
              typedState = structuredClone(p);
              if (simulateClose && p.pending)
                throw new Error("Buyer tab closed after approving the order");
            },
          );
          if (simulateClose) {
            await assert.rejects(advance, /Buyer tab closed/);
            closedBuyerTab = true;
          } else await advance;
        }
        assert.equal(
          typedState.cases[0].outcome,
          altered ? "Refund allocated" : "Payment allocated",
        );
        assert.ok(closedBuyerTab);
        if (preloadedProvider)
          assert.ok(
            !typedState.receipts.some(
              (receipt) => receipt.label === "Fund provider bond balance",
            ),
          );
        const settlement = typedState.receipts.find(
          (r) => r.label === "Verify delivery and settle",
        );
        assert.equal(
          (await rpc.getTransaction(settlement!.hash))?.from,
          providerAddress,
        );
      }
      const custom = customTask.parse({
        kind: "custom",
        title: "Invoice digest",
        serviceId: "2b0e19db-9d7f-4381-877e-1fc5105b2047",
        input: { invoiceId: "INV-42" },
        definition: {
          priceTest: "7.125",
          deliveryMinutes: 15,
          inputFields: [
            {
              name: "invoiceId",
              type: "string",
              required: true,
              description: "Invoice number",
            },
          ],
          outputFields: [
            {
              name: "invoiceId",
              type: "string",
              required: true,
              description: "Processed invoice",
              matchesInput: "invoiceId",
            },
          ],
        },
      });
      for (const altered of [false, true]) {
        let order: Pilot<JobDelivery> = newPilot(
          buyerAddress,
          providerAddress,
          verifier.address,
          custom,
        );
        const api: Parameters<typeof advancePilot<JobDelivery>>[3] = {
          allowProviderSettlement: true,
          deliver: async () => {
            const delivery = {
              kind: "custom" as const,
              result: { invoiceId: altered ? "INV-99" : "INV-42" },
            };
            return {
              delivery,
              original: delivery,
              altered,
              execution: { model: "test module", durationMs: 0 },
            };
          },
          verify: (address, id, output, terms) =>
            attestPilot(verifier, address, id, output, terms),
        };
        for (let i = 0; i < 15 && order.step !== "done"; i++) {
          const signer =
            order.step === "settle" || pilotSteps[order.step][0] === "provider"
              ? provider
              : buyer;
          await advancePilot(
            structuredClone(order),
            config,
            signer,
            api,
            (next) => {
              order = structuredClone(next);
            },
          );
        }
        assert.equal(
          order.cases[0].outcome,
          altered ? "Refund allocated" : "Payment allocated",
        );
        assert.equal(
          order.cases[0].attestation?.report.checks.find(
            (check) => check.id === "match-invoiceId",
          )?.passed,
          !altered,
        );
        const jobEscrow = new Contract(
          order.escrow!,
          config.contracts.AgentCourtEscrow.abi,
          rpc,
        );
        const quote = order.cases[0].quote!;
        assert.equal(quote.verificationDeadline - quote.deliveryDeadline, 3600);
        assert.equal(quote.deliveryDeadline - quote.expiresAt, 30);
        assert.equal(
          await jobEscrow.credits(buyerAddress),
          parseUnits(altered ? "10.125" : "3", 6),
        );
        assert.equal(
          await jobEscrow.credits(providerAddress),
          parseUnits(altered ? "1" : "8.125", 6),
        );
      }
      const artifact = compileCheckout();
      const checkout = await new ContractFactory(
        artifact.abi,
        artifact.bytecode,
        provider,
      ).deploy(providerAddress, verifier.address);
      await checkout.waitForDeployment();
      const shared = await checkout.getAddress();
      const nativeConfig = {
        ...config,
        checkout: { escrow: shared, provider: providerAddress },
        contracts: { ...config.contracts, AgentCourtCheckout: artifact },
      };
      for (const altered of [false, true]) {
        let order: Pilot<JobDelivery> = newPilot(
          buyerAddress,
          providerAddress,
          verifier.address,
          task,
          shared,
        );
        const api: Parameters<typeof advancePilot<JobDelivery>>[3] = {
          deliver: async () => ({
            original: honest,
            delivery: altered ? { ...honest, actualCents: 12150 } : honest,
            altered,
            execution: { model: "test fixture", durationMs: 0 },
          }),
          verify: (address, id, output, terms) =>
            attestPilot(verifier, address, id, output, terms),
        };
        const save = (next: Pilot<JobDelivery>) => {
          order = structuredClone(next);
        };
        await advancePilot(order, nativeConfig, buyer, api, save);
        assert.equal(order.step, "generate");
        await advancePilot(order, nativeConfig, provider, api, save);
        assert.equal(order.step, "submit");
        await advancePilot(order, nativeConfig, provider, api, save);
        assert.equal(order.step, "done");
        assert.equal(
          order.cases[0].outcome,
          altered ? "Refund allocated" : "Payment allocated",
        );
        assert.deepEqual(
          order.receipts.map((receipt) => receipt.label),
          ["Fund order", "Deliver and settle"],
        );
        assert.equal(
          (await rpc.getTransaction(order.receipts[0].hash))?.from,
          buyerAddress,
        );
        assert.equal(
          (await rpc.getTransaction(order.receipts[1].hash))?.from,
          providerAddress,
        );
      }
      const nativeEscrow = new Contract(shared, artifact.abi, buyer);
      assert.equal(
        await nativeEscrow.credits(buyerAddress),
        parseEther(CHECKOUT_PRICE),
      );
      assert.equal(
        await nativeEscrow.credits(providerAddress),
        parseEther(CHECKOUT_PRICE),
      );
      await (await nativeEscrow.withdraw()).wait();
      assert.equal(await nativeEscrow.credits(buyerAddress), 0n);

      const openArtifact = compileNativeOrders();
      const openOrders = await new ContractFactory(
        openArtifact.abi,
        openArtifact.bytecode,
        buyer,
      ).deploy(verifier.address);
      await openOrders.waitForDeployment();
      const openCheckout = await openOrders.getAddress();
      const openConfig = {
        ...config,
        openCheckout,
        contracts: {
          ...config.contracts,
          AgentCourtNativeOrders: openArtifact,
        },
      };
      const { priceTest: _oldPrice, ...customFields } = custom.definition;
      const nativeCustom = customTask.parse({
        ...custom,
        definition: { ...customFields, priceQie: "0.00325" },
      });
      const secondProvider = await rpc.getSigner(2);
      for (const [operator, altered] of [
        [provider, false],
        [secondProvider, true],
      ] as const) {
        let order: Pilot<JobDelivery> = newPilot(
          buyerAddress,
          await operator.getAddress(),
          verifier.address,
          nativeCustom,
          openCheckout,
          2,
        );
        const api: Parameters<typeof advancePilot<JobDelivery>>[3] = {
          deliver: async () => {
            const delivery = {
              kind: "custom" as const,
              result: { invoiceId: altered ? "wrong" : "INV-42" },
            };
            return {
              delivery,
              original: delivery,
              altered,
              execution: { model: "operator example", durationMs: 0 },
            };
          },
          verify: (address, id, output, terms) =>
            attestPilot(verifier, address, id, output, terms),
        };
        const save = (next: Pilot<JobDelivery>) => {
          order = structuredClone(next);
        };
        await advancePilot(order, openConfig, buyer, api, save);
        const funded = await new Contract(
          openCheckout,
          openArtifact.abi,
          rpc,
        ).jobs(order.cases[0].id);
        assert.equal(funded.provider, await operator.getAddress());
        assert.equal(funded.amount, parseEther("0.00325"));
        await advancePilot(order, openConfig, operator, api, save);
        await advancePilot(order, openConfig, operator, api, save);
        assert.equal(
          order.cases[0].outcome,
          altered ? "Refund allocated" : "Payment allocated",
        );
        assert.equal(order.receipts.length, 2);
      }
      const openEscrow = new Contract(openCheckout, openArtifact.abi, rpc);
      assert.equal(
        await openEscrow.credits(providerAddress),
        parseEther("0.00325"),
      );
      assert.equal(
        await openEscrow.credits(buyerAddress),
        parseEther("0.00325"),
      );
    } finally {
      rpc.destroy();
      raw.destroy();
      child.kill();
    }
  },
);
