import { useCallback, useEffect, useState } from "react";
import { addBundle, fetchDonations } from "../api";

export default function DonorView({ requestsById, onRefreshBoard, onBanner }) {
  const [collectionPoint, setCollectionPoint] = useState("");
  const [itemType, setItemType] = useState("blanket");
  const [quantity, setQuantity] = useState("20");
  const [submitting, setSubmitting] = useState(false);
  const [donations, setDonations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  const loadDonations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchDonations();
      setDonations(data.donations || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load your donation history.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDonations();
  }, [loadDonations]);

  async function handleDonate(e) {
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
      setQuantity("20");
      onBanner("success", "Donation posted! Volunteers can now claim and deliver it.");
      await Promise.all([loadDonations(), onRefreshBoard()]);
    } catch (err) {
      setErrorMsg(err.message || "Could not submit donation.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="board-grid">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Donate Blankets or Jackets</h2>
            <p className="muted">Post items at a collection point for volunteer pickup.</p>
          </div>
        </div>

        {errorMsg && (
          <div className="alert alert-error" role="alert">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleDonate} className="stack-form">
          <label>
            <span>Drop-off collection point</span>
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
            {submitting ? "Posting..." : "Post Donation"}
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>My Donation History</h2>
            <p className="muted">Track bundles you donated</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadDonations}
            disabled={loading}
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {loading ? (
          <p className="empty-state">Loading your donations...</p>
        ) : donations.length === 0 ? (
          <p className="empty-state">You have not posted any donations yet.</p>
        ) : (
          <div className="card-list">
            {donations.map((item) => {
              const shelter = item.assignedRequestId
                ? requestsById[item.assignedRequestId]
                : null;
              return (
                <article key={item.id} className="item-card">
                  <div className="card-top">
                    <div>
                      <h3>{item.collectionPoint}</h3>
                      <p className="item-meta">
                        <strong>{item.quantity}</strong> {item.itemType}
                        {item.quantity === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className={`badge badge-${item.status}`}>{item.status}</span>
                  </div>
                  {shelter && (
                    <p className="assigned-note">
                      Delivering to: <strong>{shelter.shelterName}</strong>
                      {item.deliveryConfirmedAt ? " (receipt confirmed)" : ""}
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
