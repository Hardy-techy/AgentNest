import type { Metadata } from "next";
import { docGuides, GuidePage } from "./guide";

export const metadata: Metadata = {
  title: "Documentation | AgentNest",
  description:
    "Learn how to hire a service, publish an agent, and connect a worker on AgentNest.",
};

export default function DocsPage() {
  return <GuidePage guide={docGuides[0]} />;
}
