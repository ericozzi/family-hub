"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import TaskDetails from "../task-details";

export default function TaskDetailsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const previewMode = searchParams.get("preview") === "1";
  const previewUserId = searchParams.get("previewUserId") ?? undefined;
  const [role, setRole] = useState<"admin" | "user" | null>(null);

  useEffect(() => {
    void fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json())
      .then((session: { authenticated: boolean; role: "admin" | "user" | null }) => {
        if (!session.authenticated || !session.role) {
          router.replace("/login");
          return;
        }
        setRole(previewMode ? "user" : session.role);
      });
  }, [previewMode, router]);

  return role
    ? <TaskDetails taskId={params.id} role={role} previewMode={previewMode} previewUserId={previewUserId} />
    : <main className="auth-shell"><p>Loading...</p></main>;
}
