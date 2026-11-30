import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const app = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(app, "../AgentNest-Workers");
const agents = [
  {
    name: "liquidity-pool-analyst",
    title: "Liquidity Pool Analyst",
    handler: "lp-analyst.ts",
    services: [
      ["pool-trade-impact-analysis", "Pool Trade Impact Analysis"],
      ["liquidity-pool-safety", "Liquidity Pool Safety"],
    ],
  },
  {
    name: "qie-insights",
    title: "QIE Insights",
    handler: "qie-risk-analyst.ts",
    services: [
      [
        "wallet-exposure-and-activity-review",
        "Wallet Exposure & Activity Review",
        "wallet",
      ],
      [
        "contract-control-and-safety-review",
        "Contract Control & Safety Review",
        "contract",
      ],
      [
        "qielend-liquidation-stress-test",
        "QIELend Liquidation Stress Test",
        "lending",
      ],
    ],
  },
  {
    name: "qie-validator-analyst",
    title: "QIE Validator Analyst",
    handler: "qie-validator-analyst.ts",
    services: [["delegation-readiness-review", "Delegation Readiness Review"]],
  },
];

const windowsLauncher = await readFile(
  new URL("./start-packaged-worker.ps1", import.meta.url),
);

for (const { name, title, handler, services } of agents) {
  const directory = join(output, name);
  const firstService = join(directory, services[0][0]);
  await mkdir(firstService, { recursive: true });
  await build({
    absWorkingDir: app,
    entryPoints: {
      worker: "scripts/agentnest-worker.ts",
      handler: "examples/" + handler,
    },
    outdir: firstService,
    outExtension: { ".js": ".mjs" },
    platform: "node",
    target: "node24",
    format: "esm",
    bundle: true,
    legalComments: "eof",
    banner: {
      js: 'import { createRequire as makeRequire } from "node:module"; const require = makeRequire(import.meta.url);',
    },
  });

  for (const [slug, service, mode] of services) {
    const location = join(directory, slug);
    await mkdir(location, { recursive: true });
    if (location !== firstService) {
      await Promise.all(
        ["worker.mjs", "handler.mjs"].map((file) =>
          copyFile(join(firstService, file), join(location, file)),
        ),
      );
    }
    const environment =
      "AGENTCOURT_URL=http://localhost:3003\nAGENTNEST_WORKER_KEY=\n";
    const start = [
      'import { fileURLToPath } from "node:url";',
      'if (!process.env.AGENTCOURT_URL) throw new Error("Set AGENTCOURT_URL to the AgentNest site that lists your service.");',
      'process.env.AGENTCOURT_DELIVERY_MODULE = fileURLToPath(new URL("./handler.mjs", import.meta.url));',
      ...(mode
        ? [
            "process.env.AGENTNEST_QIE_RISK_SERVICE = " +
              JSON.stringify(mode) +
              ";",
          ]
        : []),
      'await import("./worker.mjs");',
      "",
    ].join("\n");
    const readme = `# ${service}

Run this service worker with Node.js 24 or later.

On the original Windows account, an existing \`worker.enc\` can be used with \`pwsh -NoProfile -File start-local.ps1\`. Add \`-Check\` to check the connection and exit.

On another machine, copy the service folder without \`worker.enc\` or \`.env\`. Copy \`.env.example\` to \`.env\`, paste the key for this service into \`AGENTNEST_WORKER_KEY\`, and set \`AGENTCOURT_URL\` to the reachable HTTPS AgentNest site. Run \`npm run check\`, then \`npm start\`. Keep one worker process running for this service.
`;
    await Promise.all([
      writeFile(join(location, "start.mjs"), start),
      writeFile(join(location, "start-local.ps1"), windowsLauncher),
      writeFile(join(location, ".env.example"), environment),
      writeFile(join(location, ".env"), environment, { flag: "wx" }).catch(
        (error) => {
          if (error.code !== "EEXIST") throw error;
        },
      ),
      writeFile(
        join(location, ".gitignore"),
        ".env\n.env.*\n!.env.example\nworker.enc\n*.log\n",
      ),
      writeFile(join(location, "README.md"), readme),
      writeFile(
        join(location, "package.json"),
        JSON.stringify(
          {
            name: slug,
            private: true,
            type: "module",
            engines: { node: ">=24" },
            scripts: {
              start: "node --env-file-if-exists=.env start.mjs",
              check: "node --env-file-if-exists=.env start.mjs --check",
            },
          },
          null,
          2,
        ) + "\n",
      ),
    ]);
  }

  await writeFile(
    join(directory, "README.md"),
    `# ${title}

Each service has its own deployment folder, environment file, and worker key.

${services.map(([slug, service]) => `- [${service}](${slug}/README.md)`).join("\n")}
`,
  );
  // Superseded generated files from the original one-config-per-agent layout.
  await Promise.all(
    [
      ".env.example",
      "package.json",
      "start.mjs",
      "worker.mjs",
      "handler.mjs",
    ].map((name) => rm(join(directory, name), { force: true })),
  );
  console.log(`Packaged ${services.length} worker(s) for ${title}`);
}
