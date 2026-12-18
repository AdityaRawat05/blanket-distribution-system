import { useAuth } from "./AuthContext";

export default function ProtectedRoute({ children, fallback = null }) {
  const { isAuthenticated, loading } = useAuth();

  if (loading) {
    return <p className="empty-state">Checking your session...</p>;
  }

  if (!isAuthenticated) {
    return (
      fallback || (
        <div className="alert alert-error">Please log in to view this page.</div>
      )
    );
  }

  return children;
}
