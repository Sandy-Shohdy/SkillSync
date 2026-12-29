import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { resetPassword } from "../../lib/api";
import { AccountPage } from "./AccountEmailPage";

export default function ResetPassword() {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || password !== confirmation) {
      setError("Enter the same password in both fields.");
      return;
    }
    setError("");
    setPending(true);
    try {
      await resetPassword(token, password);
      logout();
      navigate("/login", { replace: true, state: { passwordReset: true } });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not reset your password. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <AccountPage title="Choose a new password">
      {token && /^[A-Za-z0-9_-]{43}$/.test(token) ? (
        <form className="space-y-3" onSubmit={submit} aria-busy={pending}>
          <label className="block text-sm font-semibold" htmlFor="reset-password">New password</label>
          <input id="reset-password" type="password" autoComplete="new-password" required minLength={15}
            aria-describedby="reset-password-help" value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent px-4 py-2.5" />
          <p id="reset-password-help" className="text-sm text-gray-600 dark:text-gray-300">
            Use at least 15 characters. A passphrase works well.
          </p>
          <label className="block text-sm font-semibold" htmlFor="reset-password-confirm">Confirm new password</label>
          <input id="reset-password-confirm" type="password" autoComplete="new-password" required minLength={15}
            value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
            className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent px-4 py-2.5" />
          <button type="submit" disabled={pending}
            className="w-full rounded-xl bg-amber-500 px-4 py-2.5 font-semibold text-gray-900 hover:bg-amber-600 disabled:opacity-60">
            {pending ? "Saving password..." : "Save new password"}
          </button>
        </form>
      ) : <p role="alert" className="text-sm">This password reset link is incomplete.</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <Link to="/forgot-password" className="block text-sm text-amber-700 dark:text-amber-400 underline">
        Request a new reset link
      </Link>
    </AccountPage>
  );
}
