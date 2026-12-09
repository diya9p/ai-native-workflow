"use client";

import { ArrowRight, Loader, Mail } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { AuthShell, nextPath } from "@/components/auth/AuthShell";
import { PasswordField } from "@/components/auth/PasswordField";
import { api } from "@/lib/api";

export default function LoginPage() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.login({ email, password });
      signIn(res.token, res.user);
      window.location.assign(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to build and run your workflows."
      footer={<>New to FlowForge? <Link href="/signup">Create an account</Link></>}
    >
      <form className="auth-form" onSubmit={submit}>
        <label className="field">
          <span>Email</span>
          <div className="input-wrap">
            <Mail size={15} className="input-icon" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@company.com" required autoFocus />
          </div>
        </label>
        <PasswordField value={password} onChange={setPassword} autoComplete="current-password" />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn primary lg shine block" disabled={busy}>
          {busy ? <><Loader size={16} className="spin" /> Logging in…</> : <>Log in <ArrowRight size={16} /></>}
        </button>
      </form>
    </AuthShell>
  );
}
