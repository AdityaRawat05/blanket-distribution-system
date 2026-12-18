import { useCallback, useEffect, useState } from "react";
import { assignBundle, fetchAdminUsers, updateUserStatus } from "../api";
import { useAuth } from "../auth/AuthContext";

export default function AdminView({ bundles, requests, requestsById, onRefreshBoard, onBanner }) {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [busyUserId, setBusyUserId] = useState("");
  const [assignTarget, setAssignTarget] = useState({});
  const [assigningId, setAssigningId] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const data = await fetchAdminUsers();
      setUsers(data.users || []);
    } catch (err) {
      setErrorMsg(err.message || "Could not load accounts.");
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function handleStatusChange(userId, status) {
    setBusyUserId(userId);
    setErrorMsg("");
    try {
      await updateUserStatus(userId, status);
      onBanner("success", `Account marked as ${status}.`);
      await loadUsers();
    } catch (err) {
      setErrorMsg(err.message || "Could not update user status.");
    } finally {
      setBusyUserId("");
    }
  }

  async function handleAssign(bundle) {
    const matchingOpen = requests.filter(
      (r) => r.status === "open" && r.itemType === bundle.itemType && r.quantityNeeded > 0
    );
    const reqId = assignTarget[bundle.id] || matchingOpen[0]?.id;
    if (!reqId) {
      setErrorMsg(`No open ${bundle.itemType} shelter request available to assign.`);
      return;
    }

    setAssigningId(bundle.id);
    setErrorMsg("");
    try {
      const res = await assignBundle(bundle.id, { requestId: reqId });
      onBanner("success", res.message || "Bundle assigned.");
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not assign bundle.");
      await onRefreshBoard();
    } finally {
      setAssigningId("");
    }
  }

  const pendingShelters = users.filter((u) => u.role === "shelter" && u.status === "pending");
  const availableBundles = bundles.filter((b) => b.status === "available");
  const claimedBundles = bundles.filter((b) => b.status === "claimed");
  const deliveredBundles = bundles.filter((b) => b.status === "delivered");

  return (
    <div className="stack-sections">
      {errorMsg && (
        <div className="alert alert-error" role="alert">
          {errorMsg}
        </div>
      )}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Shelter Account Approvals ({pendingShelters.length} pending)</h2>
            <p className="muted">Approve verified shelters before they can post needs.</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={loadUsers}
            disabled={loadingUsers}
          >
            {loadingUsers ? "Loading..." : "Refresh Users"}
          </button>
        </div>

        {loadingUsers ? (
          <p className="empty-state">Loading user accounts...</p>
        ) : users.length === 0 ? (
          <p className="empty-state">No user accounts found.</p>
        ) : (
          <div className="card-list">
            {users.map((u) => {
              const isSelf = u.userId === currentUser?.userId;
              return (
                <article key={u.userId} className="item-card">
                  <div className="card-top">
                    <div>
                      <h3>
                        {u.organizationName ? `${u.organizationName} — ${u.name}` : u.name}
                      </h3>
                      <p className="muted">
                        {u.email} · Role: <strong>{u.role}</strong>
                      </p>
                    </div>
                    <span className={`badge badge-${u.status}`}>{u.status}</span>
                  </div>

                  {!isSelf && u.role !== "admin" && (
                    <div className="card-bottom">
                      <span className="timestamp">ID: {u.userId.slice(0, 12)}</span>
                      <div className="filter-row">
                        {u.status !== "approved" && (
                          <button
                            type="button"
                            className="btn btn-success"
                            onClick={() => handleStatusChange(u.userId, "approved")}
                            disabled={busyUserId === u.userId}
                          >
                            Approve
                          </button>
                        )}
                        {u.status !== "rejected" && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => handleStatusChange(u.userId, "rejected")}
                            disabled={busyUserId === u.userId}
                          >
                            Reject
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="board-grid">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Allocate Available Bundles</h2>
              <p className="muted">Atomically assign an available bundle to an open shelter need.</p>
            </div>
          </div>

          {availableBundles.length === 0 ? (
            <p className="empty-state">No available bundles to assign.</p>
          ) : (
            <div className="card-list">
              {availableBundles.map((b) => {
                const matchingOpen = requests.filter(
                  (r) => r.status === "open" && r.itemType === b.itemType && r.quantityNeeded > 0
                );
                const selectedReqId = assignTarget[b.id] || matchingOpen[0]?.id || "";

                return (
                  <article key={b.id} className="item-card">
                    <div className="card-top">
                      <div>
                        <h3>{b.collectionPoint}</h3>
                        <p className="item-meta">
                          <strong>{b.quantity}</strong> {b.itemType}
                          {b.quantity === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className="badge badge-available">available</span>
                    </div>

                    {matchingOpen.length === 0 ? (
                      <p className="muted">No open {b.itemType} requests.</p>
                    ) : (
                      <div className="inline-update">
                        <select
                          value={selectedReqId}
                          onChange={(e) =>
                            setAssignTarget((prev) => ({ ...prev, [b.id]: e.target.value }))
                          }
                          disabled={assigningId === b.id}
                        >
                          {matchingOpen.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.shelterName} (needs {r.quantityNeeded})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => handleAssign(b)}
                          disabled={assigningId === b.id}
                        >
                          {assigningId === b.id ? "Assigning..." : "Assign"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2>Claims & Deliveries Overview</h2>
              <p className="muted">
                {claimedBundles.length} claimed · {deliveredBundles.length} delivered
              </p>
            </div>
          </div>

          {claimedBundles.length + deliveredBundles.length === 0 ? (
            <p className="empty-state">No claimed or delivered bundles yet.</p>
          ) : (
            <div className="card-list">
              {[...claimedBundles, ...deliveredBundles].map((b) => {
                const req = b.assignedRequestId ? requestsById[b.assignedRequestId] : null;
                return (
                  <article key={b.id} className="item-card">
                    <div className="card-top">
                      <div>
                        <h3>{b.collectionPoint}</h3>
                        <p className="item-meta">
                          <strong>{b.quantity}</strong> {b.itemType}
                          {b.quantity === 1 ? "" : "s"} →{" "}
                          <strong>{req ? req.shelterName : "Shelter"}</strong>
                        </p>
                      </div>
                      <span className={`badge badge-${b.status}`}>{b.status}</span>
                    </div>
                    <p className="timestamp">
                      {b.deliveryConfirmedAt ? "Receipt confirmed by shelter" : "Awaiting receipt"}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
