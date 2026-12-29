import { createContext, useContext } from "react";
import type { ApiUser, AuthResponse, UserRole } from "../lib/api";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  token: string;
  expiresAt: number;
  phone: string | null;
  bio: string | null;
  category: string | null;
  pricePerHour: number | null;
  skills: string[] | null;
  location: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  signin: (response: AuthResponse) => void;
  updateUser: (apiUser: ApiUser) => void;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
