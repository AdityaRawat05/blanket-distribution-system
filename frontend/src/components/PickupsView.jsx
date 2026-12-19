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
  const [codeInputs, setCodeInputs] = useState({});
  const [cardErrors, setCardErrors] = useState({});
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loadPickups = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setErrorMsg("");
    }
    try {
      const data = await fetchPickups();
      setPickups(data.pickups || []);
    } catch (err) {
      if (!silent) {
        setErrorMsg(err.message || "Could not load your pickups.");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadPickups();
  }, [loadPickups]);

  async function handleConfirmDelivery(e, bundleId) {
    e.preventDefault();
    const rawCode = (codeInputs[bundleId] || "").replace(/\D+/g, "").slice(0, 6);
    if (rawCode.length !== 6) {
      setCardErrors((prev) => ({
        ...prev,
        [bundleId]: "Enter the 6-digit handover code shown by the shelter.",
      }));
      return;
    }

    setBusyId(bundleId);
    setCardErrors((prev) => ({ ...prev, [bundleId]: "" }));
    setErrorMsg("");
    try {
      const res = await deliverBundle(bundleId, { code: rawCode });
      setCodeInputs((prev) => ({ ...prev, [bundleId]: "" }));
      if (res.bundle) {
        setPickups((prev) => prev.map((p) => (p.id === bundleId ? res.bundle : p)));
      }
      onBanner("success", res.message || "Delivery complete. Thank you!");
      await Promise.all([loadPickups({ silent: true }), onRefreshBoard()]);
    } catch (err) {
      setCardErrors((prev) => ({
        ...prev,
        [bundleId]: err.message || "Could not verify handover code.",
      }));
      await loadPickups({ silent: true });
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
              Ask the shelter for their 6-digit handover code at drop-off to confirm delivery.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => loadPickups()}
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
        <div
          className="card"
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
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

        <div
          className="card"
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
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
            Done ({completedPickups.length})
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
                const codeVal = codeInputs[item.id] || "";
                const cardErr = cardErrors[item.id] || "";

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
                        <span
                          className="t-label-md text-primary-dark"
                          style={{ textAlign: "center" }}
                        >
                          At shelter
                        </span>
                        <span className="t-body-md text-muted" style={{ textAlign: "right" }}>
                          Verified
                        </span>
                      </div>
                    </div>

                    {/* Route Box */}
                    <div className="sub-box">
                      <div className="row-gap-sm">
                        <span
                          className="material-symbols-outlined icon-sm text-muted"
                          aria-hidden="true"
                        >
                          location_on
                        </span>
                        <span className="t-body-md">From: {item.collectionPoint}</span>
                      </div>
                      <div className="row-gap-sm">
                        <span
                          className="material-symbols-outlined icon-sm text-accent"
                          aria-hidden="true"
                        >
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
                          {item.hasActiveCode
                            ? `Active code issued (${item.attemptsRemaining} tries remaining)`
                            : "Waiting for shelter to generate handover code"}
                        </span>
                      </div>
                    )}

                    {/* Handover Verification Checklist */}
                    <form
                      onSubmit={(e) => handleConfirmDelivery(e, item.id)}
                      className="sub-box"
                      style={{ gap: "10px" }}
                    >
                      <div className="row-gap-sm">
                        <span
                          className="material-symbols-outlined icon-sm text-primary-dark"
                          aria-hidden="true"
                        >
                          pin
                        </span>
                        <span className="t-label-md">
                          Ask the shelter for the 6-digit handover code
                        </span>
                      </div>

                      <div className="field">
                        <label htmlFor={`otp-${item.id}`} className="sr-only">
                          6-digit handover code
                        </label>
                        <input
                          id={`otp-${item.id}`}
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          placeholder="000000"
                          className="input-control t-stat-md tabular-nums"
                          style={{ textAlign: "center", letterSpacing: "0.35em" }}
                          value={codeVal}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D+/g, "").slice(0, 6);
                            setCodeInputs((prev) => ({ ...prev, [item.id]: digits }));
                          }}
                          disabled={busyId === item.id}
                        />
                      </div>

                      {cardErr && (
                        <div className="banner-inline error" role="alert">
                          <span>{cardErr}</span>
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
                          type="submit"
                          className="btn btn-primary"
                          style={{ flex: 1 }}
                          disabled={busyId === item.id}
                        >
                          <span className="material-symbols-outlined" aria-hidden="true">
                            verified
                          </span>
                          <span>{busyId === item.id ? "Verifying..." : "Confirm delivery"}</span>
                        </button>
                      </div>
                    </form>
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
                        {formatShortTime(item.deliveredAt || item.deliveryConfirmedAt || item.lastUpdated)}
                      </span>
                    </div>
                    <span
                      role="status"
                      className={`badge ${isConfirmed ? "badge-received" : "badge-delivered"}`}
                    >
                      {isConfirmed ? "Delivered & confirmed" : "Delivered"}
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
