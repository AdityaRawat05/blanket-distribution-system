import * as cognitoAuth from "./cognitoAuth";
import * as localAuth from "./localAuth";

const AUTH_MODE = (import.meta.env.VITE_AUTH_MODE || "local").toLowerCase();
const provider = AUTH_MODE === "cognito" ? cognitoAuth : localAuth;

export function getAuthMode() {
  return AUTH_MODE;
}

export const signup = (...args) => provider.signup(...args);
export const login = (...args) => provider.login(...args);
export const logout = (...args) => provider.logout(...args);
export const getCurrentUser = (...args) => provider.getCurrentUser(...args);
export const getAccessToken = (...args) => provider.getAccessToken(...args);
export const refreshSession = (...args) => provider.refreshSession(...args);
export const confirmSignup = (...args) => provider.confirmSignup(...args);
export const resetPassword = (...args) => provider.resetPassword(...args);
