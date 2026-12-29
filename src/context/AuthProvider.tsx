import { useEffect, useState, type ReactNode } from "react";
import { resolveAssetUrl, type ApiUser } from "../lib/api";
import { AuthContext, type AuthUser } from "./AuthContext";

function toAuthUser(apiUser: ApiUser, token: string, expiresAt: number): AuthUser {
  return {
    id: apiUser.id,
    name: apiUser.fullName,
    email: apiUser.email,
    role: apiUser.role,
    avatar: resolveAssetUrl(apiUser.avatarUrl) ?? "",
    token,
    expiresAt,
    phone: apiUser.phone,
    bio: apiUser.bio,
    category: apiUser.category,
    pricePerHour: apiUser.pricePerHour,
    skills: apiUser.skills,
    location: apiUser.location,
  };
}

const STORAGE_KEY = "authUser";

function getInitialUser(): AuthUser | null {
  const stored = sessionStorage.getItem(STORAGE_KEY);
  if (!stored) return null;
  try {
    const user = JSON.parse(stored) as AuthUser | null;
    return user &&
      typeof user.token === "string" &&
      Number.isFinite(user.expiresAt) &&
      user.expiresAt > Date.now()
      ? user
      : null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    console.warn("Discarding an invalid saved session.");
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(getInitialUser);

  useEffect(() => {
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  useEffect(() => {
    if (user) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(STORAGE_KEY);
  }, [user]);

  const expiresAt = user?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const expire = () => {
      if (Date.now() >= expiresAt) {
        setUser((current) => (current?.expiresAt === expiresAt ? null : current));
      }
    };
    const timeout = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    window.addEventListener("focus", expire);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("focus", expire);
    };
  }, [expiresAt]);

  const updateUser = (apiUser: ApiUser) => {
    setUser((prev) => (prev ? toAuthUser(apiUser, prev.token, prev.expiresAt) : prev));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        signin: ({ user, accessToken, expiresAt }) =>
          setUser(toAuthUser(user, accessToken, expiresAt)),
        updateUser,
        logout: () => setUser(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
