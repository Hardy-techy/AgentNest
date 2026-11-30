import Link from "next/link";
import { isValidElement, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import guides from "@/content/docs/guides.json";
import { DocsCodeBlock } from "./code-block";

export const docGuides = guides;
type Guide = (typeof guides)[number];

function guidePath(slug: string) {
  return slug ? `/docs/${slug}` : "/docs";
}

function headingId(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function textContent(value: ReactNode): string {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (isValidElement<{ children?: ReactNode }>(value))
    return textContent(value.props.children);
  return "";
}

function docsLink(href: string) {
  const [file, anchor] = href.split("#");
  const guide = guides.find((item) => item.file === file);
  return guide ? guidePath(guide.slug) + (anchor ? `#${anchor}` : "") : href;
}

export function GuidePage({ guide }: { guide: Guide }) {
  const headings = [...guide.markdown.matchAll(/^## (.+)$/gm)].map((match) => ({
    title: match[1].trim(),
    id: headingId(match[1]),
  }));

  return (
    <main className="docs-layout">
      <nav className="docs-guides" aria-label="Documentation guides">
        <p>Guides</p>
        <ul>
          {guides.map((item) => (
            <li key={item.slug}>
              <Link
                href={guidePath(item.slug)}
                aria-current={guide.slug === item.slug ? "page" : undefined}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <article className="docs-article" id="docs-article" tabIndex={-1}>
        <Markdown
          skipHtml
          remarkPlugins={[remarkGfm]}
          components={{
            h2: ({ children }) => (
              <h2 id={headingId(textContent(children))}>{children}</h2>
            ),
            a: ({ href, children }) => {
              if (!href) return <>{children}</>;
              const target = docsLink(href);
              return target.startsWith("/") && !target.startsWith("//") ? (
                <Link href={target}>{children}</Link>
              ) : (
                <a href={target}>{children}</a>
              );
            },
            pre: ({ children }) => (
              <DocsCodeBlock code={textContent(children).trimEnd()}>
                {children}
              </DocsCodeBlock>
            ),
            table: ({ children }) => (
              <div className="docs-table">
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {guide.markdown}
        </Markdown>
      </article>
      {headings.length > 1 && (
        <nav className="docs-contents" aria-label="On this page">
          <p>On this page</p>
          <ul>
            {headings.map(({ title, id }) => (
              <li key={id}>
                <a href={`#${id}`}>{title}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </main>
  );
}
