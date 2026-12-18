import { useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function AuthView({ initialMode = "login", onAuthSuccess }) {
  const { login, signup, confirmSignup, authMode } = useAuth();
  const [mode, setMode] = useState(initialMode); // "login" | "signup" | "confirm"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [requestedRole, setRequestedRole] = useState("volunteer");
  const [organizationName, setOrganizationName] = useState("");
  const [confirmCode, setConfirmCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  async function handleLogin(e) {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const user = await login({ email: email.trim(), password });
      onAuthSuccess(user);
    } catch (err) {
      setErrorMsg(err.message || "Could not log in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignup(e) {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const result = await signup({
        name: name.trim(),
        email: email.trim(),
        password,
        requestedRole,
        organizationName: requestedRole === "shelter" ? organizationName.trim() : undefined,
      });
      if (result.requiresConfirmation) {
        setMode("confirm");
        setInfoMsg("Check your email for the verification code, then confirm below.");
      } else if (result.user) {
        onAuthSuccess(result.user);
      }
    } catch (err) {
      setErrorMsg(err.message || "Could not complete signup.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirm(e) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      await confirmSignup({ email: email.trim(), code: confirmCode.trim() });
      setMode("login");
      setInfoMsg("Email verified! Please log in with your password.");
    } catch (err) {
      setErrorMsg(err.message || "Verification failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel narrow-panel">
      <div className="panel-header">
        <div>
          <h2>
            {mode === "login"
              ? "Log In to Blanket Run"
              : mode === "signup"
              ? "Create an Account"
              : "Verify Your Email"}
          </h2>
          <p className="muted">
            {mode === "login"
              ? "Sign in with your donor, volunteer, shelter, or coordinator account."
              : mode === "signup"
              ? "Shelters require admin approval before posting needs."
              : "Enter the verification code sent to your email."}
          </p>
        </div>
        <div className="filter-row">
          <button
            type="button"
            className={`pill-btn ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setErrorMsg("");
              setMode("login");
            }}
          >
            Log In
          </button>
          <button
            type="button"
            className={`pill-btn ${mode === "signup" ? "active" : ""}`}
            onClick={() => {
              setErrorMsg("");
              setMode("signup");
            }}
          >
            Sign Up
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="alert alert-success" role="status">
          {infoMsg}
        </div>
      )}

      {mode === "login" && (
        <form onSubmit={handleLogin} className="stack-form">
          <label>
            <span>Email</span>
            <input
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
          <label>
            <span>Password</span>
            <input
              type="password"
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Logging in..." : "Log In"}
          </button>
        </form>
      )}

      {mode === "signup" && (
        <form onSubmit={handleSignup} className="stack-form">
          <label>
            <span>Full name</span>
            <input
              type="text"
              placeholder="e.g. Aarav Patel"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              required
            />
          </label>

          <label>
            <span>Email</span>
            <input
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={submitting}
              required
            />
          </label>

          <label>
            <span>Password (min {authMode === "cognito" ? 8 : 6} characters)</span>
            <input
              type="password"
              minLength={authMode === "cognito" ? 8 : 6}
              placeholder="Create a password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              required
            />
          </label>

          <label>
            <span>I am signing up as</span>
            <select
              value={requestedRole}
              onChange={(e) => setRequestedRole(e.target.value)}
              disabled={submitting}
            >
              <option value="volunteer">Volunteer (auto-approved)</option>
              <option value="donor">Donor (auto-approved)</option>
              <option value="shelter">Shelter Staff (requires admin approval)</option>
            </select>
          </label>

          {requestedRole === "shelter" && (
            <label>
              <span>Shelter organization name & area</span>
              <input
                type="text"
                placeholder="e.g. Asha Night Shelter (Shivajinagar)"
                value={organizationName}
                onChange={(e) => setOrganizationName(e.target.value)}
                disabled={submitting}
                required
              />
            </label>
          )}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Creating account..." : "Create Account"}
          </button>
        </form>
      )}

      {mode === "confirm" && (
        <form onSubmit={handleConfirm} className="stack-form">
          <label>
            <span>Verification code</span>
            <input
              type="text"
              placeholder="6-digit code"
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Verifying..." : "Verify Email"}
          </button>
        </form>
      )}

      {authMode === "local" && mode === "login" && (
        <div className="dev-hint-box">
          <strong>Local Dev Demo Accounts</strong> (password: <code>Blanket123!</code>):
          <ul>
            <li>
              <code>volunteer@blanketrun.local</code> (Volunteer)
            </li>
            <li>
              <code>donor@blanketrun.local</code> (Donor)
            </li>
            <li>
              <code>asha@blanketrun.local</code> (Approved Shelter)
            </li>
            <li>
              <code>pending@blanketrun.local</code> (Pending Shelter)
            </li>
            <li>
              <code>admin@blanketrun.local</code> (Admin)
            </li>
          </ul>
        </div>
      )}
    </section>
  );
}
