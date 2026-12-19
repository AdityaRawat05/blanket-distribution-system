/**
 * Common auth interface.
 * Uses import.meta.env.VITE_AUTH_MODE at build time so Vite/Rollup tree-shakes
 * localAuth.js completely out of production cognito builds.
 */

const AUTH_MODE = (import.meta.env.VITE_AUTH_MODE || "local").toLowerCase();

function loadProvider() {
  return import.meta.env.VITE_AUTH_MODE === "cognito"
    ? import("./cognitoAuth.js")
    : import("./localAuth.js");
}

export function getAuthMode() {
  return AUTH_MODE;
}

export async function signup(...args) {
  return (await loadProvider()).signup(...args);
}

export async function login(...args) {
  return (await loadProvider()).login(...args);
}

export async function logout(...args) {
  return (await loadProvider()).logout(...args);
}

export async function getCurrentUser(...args) {
  return (await loadProvider()).getCurrentUser(...args);
}

export async function getAccessToken(...args) {
  return (await loadProvider()).getAccessToken(...args);
}

export async function refreshSession(...args) {
  return (await loadProvider()).refreshSession(...args);
}

export async function confirmSignup(...args) {
  return (await loadProvider()).confirmSignup(...args);
}

export async function resendConfirmationCode(...args) {
  const provider = await loadProvider();
  if (typeof provider.resendConfirmationCode === "function") {
    return provider.resendConfirmationCode(...args);
  }
  return { resent: true };
}

export async function resetPassword(...args) {
  return (await loadProvider()).resetPassword(...args);
}
