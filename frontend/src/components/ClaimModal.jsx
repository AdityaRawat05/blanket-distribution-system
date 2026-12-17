import { useEffect, useState } from "react";
import { claimBundle } from "../api";
import { getSavedVolunteer, saveVolunteerName } from "../volunteer";

export default function ClaimModal({ bundle, requests, onClose, onClaimSuccess, onRefresh }) {
  const matchingOpenRequests = requests.filter(
    (r) => r.status === "open" && r.itemType === bundle.itemType && r.quantityNeeded > 0
  );

  const [selectedRequestId, setSelectedRequestId] = useState(
    () => matchingOpenRequests[0]?.id || ""
  );
  const selectedRequest = matchingOpenRequests.find((r) => r.id === selectedRequestId) || null;

  const maxAllowed = selectedRequest
    ? Math.min(Number(bundle.quantity), Number(selectedRequest.quantityNeeded))
    : 1;

  const [claimQty, setClaimQty] = useState(() => String(maxAllowed));
  const [volunteerName, setVolunteerName] = useState(() => getSavedVolunteer().name);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (selectedRequest) {
      const suggested = Math.min(Number(bundle.quantity), Number(selectedRequest.quantityNeeded));
      setClaimQty(String(suggested));
    }
  }, [selectedRequestId, bundle.quantity, selectedRequest?.quantityNeeded]);

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    if (!selectedRequest) {
      setErrorMsg(`No open shelter currently needs ${bundle.itemType}s.`);
      return;
    }

    if (!volunteerName.trim()) {
      setErrorMsg("Please enter your name so we can track your pickup.");
      return;
    }

    const volunteer = saveVolunteerName(volunteerName);
    setSubmitting(true);
    try {
      const result = await claimBundle(bundle.id, {
        volunteerId: volunteer.volunteerId,
        requestId: selectedRequest.id,
        claimQty: claimQty.trim(),
      });
      onClaimSuccess(result.message || "Bundle claimed!");
    } catch (err) {
      setErrorMsg(err.message || "Could not complete claim.");
      // Refresh board behind the modal so the user immediately sees updated stock/needs.
      await onRefresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="claim-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="claim-title">Claim {bundle.itemType}s</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="summary-box">
          <div>
            <span className="muted">Collection point</span>
            <strong>{bundle.collectionPoint}</strong>
          </div>
          <div>
            <span className="muted">Units available</span>
            <strong>
              {bundle.quantity} {bundle.itemType}
              {bundle.quantity === 1 ? "" : "s"}
            </strong>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        {matchingOpenRequests.length === 0 ? (
          <div className="empty-claim">
            <p>
              No open shelter is currently requesting <strong>{bundle.itemType}s</strong>.
            </p>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Back to Board
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack-form">
            <label>
              <span>Deliver to shelter</span>
              <select
                value={selectedRequestId}
                onChange={(e) => setSelectedRequestId(e.target.value)}
                disabled={submitting}
              >
                {matchingOpenRequests.map((req) => (
                  <option key={req.id} value={req.id}>
                    {req.shelterName} (needs {req.quantityNeeded})
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span>
                Quantity to claim (max {maxAllowed})
              </span>
              <input
                type="number"
                min={1}
                max={maxAllowed}
                step={1}
                value={claimQty}
                onChange={(e) => setClaimQty(e.target.value)}
                disabled={submitting}
                required
              />
              <small className="muted">
                Pre-filled with the smaller of bundle stock ({bundle.quantity}) and shelter need (
                {selectedRequest?.quantityNeeded ?? 0}).
              </small>
            </label>

            <label>
              <span>Your name</span>
              <input
                type="text"
                placeholder="e.g. Aarav"
                value={volunteerName}
                onChange={(e) => setVolunteerName(e.target.value)}
                disabled={submitting}
                required
              />
            </label>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Claiming..." : "Confirm Claim"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
