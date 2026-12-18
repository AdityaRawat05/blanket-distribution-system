import { useEffect, useState } from "react";
import { fetchDeliveries, fetchDonations, fetchPickups } from "../api";
import { useAuth } from "../auth/AuthContext";

function getInitials(name) {
  if (!name) return "BR";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function ProfileView({ bundles, requests, onLogout }) {
  const { user, role, status, refreshUser } = useAuth();
  const [roleItems, setRoleItems] = useState([]);
  const [loadingStats, setLoadingStats] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadRoleStats() {
      if (!user || status !== "approved") return;
      setLoadingStats(true);
      try {
        if (role === "volunteer") {
          const data = await fetchPickups();
          if (active) setRoleItems(data.pickups || []);
        } else if (role === "donor") {
          const data = await fetchDonations();
          if (active) setRoleItems(data.donations || []);
        } else if (role === "shelter") {
          const data = await fetchDeliveries();
          if (active) setRoleItems(data.deliveries || []);
        }
      } catch {
        // Non-blocking summary
      } finally {
        if (active) setLoadingStats(false);
      }
    }
    loadRoleStats();
    return () => {
      active = false;
    };
  }, [user, role, status]);

  const totalUnits = roleItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const completedCount = roleItems.filter((item) => item.status === "delivered").length;
  const openShelterNeeds = requests.filter(
    (r) => r.shelterUserId === user?.userId && r.status === "open"
  ).length;

  return (
    <div className="medium-wrap">
      <div className="stack-sm" style={{ gap: "4px" }}>
        <h1 className="t-headline-lg">Profile &amp; Settings</h1>
        <p className="t-body-md text-muted">
          Your role details, activity summary, and session controls.
        </p>
      </div>

      {/* Identity Card */}
      <section className="card" aria-labelledby="profile-heading">
        <div className="card-head">
          <div className="row-gap-sm" style={{ gap: "12px" }}>
            <span
              className="circle-icon-box t-headline-md"
              style={{
                width: "44px",
                height: "44px",
                background: "var(--page)",
                border: "1px solid var(--line)",
              }}
            >
              {getInitials(user?.name)}
            </span>
            <div>
              <h2 id="profile-heading" className="t-headline-md">
                {user?.name}
              </h2>
              <p className="t-body-md text-muted">{user?.email}</p>
            </div>
          </div>

          <span className={`badge badge-${status === "approved" ? "available" : status}`}>
            {role ? role.charAt(0).toUpperCase() + role.slice(1) : "User"}
          </span>
        </div>

        {user?.organizationName && (
          <div className="sub-box">
            <span className="t-label-md">Shelter organization</span>
            <span className="t-body-md text-muted">{user.organizationName}</span>
          </div>
        )}

        {/* Role Work Summary */}
        <div className="sub-box" style={{ gap: "10px" }}>
          <div className="row-between">
            <h3 className="t-label-md">Role work summary</h3>
            <span className="badge badge-role">{status}</span>
          </div>

          {status !== "approved" ? (
            <div className="stack-sm">
              <p className="t-body-md text-muted">
                {status === "pending"
                  ? "Your shelter account is waiting for admin approval."
                  : `Your account is ${status}.`}
              </p>
              <button type="button" className="btn btn-tertiary btn-sm" onClick={refreshUser}>
                Check approval status
              </button>
            </div>
          ) : loadingStats ? (
            <p className="t-body-md text-muted">Loading activity...</p>
          ) : role === "volunteer" ? (
            <div className="grid-2">
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{roleItems.length}</span>
                <span className="t-body-md text-muted">Total pickups</span>
              </div>
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{completedCount}</span>
                <span className="t-body-md text-muted">Delivered ({totalUnits} items)</span>
              </div>
            </div>
          ) : role === "donor" ? (
            <div className="grid-2">
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{roleItems.length}</span>
                <span className="t-body-md text-muted">Donations posted</span>
              </div>
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{totalUnits}</span>
                <span className="t-body-md text-muted">Items pledged</span>
              </div>
            </div>
          ) : role === "shelter" ? (
            <div className="grid-2">
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{openShelterNeeds}</span>
                <span className="t-body-md text-muted">Open needs</span>
              </div>
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">
                  {roleItems.filter((d) => d.deliveryConfirmedAt).length}
                </span>
                <span className="t-body-md text-muted">Receipts confirmed</span>
              </div>
            </div>
          ) : (
            <div className="grid-2">
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">{bundles.length}</span>
                <span className="t-body-md text-muted">Total bundles</span>
              </div>
              <div className="card" style={{ padding: "10px", gap: "2px" }}>
                <span className="t-stat-md tabular-nums">
                  {requests.filter((r) => r.status === "open").length}
                </span>
                <span className="t-body-md text-muted">Open shelter needs</span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Session Actions */}
      <button type="button" className="btn btn-destructive btn-full" onClick={onLogout}>
        <span className="material-symbols-outlined" aria-hidden="true">
          logout
        </span>
        <span>Log out</span>
      </button>
    </div>
  );
}
