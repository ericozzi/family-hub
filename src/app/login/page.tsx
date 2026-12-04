"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const response = await fetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      headers: { "content-type": "application/json" }
    });
    if (response.ok) router.push("/dashboard");
    else setError((await response.json()).error ?? "Unable to sign in");
    setPending(false);
  }

  return (
    <main className="auth-shell">
      <form className="card auth-card" onSubmit={submit}>
        <p className="eyebrow">Family Hub</p>
        <h1>Sign in</h1>
        <p className="muted">Private household calendar and daily planning.</p>
        <label>Email<input name="email" type="email" required autoComplete="username" /></label>
        <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
        {error && <p className="error">{error}</p>}
        <button disabled={pending}>{pending ? "Signing in..." : "Sign in"}</button>
      </form>
    </main>
  );
}
