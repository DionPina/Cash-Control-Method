// app/layout.tsx
import "./globals.css";
import type { Metadata } from "next";
import Navbar from "@/components/Navbar";

export const metadata: Metadata = {
  title: "Cash Control Method | College Budgeting",
  description:
    "A clean budgeting and cash-management app that helps college students understand their money and make confident decisions.",
  icons: {
    icon: "/cc-logo.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-3 focus:text-slate-950">Skip to content</a>
        <Navbar />
        <main id="main" tabIndex={-1}>{children}</main>
      </body>
    </html>
  );
}
