import { useEffect, useState } from "react";
import { claimBundle } from "../api";
import { useAuth } from "../auth/AuthContext";

export default function ClaimModal({ bundle, requests, onClose, onClaimSuccess, onRefresh }) {
  const { user } = useAuth();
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
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!selectedRequest && matchingOpenRequests[0]) {
      setSelectedRequestId(matchingOpenRequests[0].id);
      return;
    }
    if (selectedRequest) {
      const suggested = Math.min(Number(bundle.quantity), Number(selectedRequest.quantityNeeded));
      setClaimQty(String(suggested));
    }
  }, [selectedRequestId, bundle.quantity, selectedRequest?.quantityNeeded, matchingOpenRequests.length]);

  function stepQuantity(delta) {
    const current = parseInt(claimQty, 10) || 1;
    const next = Math.max(1, Math.min(maxAllowed, current + delta));
    setClaimQty(String(next));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg("");

    if (!selectedRequest) {
      setErrorMsg(`No open shelter currently needs ${bundle.itemType}s.`);
      return;
    }

    setSubmitting(true);
    try {
      const result = await claimBundle(bundle.id, {
        requestId: selectedRequest.id,
        claimQty: claimQty.trim(),
      });
      onClaimSuccess(result.message || "Bundle claimed!");
    } catch (err) {
      setErrorMsg(err.message || "Could not complete claim.");
      await onRefresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="claim-modal-title">
      <div className="modal-sheet">
        <header className="row-between" style={{ borderBottom: "1px solid var(--line)", paddingBottom: "10px" }}>
          <div>
            <h2 id="claim-modal-title" className="t-headline-md">
              Claim {bundle.itemType}s
            </h2>
            <p className="t-body-md text-muted">
              From: {bundle.collectionPoint} · {bundle.quantity} available
            </p>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={onClose}
            aria-label="Close claim dialog"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {errorMsg && (
          <div className="banner-inline warning" role="alert">
            <span>{errorMsg}</span>
          </div>
        )}

        {matchingOpenRequests.length === 0 ? (
          <div className="stack-col">
            <p className="t-body-md text-muted">
              No open shelter is currently requesting <strong>{bundle.itemType}s</strong>.
            </p>
            <button type="button" className="btn btn-tertiary btn-full" onClick={onClose}>
              Back to Board
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack-col">
            <div className="sub-box">
              <span className="t-body-md">
                Claiming as <strong>{user?.name}</strong> (verified volunteer)
              </span>
            </div>

            <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
              <legend className="field-label" style={{ marginBottom: "6px" }}>
                Deliver to
              </legend>
              <div className="stack-sm">
                {matchingOpenRequests.map((req) => (
                  <label
                    key={req.id}
                    className={`radio-row ${selectedRequestId === req.id ? "selected" : ""}`}
                  >
                    <span className="row-gap-sm">
                      <input
                        type="radio"
                        name="claim-shelter"
                        value={req.id}
                        checked={selectedRequestId === req.id}
                        onChange={(e) => setSelectedRequestId(e.target.value)}
                        disabled={submitting}
                      />
                      <span className="t-label-md">{req.shelterName}</span>
                    </span>
                    <span className="t-body-md text-muted tabular-nums">
                      needs {req.quantityNeeded}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="field">
              <label htmlFor="claim-qty" className="field-label">
                How many?
              </label>
              <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label="Decrease quantity"
                  onClick={() => stepQuantity(-1)}
                  disabled={submitting}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    remove
                  </span>
                </button>
                <input
                  id="claim-qty"
                  type="number"
                  min={1}
                  max={maxAllowed}
                  step={1}
                  inputMode="numeric"
                  className="input-control t-stat-md"
                  style={{ textAlign: "center" }}
                  value={claimQty}
                  onChange={(e) => setClaimQty(e.target.value)}
                  disabled={submitting}
                  required
                />
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label="Increase quantity"
                  onClick={() => stepQuantity(1)}
                  disabled={submitting}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    add
                  </span>
                </button>
              </div>
              <p className="t-body-md text-muted tabular-nums">
                Max {maxAllowed} (shelter needs {selectedRequest?.quantityNeeded ?? 0})
              </p>
            </div>

            <div className="stack-sm">
              <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
                {submitting ? "Claiming..." : "Confirm claim"}
              </button>
              <button
                type="button"
                className="btn btn-tertiary btn-full"
                onClick={onClose}
                disabled={submitting}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
