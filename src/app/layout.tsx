import "./styles.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Family Hub",
  description: "A private family calendar and household dashboard"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
