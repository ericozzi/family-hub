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
            const storedTheme = localStorage.getItem("family-hub-theme");
            const theme = storedTheme === "dark" ? "midnight" : storedTheme || "clean";
            document.documentElement.dataset.familyTheme = theme;
            document.documentElement.dataset.theme = theme === "midnight" ? "dark" : "light";
          } catch {}
        ` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
