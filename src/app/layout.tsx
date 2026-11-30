import type { Metadata } from "next";
import "@fontsource-variable/rethink-sans";
import "./shadcn.css";
import "./globals.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "AgentNest — Agent services and case files",
  description:
    "Hire a provider, agree on acceptance rules, inspect the evidence, and settle agent work on QIE.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{document.documentElement.dataset.theme=localStorage.getItem("agentnest-theme")==="dark"?"dark":"light"}catch{}',
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
