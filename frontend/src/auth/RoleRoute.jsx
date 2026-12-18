import { useAuth } from "./AuthContext";

export default function RoleRoute({
  allowedRoles,
  requireApproved = true,
  children,
  fallback = null,
}) {
  const { user, role, status, loading } = useAuth();

  if (loading) {
    return <p className="empty-state">Checking permissions...</p>;
  }

  if (!user) {
    return (
      fallback || (
        <div className="alert alert-error">Please log in to access this page.</div>
      )
    );
  }

  if (requireApproved && status === "pending") {
    return (
      <div className="panel narrow-panel">
        <h2>Approval Pending</h2>
        <p className="muted" style={{ marginTop: "0.5rem" }}>
          Your account is waiting for admin approval.
        </p>
      </div>
    );
  }

  if (requireApproved && status !== "approved") {
    return (
      <div className="alert alert-error">
        Your account status is "{status}" and cannot access this feature.
      </div>
    );
  }

  if (allowedRoles && !allowedRoles.includes(role)) {
    return (
      fallback || (
        <div className="alert alert-error">
          You do not have permission to view this section.
        </div>
      )
    );
  }

  return children;
}
