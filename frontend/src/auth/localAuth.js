/**
 * Development-only local authentication provider.
 * Stores ONLY the short-lived signed dev token in browser storage (never passwords).
 * Selected only when VITE_AUTH_MODE=local. Not used in production Cognito builds.
 */

const TOKEN_KEY = "blanketRunDevToken";
const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

async function authFetch(path, options = {}) {
  if (!API_BASE) {
    throw new Error("VITE_API_URL is not configured.");
  }
  const token = getAccessToken();
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Auth request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function signup({ name, email, password, requestedRole, organizationName }) {
  const data = await authFetch("/auth/signup", {
    method: "POST",
    body: JSON.stringify({
      name,
      email,
      password,
      requestedRole,
      organizationName,
    }),
  });
  if (data.token) {
    localStorage.setItem(TOKEN_KEY, data.token);
  }
  return { user: data.user, requiresConfirmation: false };
}

export async function login({ email, password }) {
  const data = await authFetch("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (data.token) {
    localStorage.setItem(TOKEN_KEY, data.token);
  }
  return data.user;
}

export async function logout() {
  try {
    if (getAccessToken()) {
      await authFetch("/auth/logout", { method: "POST" });
    }
  } catch {
    // Clearing local token still logs the browser out cleanly.
  } finally {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function getCurrentUser() {
  const token = getAccessToken();
  if (!token) return null;
  try {
    const data = await authFetch("/auth/me");
    return data.user || null;
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      localStorage.removeItem(TOKEN_KEY);
    }
    return null;
  }
}

export function getAccessToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export async function refreshSession() {
  return getCurrentUser();
}

export async function confirmSignup() {
  return { confirmed: true };
}

export async function resendConfirmationCode() {
  return { resent: true };
}

export async function resetPassword() {
  throw new Error("Password reset is not enabled in local development mode.");
}
