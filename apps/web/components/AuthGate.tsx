"use client";

import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { editorPassword, PASSWORD_REQUIRED_EVENT } from "@/lib/api";

/**
 * Asks for the editor password when the API answers 401 (the server has
 * EDITOR_PASSWORD set), saves it in this browser and reloads the page.
 */
export function AuthGate() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [retry, setRetry] = useState(false);

  useEffect(() => {
    const show = () => {
      setRetry(editorPassword.get() !== "");
      setOpen(true);
    };
    window.addEventListener(PASSWORD_REQUIRED_EVENT, show);
    return () => window.removeEventListener(PASSWORD_REQUIRED_EVENT, show);
  }, []);

  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <form
        className="modal auth-gate"
        onSubmit={(e) => {
          e.preventDefault();
          editorPassword.set(value);
          window.location.reload();
        }}
      >
        <div className="modal-title"><span className="modal-icon"><Lock size={18} /></span><h2>Editor password</h2></div>
        <p className="muted small">This deployment is password protected. Ask the owner for the password.</p>
        {retry && <p className="error small">That password was not accepted.</p>}
        <input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label="Editor password" />
        <button type="submit" className="btn primary" disabled={!value}>Continue</button>
      </form>
    </div>
  );
}
