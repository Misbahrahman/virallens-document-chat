import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "./globals.css";
import { SessionProvider } from "./screens";

export const metadata: Metadata = {
  title: "Document Chat",
  description: "Upload a PDF and ask questions about it.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
