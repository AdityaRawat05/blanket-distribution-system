import { useCallback, useEffect, useState } from "react";
import { fetchPublicActivity } from "../api";

export default function PublicActivityView({ isAuthenticated, onGoLogin, onGoSignup }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetchPublicActivity();
      setData(res);
    } catch (err) {
      setErrorMsg(err.message || "Could not load public activity.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const summary = data?.summary || {};
  const points = data?.collectionPoints || [];

  return (
    <div className="stack-sections">
      <section className="panel hero-panel">
        <div className="panel-header">
          <div>
            <h2>Winter Relief Impact (Public Summary)</h2>
            <p className="muted">
              Aggregate collection and distribution progress. Sign in to donate, claim pickups, or
              post shelter needs.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadActivity}
            disabled={loading}
          >
            {loading ? "Loading..." : "Refresh Stats"}
          </button>
        </div>

        {!isAuthenticated && (
          <div className="cta-row">
            <button type="button" className="btn btn-primary" onClick={onGoLogin}>
              Log In
            </button>
            <button type="button" className="btn btn-secondary" onClick={onGoSignup}>
              Sign Up as Donor, Volunteer, or Shelter
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        {loading && !data ? (
          <p className="empty-state">Loading public stats...</p>
        ) : (
          <div className="stats-grid">
            <div className="stat-card">
              <span className="stat-value">{summary.availableUnits ?? 0}</span>
              <span className="stat-label">Items ready for pickup</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{summary.claimedUnits ?? 0}</span>
              <span className="stat-label">Items in transit</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{summary.deliveredUnits ?? 0}</span>
              <span className="stat-label">Items delivered</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{summary.sheltersServed ?? 0}</span>
              <span className="stat-label">Shelter deliveries completed</span>
            </div>
            <div className="stat-card">
              <span className="stat-value">{summary.openRequests ?? 0}</span>
              <span className="stat-label">Open shelter requests</span>
            </div>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Public Collection Points</h2>
            <p className="muted">Available donations waiting at drop-off locations</p>
          </div>
        </div>

        {points.length === 0 ? (
          <p className="empty-state">No available stock at public collection points right now.</p>
        ) : (
          <div className="card-list">
            {points.map((pt) => (
              <article key={pt.collectionPoint} className="item-card">
                <div className="card-top">
                  <div>
                    <h3>{pt.collectionPoint}</h3>
                    <p className="item-meta">
                      <strong>{pt.availableBlankets}</strong> blankets ·{" "}
                      <strong>{pt.availableJackets}</strong> jackets available
                    </p>
                  </div>
                  <span className="badge badge-available">open drop-off</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
