export default function LoginPage() {
  return (
    <main className="auth-shell">
      <section className="card auth-card">
        <p className="eyebrow">Household Hub</p>
        <h1>Sign in</h1>
        <p className="muted">Use an approved Google account to access the shared household dashboard.</p>
        <a className="button auth-button" href="/api/auth/google">Continue with Google</a>
      </section>
    </main>
  );
}
