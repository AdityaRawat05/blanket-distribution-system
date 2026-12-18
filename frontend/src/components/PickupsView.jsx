import { useCallback, useEffect, useState } from "react";
import { deliverBundle, fetchPickups } from "../api";
import { useAuth } from "../auth/AuthContext";

export default function PickupsView({ requestsById, onRefreshBoard, onBanner }) {
  const { user } = useAuth();
  const [pickups, setPickups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loadPickups = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const data = await fetchPickups();
      setPickups(data.pickups || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load your pickups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPickups();
  }, [loadPickups]);

  async function handleDeliver(bundleId) {
    setBusyId(bundleId);
    setErrorMsg("");
    try {
      const res = await deliverBundle(bundleId);
      onBanner("success", res.message || "Marked as delivered!");
      await Promise.all([loadPickups(), onRefreshBoard()]);
    } catch (err) {
      setErrorMsg(err.message || "Could not mark delivered.");
      await loadPickups();
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="panel narrow-panel">
      <div className="panel-header">
        <div>
          <h2>My Pickups</h2>
          <p className="muted">Claimed & delivered runs for {user?.name}</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={loadPickups}
          disabled={loading}
        >
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <p className="empty-state">Loading your pickups...</p>
      ) : pickups.length === 0 ? (
        <p className="empty-state">
          You have not claimed any bundles yet. Head to the Board to claim one!
        </p>
      ) : (
        <div className="card-list">
          {pickups.map((item) => {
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
                      {item.quantity === 1 ? "" : "s"} →{" "}
                      <strong>{shelter ? shelter.shelterName : "Assigned shelter"}</strong>
                    </p>
                  </div>
                  <span className={`badge badge-${item.status}`}>{item.status}</span>
                </div>

                {item.deliveryConfirmedAt && (
                  <p className="assigned-note">Receipt confirmed by shelter</p>
                )}

                <div className="card-bottom">
                  <span className="timestamp">ID: {item.id.slice(0, 8)}</span>
                  {item.status === "claimed" && (
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={() => handleDeliver(item.id)}
                      disabled={busyId === item.id}
                    >
                      {busyId === item.id ? "Updating..." : "Mark Delivered"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
