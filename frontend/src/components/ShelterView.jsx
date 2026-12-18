import { useCallback, useEffect, useState } from "react";
import { addRequest, confirmReceipt, fetchDeliveries, updateRequest } from "../api";
import { useAuth } from "../auth/AuthContext";

export default function ShelterView({ requests, requestsById, onRefreshBoard, onBanner }) {
  const { user, role } = useAuth();
  const isAdmin = role === "admin";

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

  async function handleUpdateNeed(req) {
    const rawValue = draftNeeds[req.id] ?? String(req.quantityNeeded);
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

  return (
    <div className="stack-sections">
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <div className="board-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Post a Shelter Need</h2>
              <p className="muted">
                {isAdmin
                  ? "Create a need on behalf of a shelter."
                  : `Posting as ${user?.organizationName || user?.name}`}
              </p>
            </div>
          </div>

          <form onSubmit={handleCreate} className="stack-form">
            {isAdmin && (
              <label>
                <span>Shelter name & area</span>
                <input
                  type="text"
                  placeholder="e.g. Asha Night Shelter (Shivajinagar)"
                  value={shelterName}
                  onChange={(e) => setShelterName(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>
            )}

            <label>
              <span>Item type</span>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value)}
                disabled={submitting}
              >
                <option value="blanket">Blankets</option>
                <option value="jacket">Jackets</option>
              </select>
            </label>

            <label>
              <span>Quantity needed</span>
              <input
                type="number"
                min={1}
                step={1}
                value={quantityNeeded}
                onChange={(e) => setQuantityNeeded(e.target.value)}
                disabled={submitting}
                required
              />
            </label>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Posting..." : "Post Shelter Need"}
            </button>
          </form>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>{isAdmin ? "All Shelter Requests" : "My Shelter Requests"}</h2>
              <p className="muted">Set quantity to 0 to close a request.</p>
            </div>
          </div>

          {visibleRequests.length === 0 ? (
            <p className="empty-state">No shelter requests posted yet.</p>
          ) : (
            <div className="card-list">
              {visibleRequests.map((req) => {
                const currentDraft = draftNeeds[req.id] ?? String(req.quantityNeeded);
                return (
                  <article key={req.id} className="item-card">
                    <div className="card-top">
                      <div>
                        <h3>{req.shelterName}</h3>
                        <p className="item-meta">
                          Currently needs <strong>{req.quantityNeeded}</strong> {req.itemType}
                          {req.quantityNeeded === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className={`badge badge-${req.status}`}>{req.status}</span>
                    </div>

                    <div className="inline-update">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        aria-label={`Updated quantity for ${req.shelterName}`}
                        value={currentDraft}
                        onChange={(e) =>
                          setDraftNeeds((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        disabled={busyId === req.id}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => handleUpdateNeed(req)}
                        disabled={busyId === req.id}
                      >
                        {busyId === req.id ? "Saving..." : "Update Need"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Incoming Deliveries</h2>
            <p className="muted">
              Confirm receipt once a volunteer delivers items to your shelter.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadDeliveries}
            disabled={loadingDeliveries}
          >
            {loadingDeliveries ? "Loading..." : "Refresh Deliveries"}
          </button>
        </div>

        {loadingDeliveries ? (
          <p className="empty-state">Loading incoming deliveries...</p>
        ) : deliveries.length === 0 ? (
          <p className="empty-state">No deliveries assigned to your requests yet.</p>
        ) : (
          <div className="card-list">
            {deliveries.map((item) => {
              const targetReq = item.assignedRequestId
                ? requestsById[item.assignedRequestId]
                : null;
              const canConfirm = item.status === "delivered" && !item.deliveryConfirmedAt;

              return (
                <article key={item.id} className="item-card">
                  <div className="card-top">
                    <div>
                      <h3>{item.collectionPoint}</h3>
                      <p className="item-meta">
                        <strong>{item.quantity}</strong> {item.itemType}
                        {item.quantity === 1 ? "" : "s"}
                        {targetReq ? ` → ${targetReq.shelterName}` : ""}
                      </p>
                    </div>
                    <span className={`badge badge-${item.status}`}>{item.status}</span>
                  </div>

                  <div className="card-bottom">
                    <span className="timestamp">
                      {item.deliveryConfirmedAt
                        ? "Receipt confirmed"
                        : item.status === "claimed"
                        ? "In transit by volunteer"
                        : "Delivered — awaiting confirmation"}
                    </span>
                    {canConfirm && (
                      <button
                        type="button"
                        className="btn btn-success"
                        onClick={() => handleConfirmReceipt(item.id)}
                        disabled={confirmingId === item.id}
                      >
                        {confirmingId === item.id ? "Confirming..." : "Confirm Receipt"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
