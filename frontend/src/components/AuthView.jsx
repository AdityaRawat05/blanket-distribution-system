import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function AuthView({ initialMode = "login", onAuthSuccess }) {
  const { login, signup, confirmSignup, resendConfirmationCode, authMode } = useAuth();
  const [mode, setMode] = useState(initialMode); // "login" | "signup" | "confirm"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [requestedRole, setRequestedRole] = useState("volunteer");
  const [organizationName, setOrganizationName] = useState("");
  const [confirmCode, setConfirmCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const minPasswordLength = authMode === "cognito" ? 8 : 6;

  async function handleLogin(e) {
    e.preventDefault();
    setErrorMsg("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      const user = await login({ email: email.trim(), password });
      onAuthSuccess(user);
    } catch (err) {
      if (err?.code === "UserNotConfirmedException") {
        setMode("confirm");
        setInfoMsg("Please verify your email with the 6-digit code sent to your inbox.");
      } else {
        setErrorMsg(err.message || "Email or password is wrong.");
      }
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
        setInfoMsg("Check your email for the 6-digit verification code.");
      } else if (result.user) {
        onAuthSuccess(result.user);
      }
    } catch (err) {
      setErrorMsg(err.message || "Could not create account.");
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

  async function handleResend() {
    setErrorMsg("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      await resendConfirmationCode({ email: email.trim() });
      setInfoMsg("A new verification code was sent to your email.");
    } catch (err) {
      setErrorMsg(err.message || "Could not resend verification code.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="narrow-wrap">
      <section className="card card-lg" aria-label="Account access">
        {mode !== "confirm" ? (
          <div role="tablist" aria-label="Log in or Sign up" className="tabs-bar tabs-bar-card">
            <button
              role="tab"
              type="button"
              aria-selected={mode === "login"}
              className={`tab-item ${mode === "login" ? "active" : ""}`}
              onClick={() => {
                setErrorMsg("");
                setMode("login");
              }}
            >
              Log in
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={mode === "signup"}
              className={`tab-item ${mode === "signup" ? "active" : ""}`}
              onClick={() => {
                setErrorMsg("");
                setMode("signup");
              }}
            >
              Sign up
            </button>
          </div>
        ) : (
          <div className="stack-sm" style={{ gap: "4px" }}>
            <h1 className="t-headline-lg">Verify your email</h1>
            <p className="t-body-md text-muted">
              Enter the verification code sent to <strong>{email}</strong>.
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="banner-inline error" role="alert">
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="banner-inline success" role="status">
            <span>{infoMsg}</span>
          </div>
        )}

        {mode === "login" && (
          <form onSubmit={handleLogin} className="stack-col">
            <label className="field">
              <span className="field-label">Email</span>
              <div className="input-wrap">
                <span className="material-symbols-outlined input-icon-left" aria-hidden="true">
                  mail
                </span>
                <input
                  type="email"
                  className="input-control with-left"
                  placeholder="asha@blanketrun.local"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  required
                />
              </div>
            </label>

            <div className="field">
              <label htmlFor="login-password" className="field-label">
                Password
              </label>
              <div className="input-wrap">
                <span className="material-symbols-outlined input-icon-left" aria-hidden="true">
                  lock
                </span>
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  className="input-control with-left with-right"
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                />
                <button
                  type="button"
                  className="input-toggle-right"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {showPassword ? "visibility_off" : "visibility"}
                  </span>
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              {submitting ? "Logging in..." : "Log in"}
            </button>

            <p className="t-body-md text-muted row-gap-sm" style={{ justifyContent: "center" }}>
              <span>New to Blanket Run?</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setErrorMsg("");
                  setMode("signup");
                }}
              >
                Sign up
              </button>
            </p>
          </form>
        )}

        {mode === "signup" && (
          <form onSubmit={handleSignup} className="stack-col">
            <label className="field">
              <span className="field-label">Name</span>
              <input
                type="text"
                className="input-control"
                placeholder="Your full name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={submitting}
                required
              />
            </label>

            <label className="field">
              <span className="field-label">Email</span>
              <div className="input-wrap">
                <span className="material-symbols-outlined input-icon-left" aria-hidden="true">
                  mail
                </span>
                <input
                  type="email"
                  className="input-control with-left"
                  placeholder="you@example.com"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={submitting}
                  required
                />
              </div>
            </label>

            <div className="field">
              <label htmlFor="signup-password" className="field-label">
                Password
              </label>
              <div className="input-wrap">
                <span className="material-symbols-outlined input-icon-left" aria-hidden="true">
                  lock
                </span>
                <input
                  id="signup-password"
                  type={showPassword ? "text" : "password"}
                  className="input-control with-left with-right"
                  placeholder={`${minPasswordLength} or more characters`}
                  autoComplete="new-password"
                  minLength={minPasswordLength}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                />
                <button
                  type="button"
                  className="input-toggle-right"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {showPassword ? "visibility_off" : "visibility"}
                  </span>
                </button>
              </div>
              <span className="t-body-md text-muted">
                Password needs {minPasswordLength} or more characters.
              </span>
            </div>

            <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
              <legend className="field-label" style={{ marginBottom: "6px" }}>
                I am a…
              </legend>
              <div className="grid-3">
                {[
                  { value: "donor", label: "Donor" },
                  { value: "volunteer", label: "Volunteer" },
                  { value: "shelter", label: "Shelter" },
                ].map((opt) => (
                  <label
                    key={opt.value}
                    className={`radio-tile ${requestedRole === opt.value ? "selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="requestedRole"
                      value={opt.value}
                      checked={requestedRole === opt.value}
                      onChange={(e) => setRequestedRole(e.target.value)}
                      disabled={submitting}
                      className="sr-only"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {requestedRole === "shelter" && (
              <div className="stack-sm">
                <label className="field">
                  <span className="field-label">Organization name</span>
                  <input
                    type="text"
                    className="input-control"
                    placeholder="e.g. Asha Night Shelter (Shivajinagar)"
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    disabled={submitting}
                    required
                  />
                </label>
                <p className="t-body-md text-muted">
                  Shelter accounts are checked by an admin before use.
                </p>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              {submitting ? "Creating account..." : "Create account"}
            </button>

            <p className="t-body-md text-muted row-gap-sm" style={{ justifyContent: "center" }}>
              <span>Already have an account?</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setErrorMsg("");
                  setMode("login");
                }}
              >
                Log in
              </button>
            </p>
          </form>
        )}

        {mode === "confirm" && (
          <form onSubmit={handleConfirm} className="stack-col">
            <label className="field">
              <span className="field-label">Verification code</span>
              <input
                type="text"
                className="input-control"
                placeholder="6-digit code"
                inputMode="numeric"
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
                disabled={submitting}
                required
              />
            </label>
            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              {submitting ? "Verifying..." : "Verify email"}
            </button>
            <div className="row-between">
              <button
                type="button"
                className="link-btn"
                onClick={handleResend}
                disabled={submitting}
              >
                Resend code
              </button>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setErrorMsg("");
                  setMode("login");
                }}
                disabled={submitting}
              >
                Back to Log in
              </button>
            </div>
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
    </div>
  );
}
