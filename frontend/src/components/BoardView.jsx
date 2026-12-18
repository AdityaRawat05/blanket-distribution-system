import { useState } from "react";
import { useAuth } from "../auth/AuthContext";

function ItemIcon({ itemType }) {
  const isBlanket = itemType === "blanket";
  return (
    <span
      className={`material-symbols-outlined icon-md ${isBlanket ? "text-primary" : "text-accent"}`}
      aria-hidden="true"
    >
      {isBlanket ? "bed" : "checkroom"}
    </span>
  );
}

function getBundleBadge(status) {
  if (status === "available") return { cls: "badge-available", text: "Available" };
  if (status === "claimed") return { cls: "badge-claimed", text: "Claimed" };
  return { cls: "badge-delivered", text: "Delivered" };
}

export default function BoardView({
  bundles,
  requests,
  requestsById,
  loadingBoard,
  onRefreshBoard,
  onStartClaim,
}) {
  const { role, status } = useAuth();
  const [mobileTab, setMobileTab] = useState("supply");
  const [itemFilter, setItemFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const canClaim = role === "volunteer" && status === "approved";

  const filteredBundles = bundles.filter((b) => {
    const matchItem = itemFilter === "all" || b.itemType === itemFilter;
    const matchStatus = statusFilter === "all" || b.status === statusFilter;
    return matchItem && matchStatus;
  });

  const filteredRequests = requests.filter((r) => {
    return itemFilter === "all" || r.itemType === itemFilter;
  });

  const openRequests = requests.filter((r) => r.status === "open");

  const supplySection = (
    <section aria-label="Supply bundles" className="stack-col">
      <div className="row-between">
        <h2 className="t-headline-md">Supply ({filteredBundles.length})</h2>
        <span className="t-body-md text-muted">Collection points</span>
      </div>

      {filteredBundles.length === 0 ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">No bundles match these filters right now.</p>
        </div>
      ) : (
        <div className="stack-col">
          {filteredBundles.map((bundle) => {
            const badge = getBundleBadge(bundle.status);
            const assignedReq = bundle.assignedRequestId
              ? requestsById[bundle.assignedRequestId]
              : null;
            const hasMatchingOpenRequest = openRequests.some(
              (r) => r.itemType === bundle.itemType && r.quantityNeeded > 0
            );

            return (
              <article key={bundle.id} className="card">
                <header className="card-head">
                  <div>
                    <h3 className="t-headline-md">{bundle.collectionPoint}</h3>
                    <p className="t-body-md text-muted">Collection point</p>
                  </div>
                  <span role="status" className={`badge ${badge.cls}`}>
                    {badge.text}
                  </span>
                </header>

                <div className="row-gap-sm">
                  <ItemIcon itemType={bundle.itemType} />
                  <p className="t-stat-md tabular-nums">
                    {bundle.quantity} {bundle.itemType}
                    {bundle.quantity === 1 ? "" : "s"}
                  </p>
                </div>

                {assignedReq && (
                  <p className="t-body-md text-muted">
                    Assigned to: <strong>{assignedReq.shelterName}</strong>
                  </p>
                )}

                {canClaim && bundle.status === "available" && (
                  <footer className="card-foot" style={{ paddingTop: "12px" }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-full"
                      onClick={() => onStartClaim(bundle)}
                    >
                      {hasMatchingOpenRequest
                        ? `Claim ${bundle.itemType}s`
                        : `Claim (check needs)`}
                    </button>
                  </footer>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );

  const needsSection = (
    <section aria-label="Shelter needs" className="stack-col">
      <div className="row-between">
        <h2 className="t-headline-md">Needs ({openRequests.length} open)</h2>
        <span className="t-body-md text-muted">Shelters</span>
      </div>

      {filteredRequests.length === 0 ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">No shelter requests match this filter.</p>
        </div>
      ) : (
        <div className="stack-col">
          {filteredRequests.map((req) => {
            const isOpen = req.status === "open";
            return (
              <article key={req.id} className="card">
                <header className="card-head">
                  <div>
                    <h3 className="t-headline-md">{req.shelterName}</h3>
                    <p className="t-body-md text-muted">Shelter request</p>
                  </div>
                  <span role="status" className={`badge ${isOpen ? "badge-open" : "badge-closed"}`}>
                    {isOpen ? "Needs items" : "Fulfilled"}
                  </span>
                </header>

                <div className="row-gap-sm">
                  <ItemIcon itemType={req.itemType} />
                  <p className="t-stat-md tabular-nums">
                    {req.quantityNeeded} {req.itemType}
                    {req.quantityNeeded === 1 ? "" : "s"} needed
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div className="stack-col">
      {/* Page Header + Icon Refresh */}
      <div className="row-between">
        <h1 className="t-headline-lg">Board</h1>
        <button
          type="button"
          className="btn btn-icon"
          onClick={onRefreshBoard}
          disabled={loadingBoard}
          aria-label="Refresh board"
          title="Refresh board"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            refresh
          </span>
        </button>
      </div>

      {/* Filters */}
      <div className="grid-2">
        <label className="field">
          <span className="field-label text-muted">Item</span>
          <select
            className="select-control"
            value={itemFilter}
            onChange={(e) => setItemFilter(e.target.value)}
          >
            <option value="all">All items</option>
            <option value="blanket">Blankets</option>
            <option value="jacket">Jackets</option>
          </select>
        </label>

        <label className="field">
          <span className="field-label text-muted">Status</span>
          <select
            className="select-control"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="available">Available</option>
            <option value="claimed">Claimed</option>
            <option value="delivered">Delivered</option>
          </select>
        </label>
      </div>

      {/* Mobile Tabs: Supply / Needs */}
      <div className="mobile-only-tabs">
        <div role="tablist" aria-label="Board views" className="tabs-bar" style={{ marginBottom: "16px" }}>
          <button
            role="tab"
            type="button"
            aria-selected={mobileTab === "supply"}
            className={`tab-item ${mobileTab === "supply" ? "active" : ""}`}
            onClick={() => setMobileTab("supply")}
          >
            Supply
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={mobileTab === "needs"}
            className={`tab-item ${mobileTab === "needs" ? "active" : ""}`}
            onClick={() => setMobileTab("needs")}
          >
            Needs
          </button>
        </div>

        {mobileTab === "supply" ? supplySection : needsSection}
      </div>

      {/* Desktop Two-Column View */}
      <div className="desktop-only-grid two-col-desktop">
        {supplySection}
        {needsSection}
      </div>
    </div>
  );
}
