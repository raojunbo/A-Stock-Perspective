import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "A-Stock Short-Term Perspective",
  description: "看清板块周期与短线情绪，持续追踪市场题材、板块生命周期与个股梯队。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="dark" suppressHydrationWarning>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("theme");if(t==="light"){document.documentElement.classList.remove("dark");}document.documentElement.style.colorScheme=t==="light"?"light":"dark";}catch(e){}})();`,
          }}
        />
        {children}
      </body>
    </html>
  );
}
