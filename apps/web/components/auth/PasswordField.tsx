"use client";

import { Eye, EyeOff, Lock } from "lucide-react";
import { useState } from "react";

/** Password input with a show/hide button and, for new passwords, a strength bar. */
export function PasswordField({
  value,
  onChange,
  autoComplete,
  showStrength = false,
}: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: "current-password" | "new-password";
  showStrength?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const score = strength(value);
  return (
    <label className="field">
      <span>Password</span>
      <div className="input-wrap">
        <Lock size={15} className="input-icon" />
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={showStrength ? "At least 8 characters" : "Your password"}
          required
          minLength={showStrength ? 8 : undefined}
        />
        <button type="button" className="input-action" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"}>
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
      {showStrength && value && (
        <span className="strength" data-score={score}>
          <span className="strength-bar"><i /><i /><i /><i /></span>
          <span className="small">{["Too short", "Weak", "Okay", "Good", "Strong"][score]}</span>
        </span>
      )}
    </label>
  );
}

function strength(p: string): number {
  if (p.length < 8) return 0;
  let s = 1;
  if (p.length >= 12) s++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) s++;
  if (/\d/.test(p) && /[^a-zA-Z0-9]/.test(p)) s++;
  return Math.min(s, 4);
}
