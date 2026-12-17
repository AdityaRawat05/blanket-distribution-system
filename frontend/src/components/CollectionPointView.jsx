import { useState } from "react";
import { addBundle, updateBundle } from "../api";

export default function CollectionPointView({ bundles, onRefreshBoard, onBanner }) {
  const [collectionPoint, setCollectionPoint] = useState("");
  const [itemType, setItemType] = useState("blanket");
  const [quantity, setQuantity] = useState("25");
  const [submitting, setSubmitting] = useState(false);
  const [draftQty, setDraftQty] = useState({});
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const availableBundles = bundles.filter((b) => b.status === "available");

  async function handleAddStock(e) {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      await addBundle({
        collectionPoint: collectionPoint.trim(),
        itemType,
        quantity: quantity.trim(),
      });
      setCollectionPoint("");
      setQuantity("25");
      onBanner("success", "Stock added to the board.");
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not add stock.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateStock(bundle) {
    const rawValue = draftQty[bundle.id] ?? String(bundle.quantity);
    setErrorMsg("");
    setBusyId(bundle.id);
    try {
      await updateBundle(bundle.id, { quantity: String(rawValue).trim() });
      onBanner("success", `Updated ${bundle.collectionPoint}.`);
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not update stock.");
      await onRefreshBoard();
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="board-grid">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Add Stock at a Collection Point</h2>
            <p className="muted">Post donated blankets or jackets ready for pickup.</p>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleAddStock} className="stack-form">
          <label>
            <span>Collection point name</span>
            <input
              type="text"
              placeholder="e.g. Indiranagar Metro Gate 2"
              value={collectionPoint}
              onChange={(e) => setCollectionPoint(e.target.value)}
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
            <span>Quantity</span>
            <input
              type="number"
              min={1}
              step={1}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              disabled={submitting}
              required
            />
          </label>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? "Adding..." : "Add Stock"}
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Update Available Bundles</h2>
            <p className="muted">Adjust counts on bundles that have not been claimed yet.</p>
          </div>
        </div>

        {availableBundles.length === 0 ? (
          <p className="empty-state">No available bundles right now.</p>
        ) : (
          <div className="card-list">
            {availableBundles.map((bundle) => {
              const currentDraft = draftQty[bundle.id] ?? String(bundle.quantity);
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
                    <span className="badge badge-available">available</span>
                  </div>

                  <div className="inline-update">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`Updated quantity for ${bundle.collectionPoint}`}
                      value={currentDraft}
                      onChange={(e) =>
                        setDraftQty((prev) => ({ ...prev, [bundle.id]: e.target.value }))
                      }
                      disabled={busyId === bundle.id}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleUpdateStock(bundle)}
                      disabled={busyId === bundle.id}
                    >
                      {busyId === bundle.id ? "Saving..." : "Update Qty"}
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
