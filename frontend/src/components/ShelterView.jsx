import { useCallback, useEffect, useRef, useState } from "react";
import {
  addRequest,
  confirmReceipt,
  fetchDeliveries,
  generateHandoverCode,
  updateRequest,
} from "../api";
import { useAuth } from "../auth/AuthContext";
import ProofViewer from "./ProofViewer";

function getIncomingBadge(item) {
  if (item.deliveryConfirmedAt) return { cls: "badge-received", text: "Received" };
  if (item.status === "delivered") return { cls: "badge-delivered", text: "Delivered" };
  return { cls: "badge-claimed", text: "In transit" };
}

function formatCountdown(expiresAt, nowMs) {
  const expMs = Date.parse(expiresAt);
  if (Number.isNaN(expMs)) return "";
  const remaining = Math.max(0, Math.floor((expMs - nowMs) / 1000));
  if (remaining === 0) return "Expired";
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatCodeDisplay(code) {
  if (!code || code.length !== 6) return code;
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

export default function ShelterView({ requests, requestsById, onRefreshBoard, onBanner }) {
  const { user, role } = useAuth();
  const isAdmin = role === "admin";

  const [mobileTab, setMobileTab] = useState("incoming");
  const [shelterName, setShelterName] = useState("");
  const [itemType, setItemType] = useState("blanket");
  const [quantityNeeded, setQuantityNeeded] = useState("20");
  const [submitting, setSubmitting] = useState(false);
  const [draftNeeds, setDraftNeeds] = useState({});
  const [busyId, setBusyId] = useState("");
  const [deliveries, setDeliveries] = useState([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(true);
  const [confirmingId, setConfirmingId] = useState("");
  // Keep generated handover codes strictly in React state (never localStorage).
  const [activeCodes, setActiveCodes] = useState({});
  const [codeBusyId, setCodeBusyId] = useState("");
  const [codeErrors, setCodeErrors] = useState({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState("");
  const activeCodesRef = useRef({});
  activeCodesRef.current = activeCodes;

  const visibleRequests = isAdmin
    ? requests
    : requests.filter((r) => r.shelterUserId === user?.userId);

  const loadDeliveries = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setLoadingDeliveries(true);
      }
      try {
        const data = await fetchDeliveries();
        const list = data.deliveries || [];
        let verifiedNow = false;
        const prevCodes = activeCodesRef.current;

        for (const item of list) {
          if (item.status !== "claimed" && prevCodes[item.id]) {
            verifiedNow = true;
          }
        }

        setDeliveries(list);
        if (verifiedNow) {
          setActiveCodes((prev) => {
            const next = { ...prev };
            for (const item of list) {
              if (item.status !== "claimed" && next[item.id]) {
                delete next[item.id];
              }
            }
            return next;
          });
          onBanner("success", "Handover verified! Delivery confirmed.");
          onRefreshBoard();
        }
      } catch (err) {
        if (!silent) {
          setErrorMsg(err.message || "Could not load incoming deliveries.");
        }
      } finally {
        if (!silent) {
          setLoadingDeliveries(false);
        }
      }
    },
    [onBanner, onRefreshBoard]
  );

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries]);

  useEffect(() => {
    if (Object.keys(activeCodes).length === 0) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeCodes]);

  // Auto-refresh incoming deliveries so the shelter sees OTP verification automatically
  // without needing to press Refresh (2s while a code is on screen, 5s while claimed).
  const hasActiveCodeOpen = Object.keys(activeCodes).length > 0;
  const hasClaimedIncoming = deliveries.some((d) => d.status === "claimed");

  useEffect(() => {
    if (!hasActiveCodeOpen && !hasClaimedIncoming) return undefined;
    const intervalMs = hasActiveCodeOpen ? 2000 : 5000;
    const pollId = setInterval(() => {
      loadDeliveries({ silent: true });
    }, intervalMs);
    return () => clearInterval(pollId);
  }, [hasActiveCodeOpen, hasClaimedIncoming, loadDeliveries]);

  async function handleShowCode(bundleId) {
    setCodeBusyId(bundleId);
    setCodeErrors((prev) => ({ ...prev, [bundleId]: "" }));
    try {
      const res = await generateHandoverCode(bundleId);
      setNowMs(Date.now());
      setActiveCodes((prev) => ({
        ...prev,
        [bundleId]: { code: res.code, expiresAt: res.expiresAt },
      }));
    } catch (err) {
      setCodeErrors((prev) => ({
        ...prev,
        [bundleId]: err.message || "Could not generate handover code.",
      }));
    } finally {
      setCodeBusyId("");
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const payload = {
        itemType,
        quantityNeeded: quantityNeeded.trim(),
      };
      if (isAdmin) {
        payload.shelterName = shelterName.trim();
      }
      await addRequest(payload);
      setShelterName("");
      setQuantityNeeded("20");
      onBanner("success", "Shelter request posted.");
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not post shelter need.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateNeed(req, overrideQty) {
    const rawValue =
      overrideQty !== undefined
        ? overrideQty
        : draftNeeds[req.id] ?? String(req.quantityNeeded);
    setErrorMsg("");
    setBusyId(req.id);
    try {
      await updateRequest(req.id, { quantityNeeded: String(rawValue).trim() });
      onBanner("success", `Updated ${req.shelterName}.`);
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not update shelter need.");
    } finally {
      setBusyId("");
    }
  }

  async function handleConfirmReceipt(bundleId) {
    setConfirmingId(bundleId);
    setErrorMsg("");
    try {
      const res = await confirmReceipt(bundleId);
      onBanner("success", res.message || "Delivery receipt confirmed.");
      await Promise.all([loadDeliveries(), onRefreshBoard()]);
    } catch (err) {
      setErrorMsg(err.message || "Could not confirm receipt.");
      await loadDeliveries();
    } finally {
      setConfirmingId("");
    }
  }

  const awaitingIncoming = deliveries.filter(
    (d) => d.status === "claimed" || (d.status === "delivered" && !d.deliveryConfirmedAt)
  ).length;
  const openCount = visibleRequests.filter((r) => r.status === "open").length;

  const incomingPanel = (
    <section className="stack-col" aria-label="Incoming deliveries">
      <div className="row-between">
        <div>
          <h2 className="t-headline-md">Incoming deliveries ({deliveries.length})</h2>
          <p className="t-body-md text-muted">
            Show the 6-digit handover code to the volunteer when they arrive.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => loadDeliveries()}
          disabled={loadingDeliveries}
          aria-label="Refresh deliveries"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            refresh
          </span>
        </button>
      </div>

      {loadingDeliveries ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">Loading incoming deliveries...</p>
        </div>
      ) : deliveries.length === 0 ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">No deliveries assigned to your shelter yet.</p>
        </div>
      ) : (
        <div className="stack-col">
          {deliveries.map((item) => {
            const targetReq = item.assignedRequestId
              ? requestsById[item.assignedRequestId]
              : null;
            const canConfirmLegacy = item.status === "delivered" && !item.deliveryConfirmedAt;
            const badge = getIncomingBadge(item);
            const isBlanket = item.itemType === "blanket";
            const generated = activeCodes[item.id];
            const countdown = generated ? formatCountdown(generated.expiresAt, nowMs) : "";
            const codeErr = codeErrors[item.id] || "";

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
                      <h3 className="t-headline-md tabular-nums">
                        {item.quantity} {item.itemType}
                        {item.quantity === 1 ? "" : "s"}
                      </h3>
                      <span className="t-body-md text-muted">
                        {item.deliveryConfirmedAt
                          ? "Delivered & confirmed"
                          : item.status === "delivered"
                          ? "Delivered — awaiting confirmation"
                          : "Claimed — volunteer en route"}
                      </span>
                    </div>
                  </div>
                  <span role="status" className={`badge ${badge.cls}`}>
                    {badge.text}
                  </span>
                </div>

                <div className="sub-box">
                  <div className="row-gap-sm">
                    <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                      location_on
                    </span>
                    <span className="t-body-md">From: {item.collectionPoint}</span>
                  </div>
                  {targetReq && (
                    <div className="row-gap-sm">
                      <span className="material-symbols-outlined icon-sm text-accent" aria-hidden="true">
                        home
                      </span>
                      <span className="t-body-md">For: {targetReq.shelterName}</span>
                    </div>
                  )}
                </div>

                {item.status === "claimed" && (
                  <div className="stack-sm">
                    {generated && (
                      <div
                        className="sub-box"
                        style={{
                          alignItems: "center",
                          textAlign: "center",
                          background: "var(--surface)",
                          borderColor: "var(--primary)",
                        }}
                      >
                        <span className="t-label-md text-muted">Handover code</span>
                        <div
                          className="t-stat-lg tabular-nums text-primary-dark"
                          style={{ fontSize: "34px", letterSpacing: "0.14em" }}
                        >
                          {formatCodeDisplay(generated.code)}
                        </div>
                        <span className="t-body-md text-muted tabular-nums">
                          {countdown === "Expired"
                            ? "Code expired — tap New code"
                            : `Valid for ${countdown} · waiting for volunteer`}
                        </span>
                      </div>
                    )}

                    {codeErr && (
                      <div className="banner-inline warning" role="alert">
                        <span>{codeErr}</span>
                      </div>
                    )}

                    <button
                      type="button"
                      className={`btn ${generated ? "btn-tertiary" : "btn-primary"} btn-full`}
                      onClick={() => handleShowCode(item.id)}
                      disabled={codeBusyId === item.id}
                    >
                      <span className="material-symbols-outlined" aria-hidden="true">
                        pin
                      </span>
                      <span>
                        {codeBusyId === item.id
                          ? "Generating..."
                          : generated
                          ? "New code"
                          : "Show handover code"}
                      </span>
                    </button>
                  </div>
                )}

                {item.status === "delivered" && (item.hasProof || item.proofLocationStatus) && (
                  <ProofViewer bundle={item} buttonLabel="View proof photo" />
                )}

                {canConfirmLegacy && (
                  <button
                    type="button"
                    className="btn btn-primary btn-full"
                    onClick={() => handleConfirmReceipt(item.id)}
                    disabled={confirmingId === item.id}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      inventory
                    </span>
                    <span>{confirmingId === item.id ? "Confirming..." : "Confirm receipt"}</span>
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );

  const needsPanel = (
    <section className="stack-col" aria-label="Shelter needs">
      <form onSubmit={handleCreate} className="card stack-col">
        <div>
          <h2 className="t-headline-md">Post a new need</h2>
          <p className="t-body-md text-muted">
            {isAdmin
              ? "Create a need on behalf of a shelter."
              : `Posting as ${user?.organizationName || user?.name}`}
          </p>
        </div>

        {isAdmin && (
          <label className="field">
            <span className="field-label">Shelter name &amp; area</span>
            <input
              type="text"
              className="input-control"
              placeholder="e.g. Asha Night Shelter (Shivajinagar)"
              value={shelterName}
              onChange={(e) => setShelterName(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
        )}

        <div className="grid-2">
          <label className="field">
            <span className="field-label">Item</span>
            <select
              className="select-control"
              value={itemType}
              onChange={(e) => setItemType(e.target.value)}
              disabled={submitting}
            >
              <option value="blanket">Blankets</option>
              <option value="jacket">Jackets</option>
            </select>
          </label>

          <label className="field">
            <span className="field-label">Quantity</span>
            <input
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              className="input-control t-stat-md"
              value={quantityNeeded}
              onChange={(e) => setQuantityNeeded(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
        </div>

        <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
          <span className="material-symbols-outlined" aria-hidden="true">
            add_circle
          </span>
          <span>{submitting ? "Posting..." : "Post request"}</span>
        </button>
      </form>

      <div className="stack-col">
        <div className="row-between">
          <h2 className="t-headline-md">
            {isAdmin ? "All requests" : "Our needs"} ({openCount} open)
          </h2>
          <span className="t-body-md text-muted">Set 0 to fulfill</span>
        </div>

        <p className="t-body-md text-muted">
          Lowering a need does not cancel items volunteers have already claimed.
        </p>

        {visibleRequests.length === 0 ? (
          <div className="card empty-card">
            <p className="t-body-md text-muted">No shelter requests posted yet.</p>
          </div>
        ) : (
          visibleRequests.map((req) => {
            const currentDraft = draftNeeds[req.id] ?? String(req.quantityNeeded);
            const isOpen = req.status === "open";
            return (
              <article key={req.id} className="card">
                <div className="card-head">
                  <div>
                    <h3 className="t-headline-md tabular-nums">
                      {req.quantityNeeded} {req.itemType}
                      {req.quantityNeeded === 1 ? "" : "s"} needed
                    </h3>
                    <span className="t-body-md text-muted">{req.shelterName}</span>
                  </div>
                  <span role="status" className={`badge ${isOpen ? "badge-open" : "badge-closed"}`}>
                    {isOpen ? "Needs items" : "Fulfilled"}
                  </span>
                </div>

                <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    inputMode="numeric"
                    className="input-control"
                    style={{ maxWidth: "110px", textAlign: "center" }}
                    aria-label={`Updated quantity for ${req.shelterName}`}
                    value={currentDraft}
                    onChange={(e) =>
                      setDraftNeeds((prev) => ({ ...prev, [req.id]: e.target.value }))
                    }
                    disabled={busyId === req.id}
                  />
                  <button
                    type="button"
                    className="btn btn-tertiary btn-sm"
                    style={{ flex: 1 }}
                    onClick={() => handleUpdateNeed(req)}
                    disabled={busyId === req.id}
                  >
                    {busyId === req.id ? "Saving..." : "Update need"}
                  </button>
                  {isOpen && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleUpdateNeed(req, "0")}
                      disabled={busyId === req.id}
                    >
                      Mark fulfilled
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );

  return (
    <div className="stack-col">
      <div className="row-between">
        <div>
          <h1 className="t-headline-lg">Shelter Needs &amp; Handovers</h1>
          <p className="t-body-md text-muted">
            Generate handover codes for arriving volunteers or update your shelter needs.
          </p>
        </div>
        <span className="badge badge-approved">Approved</span>
      </div>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Mobile Tabs */}
      <div className="mobile-only-tabs">
        <div role="tablist" aria-label="Shelter sections" className="tabs-bar" style={{ marginBottom: "16px" }}>
          <button
            role="tab"
            type="button"
            aria-selected={mobileTab === "incoming"}
            className={`tab-item ${mobileTab === "incoming" ? "active" : ""}`}
            onClick={() => setMobileTab("incoming")}
          >
            Incoming ({awaitingIncoming})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={mobileTab === "needs"}
            className={`tab-item ${mobileTab === "needs" ? "active" : ""}`}
            onClick={() => setMobileTab("needs")}
          >
            Our needs ({openCount})
          </button>
        </div>

        {mobileTab === "incoming" ? incomingPanel : needsPanel}
      </div>

      {/* Desktop Two-Column */}
      <div className="desktop-only-grid two-col-desktop">
        {incomingPanel}
        {needsPanel}
      </div>
    </div>
  );
}
