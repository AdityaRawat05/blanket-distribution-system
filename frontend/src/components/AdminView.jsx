import { useCallback, useEffect, useState } from "react";
import { assignBundle, deliverBundle, fetchAdminUsers, updateUserStatus } from "../api";
import { useAuth } from "../auth/AuthContext";
import ProofViewer from "./ProofViewer";

function getUserBadge(status) {
  if (status === "approved") return { cls: "badge-approved", text: "Approved" };
  if (status === "pending") return { cls: "badge-pending", text: "Pending" };
  if (status === "rejected") return { cls: "badge-rejected", text: "Rejected" };
  return { cls: "badge-closed", text: status || "Unknown" };
}

export default function AdminView({ bundles, requests, requestsById, onRefreshBoard, onBanner }) {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [busyUserId, setBusyUserId] = useState("");
  const [assignTarget, setAssignTarget] = useState({});
  const [assigningId, setAssigningId] = useState("");
  const [overrideReasons, setOverrideReasons] = useState({});
  const [overridingId, setOverridingId] = useState("");
  const [adminTab, setAdminTab] = useState("approvals");
  const [volunteersOpen, setVolunteersOpen] = useState(false);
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

  async function handleAdminOverride(bundleId) {
    const reason = (overrideReasons[bundleId] || "").trim();
    if (!reason) {
      setErrorMsg("Enter a short reason before completing an admin delivery override.");
      return;
    }

    setOverridingId(bundleId);
    setErrorMsg("");
    try {
      const res = await deliverBundle(bundleId, { adminOverrideReason: reason });
      setOverrideReasons((prev) => ({ ...prev, [bundleId]: "" }));
      onBanner("success", res.message || "Delivery completed via admin override.");
      await onRefreshBoard();
    } catch (err) {
      setErrorMsg(err.message || "Could not complete admin override.");
      await onRefreshBoard();
    } finally {
      setOverridingId("");
    }
  }

  const volunteerUsers = users.filter((u) => u.role === "volunteer");
  const pendingAccounts = users.filter((u) => u.status === "pending");
  const reviewedAccounts = users.filter((u) => u.status !== "pending");
  const availableBundles = bundles.filter((b) => b.status === "available");
  const claimedBundles = bundles.filter((b) => b.status === "claimed");
  const deliveredBundles = bundles.filter((b) => b.status === "delivered");

  const deliveredUnits = deliveredBundles.reduce((s, b) => s + Number(b.quantity || 0), 0);
  const totalUnits = bundles.reduce((s, b) => s + Number(b.quantity || 0), 0);
  const requiredUnits = requests
    .filter((r) => r.status === "open")
    .reduce((s, r) => s + Number(r.quantityNeeded || 0), 0);

  return (
    <div className="stack-col">
      <div className="row-between">
        <div>
          <h1 className="t-headline-lg">Admin</h1>
          <p className="t-body-md text-muted">
            Track volunteers, shelter approvals, bundle allocation, and deliveries.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => {
            loadUsers();
            onRefreshBoard();
          }}
          disabled={loadingUsers}
          aria-label="Refresh admin overview"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            refresh
          </span>
        </button>
      </div>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 4 Summary Stat Cards (matching Stitch Admin screen) */}
      <section aria-label="Program summary" className="stack-sm">
        <div className="grid-2" style={{ gap: "12px" }}>
          <button
            type="button"
            className="card"
            aria-expanded={volunteersOpen}
            onClick={() => setVolunteersOpen((prev) => !prev)}
            style={{ textAlign: "left", cursor: "pointer", gap: "4px" }}
          >
            <div className="row-between" style={{ width: "100%" }}>
              <span className="material-symbols-outlined text-primary" aria-hidden="true">
                group
              </span>
              <span className="material-symbols-outlined text-muted" aria-hidden="true">
                {volunteersOpen ? "expand_less" : "expand_more"}
              </span>
            </div>
            <span className="t-stat-lg">{volunteerUsers.length}</span>
            <span className="t-body-md text-muted">Volunteers</span>
          </button>

          <div className="card" style={{ gap: "4px" }}>
            <span className="material-symbols-outlined text-accent" aria-hidden="true">
              local_shipping
            </span>
            <span className="t-stat-lg">{deliveredUnits}</span>
            <span className="t-body-md text-muted">Delivered</span>
          </div>

          <div className="card" style={{ gap: "4px" }}>
            <span className="material-symbols-outlined text-primary" aria-hidden="true">
              volunteer_activism
            </span>
            <span className="t-stat-lg">{totalUnits}</span>
            <span className="t-body-md text-muted">Donated units</span>
          </div>

          <div className="card" style={{ gap: "4px" }}>
            <span className="material-symbols-outlined text-danger" aria-hidden="true">
              inventory_2
            </span>
            <span className="t-stat-lg">{requiredUnits}</span>
            <span className="t-body-md text-muted">Still required</span>
          </div>
        </div>

        {volunteersOpen && (
          <div className="card">
            <div className="row-between" style={{ borderBottom: "1px solid var(--line)", paddingBottom: "8px" }}>
              <h2 className="t-headline-md">Active volunteers ({volunteerUsers.length})</h2>
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => setVolunteersOpen(false)}
                aria-label="Close volunteers list"
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
            {volunteerUsers.length === 0 ? (
              <p className="t-body-md text-muted">No volunteers registered yet.</p>
            ) : (
              <div className="divider-list">
                {volunteerUsers.map((v) => {
                  const vPickups = bundles.filter((b) => b.volunteerId === v.userId);
                  const vUnits = vPickups.reduce((s, b) => s + Number(b.quantity || 0), 0);
                  return (
                    <div key={v.userId} className="divider-item row-between">
                      <div>
                        <div className="t-label-md">{v.name}</div>
                        <div className="t-body-md text-muted">
                          {v.email} · {vPickups.length} pickups
                        </div>
                      </div>
                      <span className="badge badge-delivered tabular-nums">{vUnits} items</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Admin Section Tabs */}
      <div className="stack-col">
        <div role="tablist" aria-label="Admin sections" className="tabs-bar">
          <button
            role="tab"
            type="button"
            aria-selected={adminTab === "approvals"}
            className={`tab-item ${adminTab === "approvals" ? "active" : ""}`}
            onClick={() => setAdminTab("approvals")}
          >
            Approvals ({pendingAccounts.length})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={adminTab === "allocate"}
            className={`tab-item ${adminTab === "allocate" ? "active" : ""}`}
            onClick={() => setAdminTab("allocate")}
          >
            Allocate ({availableBundles.length})
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={adminTab === "overview"}
            className={`tab-item ${adminTab === "overview" ? "active" : ""}`}
            onClick={() => setAdminTab("overview")}
          >
            Activity ({claimedBundles.length + deliveredBundles.length})
          </button>
        </div>

        {/* Approvals Panel */}
        {adminTab === "approvals" && (
          <section className="stack-col" aria-label="Account approvals">
            {loadingUsers ? (
              <div className="card empty-card">
                <p className="t-body-md text-muted">Loading user accounts...</p>
              </div>
            ) : users.length === 0 ? (
              <div className="card empty-card">
                <p className="t-body-md text-muted">No user accounts found.</p>
              </div>
            ) : (
              <>
                {pendingAccounts.map((u) => (
                  <article key={u.userId} className="card">
                    <div className="card-head">
                      <div>
                        <h2 className="t-headline-md">{u.organizationName || u.name}</h2>
                        <span className="t-body-md text-muted">
                          Requested role: {u.role}
                        </span>
                      </div>
                      <span role="status" className="badge badge-pending">
                        Pending approval
                      </span>
                    </div>

                    <div className="sub-box">
                      <div className="row-gap-sm">
                        <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                          person
                        </span>
                        <span className="t-body-md">{u.name}</span>
                      </div>
                      <div className="row-gap-sm">
                        <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                          mail
                        </span>
                        <span className="t-body-md">{u.email}</span>
                      </div>
                    </div>

                    <div className="grid-2">
                      <button
                        type="button"
                        className="btn btn-destructive btn-full"
                        onClick={() => handleStatusChange(u.userId, "rejected")}
                        disabled={busyUserId === u.userId}
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-full"
                        onClick={() => handleStatusChange(u.userId, "approved")}
                        disabled={busyUserId === u.userId}
                      >
                        Approve
                      </button>
                    </div>
                  </article>
                ))}

                {reviewedAccounts.map((u) => {
                  const isSelf = u.userId === currentUser?.userId;
                  const badge = getUserBadge(u.status);
                  return (
                    <article key={u.userId} className="card">
                      <div className="card-head">
                        <div>
                          <h3 className="t-headline-md">
                            {u.organizationName ? `${u.organizationName} — ${u.name}` : u.name}
                          </h3>
                          <p className="t-body-md text-muted">
                            {u.email} · {u.role}
                          </p>
                        </div>
                        <span role="status" className={`badge ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </div>

                      {!isSelf && u.role !== "admin" && (
                        <div className="card-foot">
                          <span className="t-body-md text-muted">ID: {u.userId.slice(0, 12)}</span>
                          <div className="row-gap-sm">
                            {u.status !== "approved" && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => handleStatusChange(u.userId, "approved")}
                                disabled={busyUserId === u.userId}
                              >
                                Approve
                              </button>
                            )}
                            {u.status !== "rejected" && (
                              <button
                                type="button"
                                className="btn btn-destructive btn-sm"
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
              </>
            )}
          </section>
        )}

        {/* Allocate Panel */}
        {adminTab === "allocate" && (
          <section className="stack-col" aria-label="Allocate available bundles">
            {availableBundles.length === 0 ? (
              <div className="card empty-card">
                <p className="t-body-md text-muted">No available bundles to assign.</p>
              </div>
            ) : (
              availableBundles.map((b) => {
                const matchingOpen = requests.filter(
                  (r) => r.status === "open" && r.itemType === b.itemType && r.quantityNeeded > 0
                );
                const selectedReqId = assignTarget[b.id] || matchingOpen[0]?.id || "";

                return (
                  <article key={b.id} className="card">
                    <div className="card-head">
                      <div>
                        <h2 className="t-headline-md">{b.collectionPoint}</h2>
                        <p className="t-body-md text-muted tabular-nums">
                          <strong>{b.quantity}</strong> {b.itemType}
                          {b.quantity === 1 ? "" : "s"}
                        </p>
                      </div>
                      <span className="badge badge-available">Available</span>
                    </div>

                    {matchingOpen.length === 0 ? (
                      <p className="t-body-md text-muted">No open {b.itemType} requests.</p>
                    ) : (
                      <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                        <select
                          className="select-control"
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
                          className="btn btn-primary btn-sm"
                          onClick={() => handleAssign(b)}
                          disabled={assigningId === b.id}
                        >
                          {assigningId === b.id ? "Assigning..." : "Allocate"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </section>
        )}

        {/* Activity Overview Panel */}
        {adminTab === "overview" && (
          <section className="stack-col" aria-label="Claims and deliveries overview">
            {claimedBundles.length + deliveredBundles.length === 0 ? (
              <div className="card empty-card">
                <p className="t-body-md text-muted">No claimed or delivered bundles yet.</p>
              </div>
            ) : (
              [...claimedBundles, ...deliveredBundles].map((b) => {
                const req = b.assignedRequestId ? requestsById[b.assignedRequestId] : null;
                const badge = b.deliveryConfirmedAt
                  ? { cls: "badge-received", text: "Received" }
                  : b.status === "delivered"
                  ? { cls: "badge-delivered", text: "Delivered" }
                  : { cls: "badge-claimed", text: "Claimed" };

                return (
                  <article key={b.id} className="card">
                    <div className="card-head">
                      <div>
                        <h2 className="t-headline-md">{b.collectionPoint}</h2>
                        <p className="t-body-md text-muted tabular-nums">
                          <strong>{b.quantity}</strong> {b.itemType}
                          {b.quantity === 1 ? "" : "s"} →{" "}
                          <strong>{req ? req.shelterName : "Shelter"}</strong>
                        </p>
                      </div>
                      <span role="status" className={`badge ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </div>

                    {b.adminOverrideReason && (
                      <p className="t-body-md text-muted">
                        Admin override: <strong>{b.adminOverrideReason}</strong>
                      </p>
                    )}

                    {(b.status === "delivered" || b.hasProof || b.proofLocationStatus) && (
                      <ProofViewer bundle={b} buttonLabel="View proof" />
                    )}

                    {b.status === "claimed" && (
                      <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
                        <input
                          type="text"
                          className="input-control"
                          placeholder="Reason for admin override (if no OTP)"
                          value={overrideReasons[b.id] || ""}
                          onChange={(e) =>
                            setOverrideReasons((prev) => ({ ...prev, [b.id]: e.target.value }))
                          }
                          disabled={overridingId === b.id}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleAdminOverride(b.id)}
                          disabled={overridingId === b.id}
                        >
                          {overridingId === b.id ? "Saving..." : "Override"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </section>
        )}
      </div>
    </div>
  );
}
