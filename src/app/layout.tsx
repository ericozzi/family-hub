import "./styles.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Family Hub",
  description: "A private shared calendar and family dashboard"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            document.documentElement.dataset.theme =
              localStorage.getItem("family-hub-theme") === "dark" ? "dark" : "light";
          } catch {}
        ` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
