"use client";

import { ArrowRight, Loader, Mail, User } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { AuthShell, nextPath } from "@/components/auth/AuthShell";
import { PasswordField } from "@/components/auth/PasswordField";
import { api } from "@/lib/api";

export default function SignupPage() {
  const { signIn } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    api.authConfig().then((c) => setOpen(c.signupsOpen)).catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.signup({ name, email, password });
      signIn(res.token, res.user);
      window.location.assign(nextPath());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Start automating in minutes. Your workflows stay private to you."
      footer={<>Already have an account? <Link href="/login">Log in</Link></>}
    >
      {!open && <p className="callout warn small">New accounts are switched off on this server. Ask the owner to create one for you.</p>}
      <form className="auth-form" onSubmit={submit}>
        <label className="field">
          <span>Name</span>
          <div className="input-wrap">
            <User size={15} className="input-icon" />
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your name" required autoFocus />
          </div>
        </label>
        <label className="field">
          <span>Email</span>
          <div className="input-wrap">
            <Mail size={15} className="input-icon" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@company.com" required />
          </div>
        </label>
        <PasswordField value={password} onChange={setPassword} autoComplete="new-password" showStrength />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="btn primary lg shine block" disabled={busy || password.length < 8}>
          {busy ? <><Loader size={16} className="spin" /> Creating account…</> : <>Create account <ArrowRight size={16} /></>}
        </button>
      </form>
    </AuthShell>
  );
}
