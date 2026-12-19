/**
 * Amazon Cognito User Pool authentication provider (amazon-cognito-identity-js v10).
 * Enabled ONLY when VITE_AUTH_MODE=cognito.
 * Always sends the Cognito ID token as Bearer token (matches API Gateway JWT audience
 * and supplies verified sub, email, and cognito:groups claims).
 */

import { createCognitoAuth } from "amazon-cognito-identity-js";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");
const ALLOWED_SIGNUP_ROLES = new Set(["donor", "volunteer", "shelter"]);

let cognitoClient = null;
let cognitoClientKey = "";

function getAuthClient() {
  const userPoolId = (import.meta.env.VITE_COGNITO_USER_POOL_ID || "").trim();
  const clientId = (import.meta.env.VITE_COGNITO_CLIENT_ID || "").trim();
  if (!userPoolId || !clientId) {
    throw new Error("Cognito environment variables (User Pool ID / Client ID) are not configured.");
  }
  const key = `${userPoolId}:${clientId}`;
  if (!cognitoClient || cognitoClientKey !== key) {
    cognitoClient = createCognitoAuth({
      userPoolId,
      clientId,
    });
    cognitoClientKey = key;
  }
  return cognitoClient;
}

function mapCognitoError(err, fallbackMessage) {
  const error = new Error(err?.message || fallbackMessage);
  error.code = err?.name || err?.code || "";
  return error;
}

async function fetchBackendProfile(idToken) {
  if (!API_BASE) {
    throw new Error("VITE_API_URL is not configured.");
  }
  const res = await fetch(`${API_BASE}/auth/me`, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Could not load profile (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data.user || null;
}

export async function signup({ name, email, password, requestedRole, organizationName }) {
  const normalizedRole = String(requestedRole || "").trim().toLowerCase();
  if (!ALLOWED_SIGNUP_ROLES.has(normalizedRole)) {
    throw new Error("Requested role must be 'donor', 'volunteer', or 'shelter'.");
  }
  if (normalizedRole === "shelter" && !String(organizationName || "").trim()) {
    throw new Error("Shelter organization name is required.");
  }

  const normalizedEmail = email.trim().toLowerCase();
  const userAttributes = {
    email: normalizedEmail,
    name: name.trim(),
    "custom:requestedRole": normalizedRole,
  };
  if (normalizedRole === "shelter") {
    userAttributes["custom:organizationName"] = organizationName.trim();
  }

  const auth = getAuthClient();
  let result;
  try {
    result = await auth.signUp({
      username: normalizedEmail,
      password,
      options: {
        userAttributes,
      },
    });
  } catch (err) {
    throw mapCognitoError(err, "Could not create account.");
  }

  return {
    user: null,
    requiresConfirmation:
      !result.isSignUpComplete || result.nextStep?.signUpStep === "CONFIRM_SIGN_UP",
  };
}

export async function confirmSignup({ email, code }) {
  const auth = getAuthClient();
  try {
    await auth.confirmSignUp({
      username: email.trim().toLowerCase(),
      confirmationCode: code.trim(),
    });
  } catch (err) {
    throw mapCognitoError(err, "Verification failed.");
  }
  return { confirmed: true };
}

export async function resendConfirmationCode({ email }) {
  const auth = getAuthClient();
  try {
    await auth.resendSignUpCode({
      username: email.trim().toLowerCase(),
    });
  } catch (err) {
    throw mapCognitoError(err, "Could not resend verification code.");
  }
  return { resent: true };
}

export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const auth = getAuthClient();

  let signInResult;
  try {
    signInResult = await auth.signIn({
      username: normalizedEmail,
      password,
      options: { authFlowType: "USER_SRP_AUTH" },
    });
  } catch (err) {
    if (err?.name === "UserAlreadyAuthenticatedException") {
      await auth.signOut().catch(() => {});
      try {
        signInResult = await auth.signIn({
          username: normalizedEmail,
          password,
          options: { authFlowType: "USER_SRP_AUTH" },
        });
      } catch (retryErr) {
        throw mapCognitoError(retryErr, "Email or password is wrong.");
      }
    } else {
      throw mapCognitoError(err, "Email or password is wrong.");
    }
  }

  if (!signInResult.isSignedIn) {
    const step = signInResult.nextStep?.signInStep;
    if (step === "CONFIRM_SIGN_UP") {
      const err = new Error("User is not confirmed.");
      err.code = "UserNotConfirmedException";
      throw err;
    }
    if (step === "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED") {
      throw new Error("A password change is required for this account. Ask an admin to reset it.");
    }
    throw new Error(`Additional verification required (${step || "unknown step"}).`);
  }

  const session = await auth.fetchAuthSession();
  const idToken = session.tokens?.idToken?.toString() || "";
  if (!idToken) {
    throw new Error("Cognito did not return an ID token.");
  }
  return fetchBackendProfile(idToken);
}

export async function logout() {
  try {
    await getAuthClient().signOut();
  } catch {
    // Ignore cleanup errors during sign-out
  }
}

export async function getAccessToken() {
  try {
    const session = await getAuthClient().fetchAuthSession();
    return session.tokens?.idToken?.toString() || "";
  } catch {
    return "";
  }
}

export async function getCurrentUser() {
  const token = await getAccessToken();
  if (!token) return null;
  try {
    return await fetchBackendProfile(token);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      await logout();
    }
    return null;
  }
}

export async function refreshSession() {
  try {
    const session = await getAuthClient().fetchAuthSession({ forceRefresh: true });
    const token = session.tokens?.idToken?.toString() || "";
    if (!token) return null;
    return await fetchBackendProfile(token);
  } catch {
    return null;
  }
}

export async function resetPassword() {
  throw new Error("Password reset UI is not enabled yet.");
}
