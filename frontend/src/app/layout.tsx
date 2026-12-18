import type { Metadata } from "next";
import { Hanken_Grotesk } from "next/font/google";
import PageLinks from "@/components/PageLinks";
import "./globals.css";

const font = Hanken_Grotesk({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font" });

export const metadata: Metadata = {
  title: "PrivacyGym",
  description: "A benchmark that tests whether AI agents can do a job without leaking personal data.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={font.variable}>
      <body>
        <div className="site-content">
          <PageLinks />
          <main id="main-content">{children}</main>
        </div>
      </body>
    </html>
  );
}
