import { useCallback, useEffect, useState } from "react";
import { addRequest, confirmReceipt, fetchDeliveries, updateRequest } from "../api";
import { useAuth } from "../auth/AuthContext";

function getIncomingBadge(item) {
  if (item.deliveryConfirmedAt) return { cls: "badge-received", text: "Received" };
  if (item.status === "delivered") return { cls: "badge-delivered", text: "Delivered" };
  return { cls: "badge-claimed", text: "In transit" };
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
  const [errorMsg, setErrorMsg] = useState("");

  const visibleRequests = isAdmin
    ? requests
    : requests.filter((r) => r.shelterUserId === user?.userId);

  const loadDeliveries = useCallback(async () => {
    setLoadingDeliveries(true);
    try {
      const data = await fetchDeliveries();
      setDeliveries(data.deliveries || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load incoming deliveries.");
    } finally {
      setLoadingDeliveries(false);
    }
  }, []);

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries]);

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
    const rawValue = overrideQty !== undefined ? overrideQty : (draftNeeds[req.id] ?? String(req.quantityNeeded));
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

  const awaitingConfirmation = deliveries.filter(
    (d) => d.status === "delivered" && !d.deliveryConfirmedAt
  ).length;
  const openCount = visibleRequests.filter((r) => r.status === "open").length;

  const incomingPanel = (
    <section className="stack-col" aria-label="Incoming deliveries">
      <div className="row-between">
        <div>
          <h2 className="t-headline-md">Incoming deliveries ({deliveries.length})</h2>
          <p className="t-body-md text-muted">
            {awaitingConfirmation} awaiting receipt confirmation
          </p>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={loadDeliveries}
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
            const canConfirm = item.status === "delivered" && !item.deliveryConfirmedAt;
            const badge = getIncomingBadge(item);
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
                      <h3 className="t-headline-md tabular-nums">
                        {item.quantity} {item.itemType}
                        {item.quantity === 1 ? "" : "s"}
                      </h3>
                      <span className="t-body-md text-muted">
                        {item.deliveryConfirmedAt
                          ? "Receipt confirmed"
                          : item.status === "delivered"
                          ? "Delivered — awaiting confirmation"
                          : "In transit by volunteer"}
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

                {canConfirm && (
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
      {/* Post New Need Form */}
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

      {/* Existing Requests */}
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
          <h1 className="t-headline-lg">Shelter Needs &amp; Receipts</h1>
          <p className="t-body-md text-muted">
            Confirm incoming deliveries or post new winter item requests.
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
            Incoming ({awaitingConfirmation})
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
