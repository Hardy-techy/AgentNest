import { ZeroAddress, getAddress, id, keccak256, toBeHex } from "ethers";
import { z } from "zod";
import { atBlock, networkName, qieAddress, readQie } from "./qie-risk-chain";
import { publicJson } from "./qie-wallet-report";

const proxySlot = (name: string) =>
  toBeHex(BigInt(id("eip1967.proxy." + name)) - 1n, 32);
const addressWord = (word: string) =>
  /^0x0{24}[a-f0-9]{40}$/i.test(word) && !/^0x0{64}$/.test(word)
    ? getAddress("0x" + word.slice(-40))
    : null;
const controlNames = [
  "owner",
  "admin",
  "masterMinter",
  "blacklister",
  "pauser",
] as const;
const labels = {
  owner: "Ownership",
  admin: "Administrator",
  masterMinter: "Mint administration",
  blacklister: "Blocklist administration",
  pauser: "Pause administration",
};
const qusdc = "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5";

export async function qieContractReport(raw: unknown, testnet = false) {
  const address = qieAddress(raw);
  const explorer = testnet
    ? "https://testnet.qie.digital"
    : "https://mainnet.qie.digital";
  return readQie(testnet, async (rpc, block) => {
    const call = atBlock(rpc, block.number, [
      ...controlNames.map(
        (name) => `function ${name}() view returns (address)`,
      ),
      "function paused() view returns (bool)",
      "function implementation() view returns (address)",
      "function comptrollerImplementation() view returns (address)",
      "function getOwners() view returns (address[])",
      "function getThreshold() view returns (uint256)",
      "function getMinDelay() view returns (uint256)",
      "function VAULT_ROLE() view returns (bytes32)",
      "function getRoleAdmin(bytes32) view returns (bytes32)",
    ]);
    const code = await rpc.getCode(address, block.number);
    if (code === "0x")
      throw new Error("No deployed contract was found at this address.");
    const slots = [
      proxySlot("implementation"),
      proxySlot("beacon"),
      proxySlot("admin"),
      id("org.zeppelinos.proxy.implementation"),
      id("org.zeppelinos.proxy.admin"),
    ];
    const storage: (string | null | undefined)[] = [];
    for (const slot of slots) {
      storage.push(
        await rpc
          .getStorage(address, slot, block.number)
          .then(addressWord)
          .catch(() => undefined),
      );
    }
    const unavailableProxySlots = storage.filter(
      (value) => value === undefined,
    ).length;
    const [
      implementationSlot,
      beaconSlot,
      adminSlot,
      legacyImplementation,
      legacyAdmin,
    ] = storage;
    const [controls, paused, sourceRecord] = await Promise.all([
      Promise.all(
        controlNames.map(async (name) => {
          const value = await call(address, name)
            .then(([value]) => value as string)
            .catch(() => null);
          return {
            control: labels[name],
            getter: name + "()",
            holder: value === ZeroAddress ? null : value,
            status:
              value === null
                ? "Unverified"
                : value === ZeroAddress
                  ? "Reports zero address"
                  : "Observed",
          };
        }),
      ),
      call(address, "paused")
        .then(([value]) => Boolean(value))
        .catch(() => null),
      publicJson(explorer + "/api/v2/smart-contracts/" + address)
        .then((value) =>
          z
            .object({
              is_verified: z.boolean(),
              source_code: z.string().nullish(),
            })
            .parse(value),
        )
        .catch(() => null),
    ]);
    const source = sourceRecord?.is_verified ?? null;
    const beaconImpl = beaconSlot
      ? await call(beaconSlot, "implementation")
          .then(([value]) => String(value))
          .catch(() => null)
      : null;
    const compoundImplementation = await call(
      address,
      "comptrollerImplementation",
    )
      .then(([value]) => (value === ZeroAddress ? null : String(value)))
      .catch(() => null);
    const implementation =
      implementationSlot ??
      beaconImpl ??
      legacyImplementation ??
      compoundImplementation ??
      null;
    const proxyAdmin =
      adminSlot ??
      (legacyImplementation ? (legacyAdmin ?? null) : null) ??
      (compoundImplementation
        ? (controls.find((row) => row.getter === "admin()")?.holder ?? null)
        : null);
    const proxyType =
      implementationSlot || beaconSlot
        ? "EIP-1967"
        : legacyImplementation
          ? "Legacy ZeppelinOS"
          : compoundImplementation
            ? "Compound Comptroller proxy interface"
            : null;
    const safeRead = (holder: string, method: string) =>
      call(holder, method)
        .then(([value]) => value)
        .catch(() => null);
    const holders = Array.from(
      new Set(
        [proxyAdmin, ...controls.map((row) => row.holder)].filter(
          (holder): holder is string => Boolean(holder),
        ),
      ),
    );
    const authority = await Promise.all(
      holders.map(async (holder) => {
        const code = await rpc.getCode(holder, block.number).catch(() => null);
        if (!code || code === "0x")
          return {
            holder,
            type:
              code === "0x" ? "Address without deployed code" : "Unverified",
            requiredSignatures: null,
            signerCount: null,
            reportedMinDelaySeconds: null,
            reportedOwner: null,
          };
        const [owners, threshold, delay, owner] = await Promise.all([
          safeRead(holder, "getOwners"),
          safeRead(holder, "getThreshold"),
          safeRead(holder, "getMinDelay"),
          safeRead(holder, "owner"),
        ]);
        const validOwners =
          Array.isArray(owners) &&
          owners.length > 0 &&
          owners.every((x) => x !== ZeroAddress) &&
          new Set(owners).size === owners.length;
        const multisig =
          validOwners &&
          typeof threshold === "bigint" &&
          threshold > 0n &&
          threshold <= BigInt(owners.length);
        return {
          holder,
          type: multisig
            ? "Multisig interface observed"
            : typeof delay === "bigint"
              ? "Timelock interface observed"
              : "Contract with unverified authorization",
          requiredSignatures: multisig ? Number(threshold) : null,
          signerCount: multisig ? owners.length : null,
          reportedMinDelaySeconds:
            typeof delay === "bigint" ? delay.toString() : null,
          reportedOwner:
            typeof owner === "string" &&
            owner !== ZeroAddress &&
            owner !== holder
              ? owner
              : null,
        };
      }),
    );
    const upgradeAdmin = authority.find((row) => row.holder === proxyAdmin);
    const adminFinding =
      upgradeAdmin?.type === "Address without deployed code"
        ? "The reported upgrade admin address has no deployed code at this block."
        : upgradeAdmin?.requiredSignatures
          ? `The reported admin exposes a ${upgradeAdmin.requiredSignatures}-of-${upgradeAdmin.signerCount} multisig interface.`
          : upgradeAdmin?.reportedMinDelaySeconds != null
            ? `The reported admin exposes a minimum delay of ${upgradeAdmin.reportedMinDelaySeconds} seconds.`
            : "Authorization of the reported upgrade admin could not be established.";
    const findings = controls
      .filter((row) => row.holder)
      .map((row) => ({
        title: row.control,
        finding: `The contract reports ${row.holder} via ${row.getter}.`,
        evidence: `Read ${row.getter} on the requested contract at block ${block.number}.`,
      }));
    let tokenSupplyControl: string | null = null;
    if (!testnet && address === qusdc && source === true) {
      const verifiedSource = sourceRecord?.source_code ?? "";
      const mintAndBurnRestricted = ["mint", "burn"].every((method) =>
        new RegExp(
          `function\\s+${method}\\s*\\([^)]*\\)\\s+external\\s+onlyRole\\(VAULT_ROLE\\)`,
        ).test(verifiedSource),
      );
      const role = await safeRead(address, "VAULT_ROLE");
      if (mintAndBurnRestricted && role === id("VAULT_ROLE")) {
        const [roleAdmin] = await call(address, "getRoleAdmin", [role]).catch(
          () => [],
        );
        tokenSupplyControl =
          roleAdmin === "0x" + "0".repeat(64)
            ? "VAULT_ROLE gates mint and burn. DEFAULT_ADMIN_ROLE administers VAULT_ROLE."
            : "VAULT_ROLE gates mint and burn.";
        findings.push({
          title: "Vault role controls QUSDC supply",
          finding: tokenSupplyControl,
          evidence:
            "The verified source applies onlyRole(VAULT_ROLE) to mint and burn. The role identifier was confirmed on-chain. Current role holders were not enumerated.",
        });
      }
    }
    if (proxyType)
      findings.unshift({
        title: "Proxy detected",
        finding: proxyAdmin
          ? `${proxyType} reports admin ${proxyAdmin}. ${adminFinding}`
          : `${proxyType} proxy evidence was found, but upgrade authority could not be confirmed from these slots.`,
        evidence:
          compoundImplementation &&
          proxyType === "Compound Comptroller proxy interface"
            ? "Read comptrollerImplementation(), admin(), and the admin address’s deployed code at the reported block."
            : "Read recognized proxy storage slots and any available implementation, beacon, and administrator data at the reported block.",
      });
    if (paused === true)
      findings.push({
        title: "Paused",
        finding: "The contract reports that it is currently paused.",
        evidence: "The paused() getter returned true at the reported block.",
      });
    const analysis = [
      proxyType
        ? `Detected ${proxyType}. ${adminFinding} A mandatory upgrade delay could not be verified.`
        : unavailableProxySlots > 0
          ? `${unavailableProxySlots} proxy storage reads were unavailable. Upgradeability could not be ruled out.`
          : "The checked storage slots yielded no recognized proxy pattern.",
      tokenSupplyControl ??
        (controls.some((row) => row.holder)
          ? "Review the reported control addresses before relying on this contract."
          : "The checked getters returned no nonzero control address."),
      source === true
        ? "The explorer lists verified source."
        : "Source verification was unavailable or could not be confirmed.",
    ].join(" ");
    return {
      reportType: "qie-contract",
      service: "Contract Control & Safety Review",
      address,
      network: networkName(testnet),
      blockNumber: block.number,
      blockHash: block.hash,
      bytecodeHash: keccak256(code),
      explorerSourceStatus:
        source === true
          ? "Verified"
          : source === false
            ? "Unverified"
            : "Unavailable",
      analysis,
      findings,
      controls,
      upgradeControl: proxyType
        ? {
            proxyStandard: proxyType,
            adminAddress: proxyAdmin,
            adminType: upgradeAdmin?.type ?? "Unverified",
            requiredSignatures: upgradeAdmin?.requiredSignatures ?? null,
            signerCount: upgradeAdmin?.signerCount ?? null,
            mandatoryDelayStatus: "Unverified",
            mandatoryDelaySeconds: null,
            reportedAdminMinDelaySeconds:
              upgradeAdmin?.reportedMinDelaySeconds ?? null,
          }
        : null,
      proxy: {
        standard: proxyType,
        implementation,
        beacon: beaconSlot ?? null,
        admin: proxyAdmin,
        mandatoryUpgradeDelayStatus: "Unverified",
        unavailableProxySlots,
      },
      authority,
      paused,
      tokenSupplyControl,
      coverage:
        "This review covers observable control getters and selected proxy storage slots. Custom roles, hidden controls and upgrade authority beyond these reads are unverified.",
    };
  });
}
