import { useState } from "react";
import { addRequest, updateRequest } from "../api";

export default function ShelterView({ requests, onRefreshBoard, onBanner }) {
  const [shelterName, setShelterName] = useState("");
  const [itemType, setItemType] = useState("blanket");
  const [quantityNeeded, setQuantityNeeded] = useState("20");
  const [submitting, setSubmitting] = useState(false);
  const [draftNeeds, setDraftNeeds] = useState({});
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  async function handleCreate(e) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      await addRequest({
        shelterName: shelterName.trim(),
        itemType,
        quantityNeeded: quantityNeeded.trim(),
      });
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

  return (
    <div className="board-grid">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Post a Shelter Need</h2>
            <p className="muted">Tell volunteers what your shelter needs right now.</p>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleCreate} className="stack-form">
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
            <h2>Update Existing Needs</h2>
            <p className="muted">Set quantity to 0 to close a request.</p>
          </div>
        </div>

        {requests.length === 0 ? (
          <p className="empty-state">No shelter requests yet.</p>
        ) : (
          <div className="card-list">
            {requests.map((req) => {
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
  );
}
