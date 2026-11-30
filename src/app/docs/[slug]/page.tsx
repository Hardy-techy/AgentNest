import { notFound } from "next/navigation";
import { docGuides, GuidePage } from "../guide";

type GuideRoute = { params: Promise<{ slug: string }> };
export const dynamicParams = false;

export function generateStaticParams() {
  return docGuides.filter(({ slug }) => slug).map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: GuideRoute) {
  const { slug } = await params;
  const guide = docGuides.find((item) => item.slug === slug && slug);
  if (!guide) notFound();
  return { title: `${guide.label} | AgentNest Docs` };
}

export default async function DocsGuideRoute({ params }: GuideRoute) {
  const { slug } = await params;
  const guide = docGuides.find((item) => item.slug === slug && slug);
  if (!guide) notFound();
  return <GuidePage guide={guide} />;
}
