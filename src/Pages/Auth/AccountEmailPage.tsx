import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import Navbar from "../../components/Navbar";
import SideRail from "../../components/SideRail";
import { requestAccountLink } from "../../lib/api";

export function AccountPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 sm:pl-16">
      <SideRail />
      <Navbar />
      <main className="mx-auto max-w-md px-4 py-8 sm:py-12">
        <div className="space-y-5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-6 text-gray-900 dark:text-white">
          <h1 className="text-xl font-bold">{title}</h1>
          {children}
          <Link to="/login" className="inline-block text-sm font-semibold text-amber-700 dark:text-amber-400 underline">
            Back to sign in
          </Link>
        </div>
      </main>
    </div>
  );
}

export default function AccountEmailPage({ kind, pilotOnly = false }: { kind: "signup" | "reset"; pilotOnly?: boolean }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setStatus("");
    setPending(true);
    try {
      const { message } = await requestAccountLink(kind, email.trim());
      setStatus(`${message} Check your spam folder if it doesn't arrive.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not request an email link. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <AccountPage title={kind === "signup" ? "Verify your email" : "Forgot your password?"}>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {kind === "reset" ? "Enter the email you use to sign in." : pilotOnly
          ? "SkillSync is invite-only. Enter the email address you were invited with."
          : "We'll email you a link to finish creating your account."}
      </p>
      <form className="space-y-3" onSubmit={submit} aria-busy={pending}>
        <label className="block text-sm font-semibold" htmlFor="account-email">Email</label>
        <input id="account-email" type="email" autoComplete="email" required maxLength={254}
          value={email} onChange={(event) => setEmail(event.target.value)}
          className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-transparent px-4 py-2.5" />
        <button type="submit" disabled={pending}
          className="w-full rounded-xl bg-amber-500 px-4 py-2.5 font-semibold text-gray-900 hover:bg-amber-600 disabled:opacity-60">
          {pending ? "Requesting link..." : "Email me a link"}
        </button>
      </form>
      {status && <p role="status" className="text-sm">{status}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </AccountPage>
  );
}
