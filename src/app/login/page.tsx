export default function LoginPage() {
  return (
    <main className="auth-shell">
      <section className="card auth-card">
        <p className="eyebrow">Family Hub</p>
        <h1>Sign in</h1>
        <p className="muted">Use your cozzi.us Google account to access the family calendar.</p>
        <a className="button auth-button" href="/api/auth/google">Continue with Google</a>
      </section>
    </main>
  );
}
