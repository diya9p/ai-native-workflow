import type { Metadata } from "next";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { AuthGate } from "@/components/AuthGate";

export const metadata: Metadata = {
  title: "AI-Native Workflow",
  description: "Visual workflow automation with durable, inspectable runs.",
};

// Rendered per request so API_URL is read from the environment at runtime, not at build time.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  return (
    <html lang="en">
      <head>
        {/* JSON.stringify plus escaping "<" keeps the value from closing the script tag. */}
        <script dangerouslySetInnerHTML={{ __html: `window.__ANW_API_URL__=${JSON.stringify(apiUrl).replace(/</g, "\\u003c")};` }} />
      </head>
      <body>
        {children}
        <AuthGate />
      </body>
    </html>
  );
}
