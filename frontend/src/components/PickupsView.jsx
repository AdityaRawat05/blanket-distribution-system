import { useEffect, useState } from "react";
import { deliverBundle, fetchPickups } from "../api";
import { getSavedVolunteer, saveVolunteerName } from "../volunteer";

export default function PickupsView({ requestsById, onRefreshBoard, onBanner }) {
  const [volunteer, setVolunteer] = useState(() => getSavedVolunteer());
  const [nameInput, setNameInput] = useState(() => getSavedVolunteer().name);
  const [pickups, setPickups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  async function loadPickups(vid) {
    if (!vid) {
      setPickups([]);
      return;
    }
    setLoading(true);
    setErrorMsg("");
    try {
      const data = await fetchPickups(vid);
      setPickups(data.pickups || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load your pickups.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPickups(volunteer.volunteerId);
  }, [volunteer.volunteerId]);

  function handleSaveName(e) {
    e.preventDefault();
    if (!nameInput.trim()) return;
    const saved = saveVolunteerName(nameInput);
    setVolunteer(saved);
    loadPickups(saved.volunteerId);
  }

  async function handleDeliver(bundleId) {
    setBusyId(bundleId);
    setErrorMsg("");
    try {
      const res = await deliverBundle(bundleId);
      onBanner("success", res.message || "Marked as delivered!");
      await Promise.all([loadPickups(volunteer.volunteerId), onRefreshBoard()]);
    } catch (err) {
      setErrorMsg(err.message || "Could not mark delivered.");
      await loadPickups(volunteer.volunteerId);
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="panel narrow-panel">
      <div className="panel-header">
        <div>
          <h2>My Pickups</h2>
          <p className="muted">
            {volunteer.name
              ? `Signed in on this browser as ${volunteer.name}`
              : "Enter your name once to view and deliver your claimed bundles."}
          </p>
        </div>
        {volunteer.volunteerId && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => loadPickups(volunteer.volunteerId)}
            disabled={loading}
          >
            {loading ? "Loading..." : "Refresh"}
          </button>
        )}
      </div>

      <form onSubmit={handleSaveName} className="inline-form">
        <input
          type="text"
          placeholder="Your volunteer name"
          value={nameInput}
          onChange={(e) => setNameInput(e.target.value)}
          required
        />
        <button type="submit" className="btn btn-primary">
          {volunteer.volunteerId ? "Update Name" : "Continue"}
        </button>
      </form>

      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      {!volunteer.volunteerId ? (
        <p className="empty-state">
          Once you claim a bundle (or enter your name above), your pickups will appear here.
        </p>
      ) : loading ? (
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
