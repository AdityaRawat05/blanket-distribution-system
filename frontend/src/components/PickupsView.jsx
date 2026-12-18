import { useCallback, useEffect, useState } from "react";
import { deliverBundle, fetchPickups } from "../api";

function formatShortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PickupsView({
  requestsById,
  onRefreshBoard,
  onBanner,
  onGoBoard,
}) {
  const [pickups, setPickups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("active");
  const [expandedId, setExpandedId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loadPickups = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const data = await fetchPickups();
      setPickups(data.pickups || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load your pickups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPickups();
  }, [loadPickups]);

  async function handleDeliver(bundleId) {
    setBusyId(bundleId);
    setErrorMsg("");
    try {
      const res = await deliverBundle(bundleId);
      onBanner("success", res.message || "Marked as delivered!");
      await Promise.all([loadPickups(), onRefreshBoard()]);
    } catch (err) {
      setErrorMsg(err.message || "Could not mark delivered.");
      await loadPickups();
    } finally {
      setBusyId("");
    }
  }

  const activePickups = pickups.filter((p) => p.status === "claimed");
  const completedPickups = pickups.filter((p) => p.status === "delivered");
  const activeItems = activePickups.reduce((sum, p) => sum + Number(p.quantity || 0), 0);

  return (
    <div className="medium-wrap">
      {/* Header */}
      <div className="stack-sm">
        <div className="row-between">
          <button
            type="button"
            className="btn btn-tertiary btn-pill btn-sm"
            onClick={onGoBoard}
          >
            <span className="material-symbols-outlined icon-sm" aria-hidden="true">
              arrow_back
            </span>
            <span>Back to Board</span>
          </button>
          <span className="t-body-md text-muted tabular-nums">
            {activeItems} items active
          </span>
        </div>

        <div className="row-between">
          <div>
            <h1 className="t-headline-lg">My Pickups</h1>
            <p className="t-body-md text-muted">
              Update your delivery runs from pickup to shelter drop-off.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={loadPickups}
            disabled={loading}
            aria-label="Refresh pickups"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              refresh
            </span>
          </button>
        </div>
      </div>

      {/* Summary Counters */}
      <section aria-label="Pickup totals" className="grid-2">
        <div className="card" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div className="t-stat-lg">{activePickups.length}</div>
            <div className="t-body-md text-muted">Active runs</div>
          </div>
          <span
            className="circle-icon-box"
            style={{ background: "var(--status-claimed-bg)", color: "var(--status-claimed-text)" }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              local_shipping
            </span>
          </span>
        </div>

        <div className="card" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <div>
            <div className="t-stat-lg">{completedPickups.length}</div>
            <div className="t-body-md text-muted">Delivered</div>
          </div>
          <span
            className="circle-icon-box"
            style={{ background: "var(--status-delivered-bg)", color: "var(--status-delivered-text)" }}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              task_alt
            </span>
          </span>
        </div>
      </section>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tabs */}
      <div className="stack-col">
        <div role="tablist" aria-label="Filter pickups" className="tabs-bar">
          <button
            role="tab"
            type="button"
            aria-selected={tab === "active"}
            className={`tab-item ${tab === "active" ? "active" : ""}`}
            onClick={() => setTab("active")}
          >
            Active ({activePickups.length})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === "completed"}
            className={`tab-item ${tab === "completed" ? "active" : ""}`}
            onClick={() => setTab("completed")}
          >
            Completed ({completedPickups.length})
          </button>
        </div>

        {loading ? (
          <div className="card empty-card">
            <p className="t-body-md text-muted">Loading your pickups...</p>
          </div>
        ) : tab === "active" ? (
          activePickups.length === 0 ? (
            <div className="card empty-card">
              <span
                className="circle-icon-box"
                style={{
                  width: "48px",
                  height: "48px",
                  background: "var(--status-available-bg)",
                  color: "var(--status-available-text)",
                }}
              >
                <span className="material-symbols-outlined icon-lg" aria-hidden="true">
                  done_all
                </span>
              </span>
              <h2 className="t-headline-md">All caught up</h2>
              <p className="t-body-md text-muted">
                No active pickups right now. Claim a bundle from the Board to start a run.
              </p>
              <button type="button" className="btn btn-primary" onClick={onGoBoard}>
                Find more on Board
              </button>
            </div>
          ) : (
            <div className="stack-col">
              {activePickups.map((item) => {
                const shelter = item.assignedRequestId
                  ? requestsById[item.assignedRequestId]
                  : null;
                const isExpanded = expandedId === item.id;
                const isBlanket = item.itemType === "blanket";

                return (
                  <article key={item.id} className="card">
                    <div className="card-head">
                      <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                        <span className="item-icon-box text-primary-dark">
                          <span className="material-symbols-outlined icon-md" aria-hidden="true">
                            {isBlanket ? "bed" : "checkroom"}
                          </span>
                        </span>
                        <div>
                          <h2 className="t-headline-md tabular-nums">
                            {item.quantity} {item.itemType}
                            {item.quantity === 1 ? "" : "s"}
                          </h2>
                          <span className="t-body-md text-muted">
                            Claimed {formatShortTime(item.lastUpdated)}
                          </span>
                        </div>
                      </div>
                      <span role="status" className="badge badge-claimed">
                        Claimed
                      </span>
                    </div>

                    {/* 3-Step Run Tracker */}
                    <div className="stack-sm" style={{ gap: "4px" }}>
                      <div className="step-bars">
                        <div className="step-bar done" />
                        <div className="step-bar done" />
                        <div className="step-bar" />
                      </div>
                      <div className="grid-3">
                        <span className="t-label-md text-primary-dark">Claimed</span>
                        <span className="t-label-md text-primary-dark" style={{ textAlign: "center" }}>
                          In transit
                        </span>
                        <span className="t-body-md text-muted" style={{ textAlign: "right" }}>
                          Delivered
                        </span>
                      </div>
                    </div>

                    {/* Route Box */}
                    <div className="sub-box">
                      <div className="row-gap-sm">
                        <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                          location_on
                        </span>
                        <span className="t-body-md">From: {item.collectionPoint}</span>
                      </div>
                      <div className="row-gap-sm">
                        <span className="material-symbols-outlined icon-sm text-accent" aria-hidden="true">
                          local_shipping
                        </span>
                        <span className="t-body-md">
                          To: {shelter ? shelter.shelterName : "Assigned shelter"}
                        </span>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="sub-box">
                        <span className="t-label-md">Run details</span>
                        <span className="t-body-md text-muted tabular-nums">
                          Bundle ID: {item.id}
                        </span>
                        <span className="t-body-md text-muted">
                          Last updated: {formatShortTime(item.lastUpdated)}
                        </span>
                      </div>
                    )}

                    <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                      <button
                        type="button"
                        className="btn btn-tertiary btn-sm"
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedId(isExpanded ? "" : item.id)}
                      >
                        <span className="material-symbols-outlined icon-sm" aria-hidden="true">
                          {isExpanded ? "expand_less" : "expand_more"}
                        </span>
                        <span>{isExpanded ? "Hide" : "Details"}</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ flex: 1 }}
                        onClick={() => handleDeliver(item.id)}
                        disabled={busyId === item.id}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">
                          check_circle
                        </span>
                        <span>{busyId === item.id ? "Updating..." : "Mark delivered"}</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : completedPickups.length === 0 ? (
          <div className="card empty-card">
            <p className="t-body-md text-muted">No completed deliveries yet.</p>
          </div>
        ) : (
          <div className="stack-col">
            {completedPickups.map((item) => {
              const shelter = item.assignedRequestId
                ? requestsById[item.assignedRequestId]
                : null;
              const isConfirmed = Boolean(item.deliveryConfirmedAt);
              return (
                <article key={item.id} className="card">
                  <div className="card-head">
                    <div>
                      <h2 className="t-headline-md tabular-nums">
                        {item.quantity} {item.itemType}
                        {item.quantity === 1 ? "" : "s"}
                      </h2>
                      <span className="t-body-md text-muted">
                        {formatShortTime(item.deliveryConfirmedAt || item.lastUpdated)}
                      </span>
                    </div>
                    <span
                      role="status"
                      className={`badge ${isConfirmed ? "badge-received" : "badge-delivered"}`}
                    >
                      {isConfirmed ? "Received" : "Delivered"}
                    </span>
                  </div>
                  <p className="t-body-md text-muted">
                    {item.collectionPoint} → {shelter ? shelter.shelterName : "Assigned shelter"}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
