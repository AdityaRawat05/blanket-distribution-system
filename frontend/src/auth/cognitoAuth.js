/**
 * Amazon Cognito authentication provider (enabled when VITE_AUTH_MODE=cognito).
 * Implemented in Step 12 before production AWS deployment.
 */

function notConfigured() {
  throw new Error("Cognito auth provider is not configured in this build yet.");
}

export async function signup() {
  notConfigured();
}

export async function login() {
  notConfigured();
}

export async function logout() {
  notConfigured();
}

export async function getCurrentUser() {
  return null;
}

export function getAccessToken() {
  return "";
}

export async function refreshSession() {
  return null;
}

export async function confirmSignup() {
  notConfigured();
}

export async function resetPassword() {
  notConfigured();
}
