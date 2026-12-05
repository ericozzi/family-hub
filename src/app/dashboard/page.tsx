"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Dashboard from "./dashboard";

export default function DashboardPage() {
  const router = useRouter();
  const [role, setRole] = useState<"admin" | "user" | null>(null);

  useEffect(() => {
    void fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json())
      .then((session: { authenticated: boolean; role: "admin" | "user" | null }) => {
        if (!session.authenticated || !session.role) {
          router.replace("/login");
          return;
        }
        setRole(session.role);
      });
  }, [router]);

  return role ? <Dashboard role={role} /> : <main className="auth-shell"><p>Loading...</p></main>;
}
