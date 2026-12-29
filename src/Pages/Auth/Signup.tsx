import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Navbar from "../../components/Navbar";
import SideRail from "../../components/SideRail";
import SkillsEditor from "../../components/SkillsEditor";
import { useAuth } from "../../context/AuthContext";
import { getAuthOptions, signup as signupRequest } from "../../lib/api";
import { CATEGORIES, type CategoryKey } from "../../data/categories";
import AccountEmailPage, { AccountPage } from "./AccountEmailPage";

type UserRole = "customer" | "freelancer";

export default function Signup() {
  const { hash } = useLocation();
  const [options, setOptions] = useState<Awaited<ReturnType<typeof getAuthOptions>>>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getAuthOptions().then((result) => {
      if (active) setOptions(result);
    }).catch((error: unknown) => {
      if (active) setError(error instanceof Error ? error.message : "Could not load sign-up. Reload to try again.");
    });
    return () => { active = false; };
  }, []);

  if (!options) return (
    <AccountPage title="Create an account">
      {error ? <p role="alert">{error}</p> : <p role="status">Loading sign-up options...</p>}
    </AccountPage>
  );
  if (!options.emailLinks) {
    if (!options.pilotOnly) return <SignupForm />;
    return (
      <AccountPage title="Pilot signup is closed">
        <p>SkillSync is not accepting new pilot accounts yet.</p>
      </AccountPage>
    );
  }

  const params = new URLSearchParams(hash.slice(1));
  const token = params.get("token");
  const email = params.get("email");
  if (!token || !email || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return <AccountEmailPage kind="signup" pilotOnly={options.pilotOnly} />;
  }
  return <SignupForm key={token} verification={{ email, token }} />;
}

function SignupForm({ verification }: { verification?: { email: string; token: string } }) {
  const { signin } = useAuth();
  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    name: "",
    email: verification?.email ?? "",
    password: "",
    mobile_number: "",
    role: "customer" as UserRole,
    occupation: "tutoring" as CategoryKey,
    occupation_other: "",
    location: "",
    price_per_hour: "",
    bio: "",
  });
  const [skills, setSkills] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleRoleChange = (role: UserRole) => {
    setFormData((prev) => ({
      ...prev,
      role,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (formData.role === "freelancer" && skills.length === 0) {
      setError("Add at least one skill");
      return;
    }

    setSubmitting(true);

    const category =
      formData.role === "freelancer"
        ? formData.occupation === "other"
          ? formData.occupation_other
          : formData.occupation
        : undefined;

    try {
      const response = await signupRequest({
        email: formData.email.trim(),
        verificationToken: verification?.token,
        password: formData.password,
        fullName: formData.name,
        role: formData.role,
        phone: formData.mobile_number,
        bio:
          formData.role === "freelancer"
            ? formData.bio || undefined
            : undefined,
        category,
        pricePerHour:
          formData.role === "freelancer" && formData.price_per_hour
            ? Number(formData.price_per_hour)
            : undefined,
        skills: formData.role === "freelancer" ? skills : undefined,
        location:
          formData.role === "freelancer" ? formData.location : undefined,
      });
      signin(response);
      navigate("/", { replace: Boolean(verification) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 sm:pl-16 transition-colors">
      <SideRail />
      <Navbar />

      <div className="flex items-center justify-center py-8 px-4 sm:py-12">
        <div className="w-full max-w-md bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-8">
            <div className="w-10 h-10 bg-amber-500 rounded-lg flex items-center justify-center">
              <span className="text-gray-900 font-bold text-lg">S</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
              SkillSync
            </h1>
          </div>
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">
              I am a...
            </label>
            <div className="flex gap-4">
              <button
                type="button"
                onClick={() => handleRoleChange("customer")}
                className={`flex-1 py-2 px-4 rounded-xl font-medium transition ${
                  formData.role === "customer"
                    ? "bg-amber-500 text-gray-900"
                    : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700"
                }`}
              >
                Customer
              </button>
              <button
                type="button"
                onClick={() => handleRoleChange("freelancer")}
                className={`flex-1 py-2 px-4 rounded-xl font-medium transition ${
                  formData.role === "freelancer"
                    ? "bg-amber-500 text-gray-900"
                    : "bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700"
                }`}
              >
                Freelancer
              </button>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="signup-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Full Name
              </label>
              <input
                type="text"
                id="signup-name"
                autoComplete="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="John Doe"
                required
                className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
              />
            </div>

            <div>
              <label htmlFor="signup-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Email
              </label>
              <input
                type="email"
                id="signup-email"
                autoComplete="username"
                readOnly={Boolean(verification)}
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="you@example.com"
                required
                className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
              />
            </div>

            <div>
              <label htmlFor="signup-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Password
              </label>
              <input
                type="password"
                id="signup-password"
                name="password"
                autoComplete="new-password"
                value={formData.password}
                onChange={handleChange}
                minLength={15}
                aria-describedby="signup-password-help"
                required
                className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
              />
              <p id="signup-password-help" className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                Use at least 15 characters. A passphrase works well.
              </p>
            </div>

            <div>
              <label htmlFor="signup-phone" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Mobile Number
              </label>
              <input
                type="tel"
                id="signup-phone"
                autoComplete="tel"
                name="mobile_number"
                value={formData.mobile_number}
                onChange={handleChange}
                placeholder="+46 70 123 45 67"
                required
                className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
              />
            </div>

            {formData.role === "freelancer" && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Occupation / Service Type
                </label>
                <div className="flex items-center gap-3">
                  <select
                    name="occupation"
                    value={formData.occupation}
                    onChange={handleChange}
                    className="flex-1 px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
                  >
                    {CATEGORIES.map((category) => (
                      <option key={category.key} value={category.key}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                  <img
                    src={
                      CATEGORIES.find((c) => c.key === formData.occupation)
                        ?.image
                    }
                    alt=""
                    className="w-11 h-11 shrink-0 object-contain rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-1.5"
                  />
                </div>
              </div>
            )}

            {formData.role === "freelancer" &&
              formData.occupation === "other" && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Specify your occupation
                  </label>
                  <input
                    type="text"
                    name="occupation_other"
                    value={formData.occupation_other}
                    onChange={handleChange}
                    placeholder="e.g. Graphic Design"
                    required
                    className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
                  />
                </div>
              )}

            {formData.role === "freelancer" && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Location
                </label>
                <input
                  type="text"
                  name="location"
                  value={formData.location}
                  onChange={handleChange}
                  placeholder="e.g. Södermalm"
                  required
                  className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
                />
              </div>
            )}

            {formData.role === "freelancer" && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Price per Hour (SEK)
                </label>
                <input
                  type="number"
                  name="price_per_hour"
                  value={formData.price_per_hour}
                  onChange={handleChange}
                  placeholder="35"
                  required
                  className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
                />
              </div>
            )}

            {formData.role === "freelancer" && (
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Bio
                </label>
                <textarea
                  name="bio"
                  value={formData.bio}
                  onChange={handleChange}
                  placeholder="Tell customers about yourself..."
                  required
                  rows={3}
                  className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
                />
              </div>
            )}

            {formData.role === "freelancer" && (
              <SkillsEditor skills={skills} onChange={setSkills} />
            )}

            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400 text-center">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full bg-amber-500 text-gray-900 py-2.5 rounded-xl font-medium hover:bg-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900 transition disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? "Creating Account..." : "Create Account"}
            </button>
          </form>

          {verification && (
            <Link to="/signup" replace className="mt-4 inline-block text-sm text-amber-700 dark:text-amber-400 underline">
              Request a new sign-up link
            </Link>
          )}
          <p className="text-center text-gray-500 dark:text-gray-400 mt-6 text-sm">
            Already have an account?{" "}
            <a
              href="/login"
              className="text-amber-700 dark:text-amber-400 font-semibold hover:text-amber-800 dark:hover:text-amber-300 transition"
            >
              Sign in
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
