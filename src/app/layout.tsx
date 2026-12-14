import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "A-Stock Short-Term Perspective",
  description: "热点板块梯队 · 示例（扶摇涨停池形态）",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}