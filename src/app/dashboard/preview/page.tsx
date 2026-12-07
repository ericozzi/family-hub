"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Dashboard from "../dashboard";

export default function DashboardPreviewPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [previewUserId, setPreviewUserId] = useState("");

  useEffect(() => {
    void Promise.all([
      fetch("/api/auth/session", { cache: "no-store" }),
      fetch("/api/preview/users", { cache: "no-store" })
    ]).then(async ([sessionResponse, usersResponse]) => {
      const session = await sessionResponse.json() as { authenticated: boolean; role: "admin" | "user" | null };
      if (!session.authenticated || session.role !== "admin" || !usersResponse.ok) {
        router.replace("/dashboard");
        return;
      }
      const result = await usersResponse.json() as { users: { id: string; name: string }[] };
      setUsers(result.users);
      setPreviewUserId(result.users[0]?.id ?? "");
      setAuthorized(true);
    });
  }, [router]);

  return authorized
    ? <>
      <div className="preview-toolbar">
        <label>
          Preview as
          <select aria-label="Preview as user" value={previewUserId} onChange={(event) => setPreviewUserId(event.target.value)}>
            {users.map((user) => <option value={user.id} key={user.id}>{user.name}</option>)}
          </select>
        </label>
      </div>
      <Dashboard key={previewUserId} role="user" previewMode previewUserId={previewUserId} />
    </>
    : <main className="auth-shell"><p>Loading preview...</p></main>;
}
