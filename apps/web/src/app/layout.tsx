import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Secret Hitler Online",
  description: "Таємні ролі. Важкі рішення. Грайте разом онлайн.",
  icons: {
    icon: "/favicon.png",
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
};
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="uk"><body>{children}</body></html>; }
