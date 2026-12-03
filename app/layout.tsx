import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "Minute — Meeting notes, made clear", description: "Turn English and Tamil recordings into clear English meeting summaries, decisions, and action items.", robots: { index: false, follow: false } };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
