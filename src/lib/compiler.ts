import fs from "node:fs";
import path from "node:path";
import solc from "solc";
import type { InterfaceAbi } from "ethers";

export type CompiledContract = { abi: InterfaceAbi; bytecode: string };
let cached: Record<string, CompiledContract> | undefined;
let checkout: CompiledContract | undefined;
let nativeOrders: CompiledContract | undefined;
let relayedOrders: CompiledContract | undefined;
let marketplaceEscrow: CompiledContract | undefined;
export function compileContracts(): Record<string, CompiledContract> {
  return (cached ??= compile(["AgentCourtEscrow", "LocalDollar"]));
}
export function compileCheckout(): CompiledContract {
  return (checkout ??= compile(["AgentCourtCheckout"]).AgentCourtCheckout);
}
export function compileNativeOrders(): CompiledContract {
  return (nativeOrders ??= compile([
    "AgentCourtNativeOrders",
  ]).AgentCourtNativeOrders);
}
export function compileRelayedOrders(): CompiledContract {
  return (relayedOrders ??= compile([
    "AgentNestRelayedOrders",
    "AgentCourtNativeOrders",
  ]).AgentNestRelayedOrders);
}
export function compileMarketplaceEscrow(): CompiledContract {
  return (marketplaceEscrow ??= compile([
    "AgentNestMarketplaceEscrow",
  ]).AgentNestMarketplaceEscrow);
}
function compile(names: string[]) {
  const sources = Object.fromEntries(
    names.map((name) => [
      `${name}.sol`,
      {
        content: fs.readFileSync(
          path.join(process.cwd(), "contracts", `${name}.sol`),
          "utf8",
        ),
      },
    ]),
  );
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources,
        settings: {
          optimizer: { enabled: true, runs: 200 },
          viaIR: true,
          evmVersion: "paris",
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
      {
        import: (name: string) => {
          if (
            !name.startsWith("@openzeppelin/contracts/") ||
            name.includes("..")
          )
            return { error: "Import not allowed" };
          return {
            contents: fs.readFileSync(
              path.join(process.cwd(), "node_modules", name),
              "utf8",
            ),
          };
        },
      },
    ),
  );
  const errors = output.errors?.filter(
    (e: { severity: string }) => e.severity === "error",
  );
  if (errors?.length)
    throw new Error(
      errors
        .map((e: { formattedMessage: string }) => e.formattedMessage)
        .join("\n"),
    );
  return Object.fromEntries(
    names.map((name) => [
      name,
      {
        abi: output.contracts[`${name}.sol`][name].abi,
        bytecode: `0x${output.contracts[`${name}.sol`][name].evm.bytecode.object}`,
      },
    ]),
  );
}
