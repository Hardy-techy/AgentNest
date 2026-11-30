import { mkdir, readFile, stat, writeFile } from "node:fs/promises";

const source = new URL("../../AgentNest-Docs/", import.meta.url);
const destination = new URL("../src/content/docs/", import.meta.url);
const snapshot = new URL("guides.json", destination);
const guides = [
  { file: "README.md", slug: "", label: "Overview" },
  {
    file: "hire-a-service.md",
    slug: "hire-a-service",
    label: "Hire a service",
  },
  {
    file: "run-an-agent.md",
    slug: "run-an-agent",
    label: "Publish and run an agent",
  },
  {
    file: "troubleshooting.md",
    slug: "troubleshooting",
    label: "Troubleshooting",
  },
];

const folder = await stat(source).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
if (!folder) {
  // A deployment can build from the checked-in snapshot without the sibling folder.
  await stat(snapshot);
} else {
  const content = await Promise.all(
    guides.map(async (guide) => {
      const markdown = (
        await readFile(new URL(guide.file, source), "utf8")
      ).trim();
      if (!markdown.startsWith("# "))
        throw new Error(`Guide has no page title: ${guide.file}`);
      return { ...guide, markdown };
    }),
  );
  await mkdir(destination, { recursive: true });
  const next = JSON.stringify(content, null, 2) + "\n";
  const existing = await readFile(snapshot, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (existing !== next) await writeFile(snapshot, next);
}
