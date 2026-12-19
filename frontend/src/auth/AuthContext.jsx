import { createContext, useCallback, useContext, useEffect, useState } from "react";
import * as authService from "./authService";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    setLoading(true);
    try {
      const current = await authService.getCurrentUser();
      setUser(current);
      return current;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (credentials) => {
    const loggedInUser = await authService.login(credentials);
    setUser(loggedInUser);
    return loggedInUser;
  }, []);

  const signup = useCallback(async (details) => {
    const result = await authService.signup(details);
    if (result.user && !result.requiresConfirmation) {
      setUser(result.user);
    }
    return result;
  }, []);

  const logout = useCallback(async () => {
    await authService.logout();
    setUser(null);
  }, []);

  const confirmSignup = useCallback(async (payload) => {
    return authService.confirmSignup(payload);
  }, []);

  const resendConfirmationCode = useCallback(async (payload) => {
    return authService.resendConfirmationCode(payload);
  }, []);

  const value = {
    user,
    role: user?.role || null,
    status: user?.status || null,
    loading,
    isAuthenticated: Boolean(user),
    authMode: authService.getAuthMode(),
    login,
    signup,
    logout,
    confirmSignup,
    resendConfirmationCode,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return ctx;
}
