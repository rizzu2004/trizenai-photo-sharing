import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// The font files are vendored (Geist, latin subset, variable weight) so the
// app builds and runs with no network access. `next/font/google` would fetch
// them at build time instead.
const geistSans = localFont({
  src: "../fonts/Geist-latin.woff2",
  variable: "--font-sans",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "../fonts/GeistMono-latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    template: "%s · Snaps",
    default: "Snaps",
  },
  description:
    "Collaborative event photo uploads, curated galleries, and PIN-protected sharing.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
