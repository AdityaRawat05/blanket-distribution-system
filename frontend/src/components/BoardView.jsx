import { useState } from "react";
import { useAuth } from "../auth/AuthContext";

function formatTimestamp(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function BoardView({ bundles, requests, requestsById, onStartClaim }) {
  const { role, status } = useAuth();
  const [statusFilter, setStatusFilter] = useState("all");
  const [itemFilter, setItemFilter] = useState("all");

  const canClaim = role === "volunteer" && status === "approved";

  const filteredBundles = bundles.filter((b) => {
    const matchStatus = statusFilter === "all" || b.status === statusFilter;
    const matchItem = itemFilter === "all" || b.itemType === itemFilter;
    return matchStatus && matchItem;
  });

  const openRequests = requests.filter((r) => r.status === "open");
  const availableCount = bundles.filter((b) => b.status === "available").length;
  const claimedCount = bundles.filter((b) => b.status === "claimed").length;

  return (
    <div className="board-grid">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Collection Points</h2>
            <p className="muted">
              {availableCount} available · {claimedCount} in transit
            </p>
          </div>
          <div className="filter-row">
            {["all", "available", "claimed", "delivered"].map((st) => (
              <button
                key={st}
                type="button"
                className={`pill-btn ${statusFilter === st ? "active" : ""}`}
                onClick={() => setStatusFilter(st)}
              >
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-row item-filter-row">
          {["all", "blanket", "jacket"].map((kind) => (
            <button
              key={kind}
              type="button"
              className={`pill-btn subtle ${itemFilter === kind ? "active" : ""}`}
              onClick={() => setItemFilter(kind)}
            >
              {kind === "all" ? "All items" : `${kind.charAt(0).toUpperCase() + kind.slice(1)}s`}
            </button>
          ))}
        </div>

        {filteredBundles.length === 0 ? (
          <p className="empty-state">No bundles match this filter right now.</p>
        ) : (
          <div className="card-list">
            {filteredBundles.map((bundle) => {
              const assignedReq = bundle.assignedRequestId
                ? requestsById[bundle.assignedRequestId]
                : null;
              const hasMatchingOpenRequest = openRequests.some(
                (r) => r.itemType === bundle.itemType && r.quantityNeeded > 0
              );

              return (
                <article key={bundle.id} className="item-card">
                  <div className="card-top">
                    <div>
                      <h3>{bundle.collectionPoint}</h3>
                      <p className="item-meta">
                        <strong>{bundle.quantity}</strong> {bundle.itemType}
                        {bundle.quantity === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className={`badge badge-${bundle.status}`}>
                      {bundle.status}
                    </span>
                  </div>

                  {assignedReq && (
                    <p className="assigned-note">
                      Assigned to: <strong>{assignedReq.shelterName}</strong>
                    </p>
                  )}

                  <div className="card-bottom">
                    <span className="timestamp">
                      Updated {formatTimestamp(bundle.lastUpdated)}
                    </span>
                    {canClaim && bundle.status === "available" && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onStartClaim(bundle)}
                      >
                        {hasMatchingOpenRequest ? "Claim Bundle" : "Claim (Check Needs)"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Shelter Needs</h2>
            <p className="muted">{openRequests.length} open requests</p>
          </div>
        </div>

        {requests.length === 0 ? (
          <p className="empty-state">No shelter requests posted yet.</p>
        ) : (
          <div className="card-list">
            {requests.map((req) => (
              <article key={req.id} className="item-card">
                <div className="card-top">
                  <div>
                    <h3>{req.shelterName}</h3>
                    <p className="item-meta">
                      Needs <strong>{req.quantityNeeded}</strong> {req.itemType}
                      {req.quantityNeeded === 1 ? "" : "s"}
                    </p>
                  </div>
                  <span className={`badge badge-${req.status}`}>{req.status}</span>
                </div>
                <div className="card-bottom">
                  <span className="timestamp">
                    Updated {formatTimestamp(req.lastUpdated)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
