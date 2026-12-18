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
    <div className="stack-col">
      <div>
        <h1 className="t-headline-lg">Stock &amp; Drop-offs</h1>
        <p className="t-body-md text-muted">
          Add collection-point inventory or adjust counts on available bundles.
        </p>
      </div>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="two-col-desktop">
        <section className="card">
          <div>
            <h2 className="t-headline-md">Add stock at a drop-off point</h2>
            <p className="t-body-md text-muted">
              Post donated blankets or jackets ready for volunteer pickup.
            </p>
          </div>

          <form onSubmit={handleAddStock} className="stack-col">
            <label className="field">
              <span className="field-label">Collection point name</span>
              <input
                type="text"
                className="input-control"
                placeholder="e.g. Indiranagar Metro Gate 2"
                value={collectionPoint}
                onChange={(e) => setCollectionPoint(e.target.value)}
                disabled={submitting}
                required
              />
            </label>

            <div className="grid-2">
              <label className="field">
                <span className="field-label">Item type</span>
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
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  disabled={submitting}
                  required
                />
              </label>
            </div>

            <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
              <span className="material-symbols-outlined" aria-hidden="true">
                add_location_alt
              </span>
              <span>{submitting ? "Adding..." : "Add stock"}</span>
            </button>
          </form>
        </section>

        <section className="stack-col">
          <div className="row-between">
            <h2 className="t-headline-md">Available bundles ({availableBundles.length})</h2>
            <span className="t-body-md text-muted">Editable</span>
          </div>

          {availableBundles.length === 0 ? (
            <div className="card empty-card">
              <p className="t-body-md text-muted">No available bundles right now.</p>
            </div>
          ) : (
            availableBundles.map((bundle) => {
              const currentDraft = draftQty[bundle.id] ?? String(bundle.quantity);
              return (
                <article key={bundle.id} className="card">
                  <div className="card-head">
                    <div>
                      <h3 className="t-headline-md">{bundle.collectionPoint}</h3>
                      <p className="t-body-md text-muted tabular-nums">
                        <strong>{bundle.quantity}</strong> {bundle.itemType}
                        {bundle.quantity === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className="badge badge-available">Available</span>
                  </div>

                  <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      className="input-control"
                      style={{ maxWidth: "110px", textAlign: "center" }}
                      aria-label={`Updated quantity for ${bundle.collectionPoint}`}
                      value={currentDraft}
                      onChange={(e) =>
                        setDraftQty((prev) => ({ ...prev, [bundle.id]: e.target.value }))
                      }
                      disabled={busyId === bundle.id}
                    />
                    <button
                      type="button"
                      className="btn btn-tertiary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => handleUpdateStock(bundle)}
                      disabled={busyId === bundle.id}
                    >
                      {busyId === bundle.id ? "Saving..." : "Update qty"}
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
}
