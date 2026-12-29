import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Navbar from "../../components/Navbar";
import SideRail from "../../components/SideRail";
import emailIcon from "../../assets/Email.png";
import hiddenPassIcon from "../../assets/HiddenPass.png";
import showPassIcon from "../../assets/ShowPass.png";
import { useAuth } from "../../context/AuthContext";
import { login as loginRequest } from "../../lib/api";

export default function Login() {
  const { signin } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [showPassword, setShowPassword] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const response = await loginRequest(
        formData.email.trim(),
        formData.password,
      );
      signin(response);
      navigate("/");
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
        <div className="w-full max-w-md">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 sm:p-8 shadow-sm">
            <div className="mb-8">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 bg-amber-500 rounded-lg flex items-center justify-center">
                  <span className="text-gray-900 font-bold text-lg">S</span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
                  SkillSync
                </h1>
              </div>
              <p className="text-gray-500 dark:text-gray-400 text-sm leading-relaxed">
                Connect with skilled professionals around you. Sign in to
                explore opportunities.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-gray-600 dark:text-gray-400 mb-2 uppercase tracking-wider">
                  Email
                </label>
                <div className="relative">
                  <input
                    type="email"
                    id="login-email"
                    name="email"
                    autoComplete="username"
                    value={formData.email}
                    onChange={handleChange}
                    placeholder="alex@example.com"
                    required
                    className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition duration-300"
                  />
                  <img
                    src={emailIcon}
                    alt=""
                    className="absolute right-3 top-3.5 w-5 h-5 opacity-40 dark:invert dark:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-gray-600 dark:text-gray-400 mb-2 uppercase tracking-wider">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    id="login-password"
                    name="password"
                    autoComplete="current-password"
                    value={formData.password}
                    onChange={handleChange}
                    placeholder="Enter your password"
                    required
                    className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition duration-300"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-3.5 text-gray-400 hover:text-amber-700 transition"
                  >
                    {showPassword ? (
                      <img
                        src={showPassIcon}
                        alt="Hide password"
                        className="w-5 h-5 dark:invert"
                      />
                    ) : (
                      <img
                        src={hiddenPassIcon}
                        alt="Show password"
                        className="w-5 h-5 dark:invert"
                      />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400 text-center">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 mt-6 bg-amber-500 text-gray-900 font-semibold rounded-xl hover:bg-amber-600 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900 transition duration-300 uppercase tracking-wider text-sm disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? "Signing In..." : "Sign In"}
              </button>
            </form>

            {state?.passwordReset === true && (
              <p role="status" className="mt-4 text-sm text-gray-700 dark:text-gray-300">
                Password updated. Sign in with your new password.
              </p>
            )}
            <Link to="/forgot-password" className="mt-4 inline-block text-sm font-semibold text-amber-700 dark:text-amber-400 underline">
              Forgot password?
            </Link>

            <p className="text-center text-gray-500 dark:text-gray-400 mt-6 text-sm">
              New to SkillSync?{" "}
              <a
                href="/signup"
                className="text-amber-700 dark:text-amber-400 font-semibold hover:text-amber-800 dark:hover:text-amber-300 transition"
              >
                Create an account
              </a>
            </p>
          </div>

          <p className="text-center text-gray-400 dark:text-gray-600 text-xs mt-6">
            For your security, sign-in expires after 30 minutes.
          </p>
        </div>
      </div>
    </div>
  );
}
