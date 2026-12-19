import { useCallback, useEffect, useState } from "react";
import { addBundle, fetchDonations } from "../api";

const PRESET_DROP_OFFS = [
  "Indiranagar Metro Gate 2",
  "Koramangala 4th Block BDA Complex",
  "Jayanagar 4th Block Shopping Complex",
  "Malleswaram 8th Cross Hall",
  "HSR Layout Sector 2 Park",
];

function getDonationStep(item) {
  if (item.deliveryConfirmedAt) return 4;
  if (item.status === "delivered") return 3;
  if (item.status === "claimed") return 2;
  return 1;
}

function getDonationBadge(item) {
  if (item.deliveryConfirmedAt) return { cls: "badge-received", text: "Received" };
  if (item.status === "delivered") return { cls: "badge-delivered", text: "Delivered" };
  if (item.status === "claimed") return { cls: "badge-claimed", text: "Claimed" };
  return { cls: "badge-available", text: "Available" };
}

export default function DonorView({ requestsById, onRefreshBoard, onBanner }) {
  const [tab, setTab] = useState("post");
  const [selectedPoint, setSelectedPoint] = useState(PRESET_DROP_OFFS[0]);
  const [customPoint, setCustomPoint] = useState("");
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

  function stepQty(delta) {
    const cur = parseInt(quantity, 10) || 1;
    const next = Math.max(1, Math.min(500, cur + delta));
    setQuantity(String(next));
  }

  async function handleDonate(e) {
    e.preventDefault();
    setErrorMsg("");

    const pointName =
      selectedPoint === "__custom__" ? customPoint.trim() : selectedPoint;
    if (!pointName) {
      setErrorMsg("Please enter a drop-off collection point.");
      return;
    }

    setSubmitting(true);
    try {
      await addBundle({
        collectionPoint: pointName,
        itemType,
        quantity: quantity.trim(),
      });
      setCustomPoint("");
      setQuantity("20");
      onBanner("success", "Donation posted! Volunteers can now claim and deliver it.");
      await Promise.all([loadDonations(), onRefreshBoard()]);
      setTab("list");
    } catch (err) {
      setErrorMsg(err.message || "Could not submit donation.");
    } finally {
      setSubmitting(false);
    }
  }

  const postForm = (
    <section className="card">
      <div>
        <h2 className="t-headline-md">Post a donation</h2>
        <p className="t-body-md text-muted">
          List winter items at a drop-off point so a volunteer can deliver them.
        </p>
      </div>

      <form onSubmit={handleDonate} className="stack-col">
        <fieldset className="field" style={{ border: "none", padding: 0, margin: 0 }}>
          <legend className="field-label" style={{ marginBottom: "6px" }}>
            What are you donating?
          </legend>
          <div className="grid-2">
            <label className={`radio-tile ${itemType === "blanket" ? "selected" : ""}`}>
              <input
                type="radio"
                name="donorItemType"
                value="blanket"
                checked={itemType === "blanket"}
                onChange={(e) => setItemType(e.target.value)}
                disabled={submitting}
                className="sr-only"
              />
              <span className="material-symbols-outlined text-primary-dark" aria-hidden="true">
                bed
              </span>
              <span>Blankets</span>
            </label>

            <label className={`radio-tile ${itemType === "jacket" ? "selected" : ""}`}>
              <input
                type="radio"
                name="donorItemType"
                value="jacket"
                checked={itemType === "jacket"}
                onChange={(e) => setItemType(e.target.value)}
                disabled={submitting}
                className="sr-only"
              />
              <span className="material-symbols-outlined text-accent" aria-hidden="true">
                checkroom
              </span>
              <span>Jackets</span>
            </label>
          </div>
        </fieldset>

        <div className="field">
          <label htmlFor="donor-qty" className="field-label">
            How many items?
          </label>
          <div className="row-gap-sm" style={{ flexWrap: "nowrap" }}>
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Decrease quantity"
              onClick={() => stepQty(-1)}
              disabled={submitting}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                remove
              </span>
            </button>
            <input
              id="donor-qty"
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              className="input-control t-stat-md"
              style={{ textAlign: "center" }}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              disabled={submitting}
              required
            />
            <button
              type="button"
              className="btn btn-icon"
              aria-label="Increase quantity"
              onClick={() => stepQty(1)}
              disabled={submitting}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                add
              </span>
            </button>
          </div>
        </div>

        <label className="field">
          <span className="field-label">Drop-off / collection point</span>
          <select
            className="select-control"
            value={selectedPoint}
            onChange={(e) => setSelectedPoint(e.target.value)}
            disabled={submitting}
          >
            {PRESET_DROP_OFFS.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
            <option value="__custom__">Other collection point...</option>
          </select>
        </label>

        {selectedPoint === "__custom__" && (
          <label className="field">
            <span className="field-label">Collection point name</span>
            <input
              type="text"
              className="input-control"
              placeholder="e.g. Whitefield Metro Entrance"
              value={customPoint}
              onChange={(e) => setCustomPoint(e.target.value)}
              disabled={submitting}
              required
            />
          </label>
        )}

        <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
          <span className="material-symbols-outlined" aria-hidden="true">
            add_circle
          </span>
          <span>{submitting ? "Posting..." : "Post donation"}</span>
        </button>
      </form>
    </section>
  );

  const donationsList = (
    <section className="stack-col">
      <div className="row-between">
        <div>
          <h2 className="t-headline-md">My donations ({donations.length})</h2>
          <p className="t-body-md text-muted">Track every bundle from drop-off to shelter receipt.</p>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={loadDonations}
          disabled={loading}
          aria-label="Refresh donations"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            refresh
          </span>
        </button>
      </div>

      {loading ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">Loading your donations...</p>
        </div>
      ) : donations.length === 0 ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">Your first donation will appear here.</p>
        </div>
      ) : (
        <div className="stack-col">
          {donations.map((item) => {
            const shelter = item.assignedRequestId
              ? requestsById[item.assignedRequestId]
              : null;
            const badge = getDonationBadge(item);
            const step = getDonationStep(item);

            return (
              <article key={item.id} className="card">
                <div className="card-head">
                  <div>
                    <h3 className="t-headline-md tabular-nums">
                      {item.quantity} {item.itemType}
                      {item.quantity === 1 ? "" : "s"}
                    </h3>
                    <div className="row-gap-sm" style={{ marginTop: "4px" }}>
                      <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                        location_on
                      </span>
                      <span className="t-body-md text-muted">{item.collectionPoint}</span>
                    </div>
                  </div>
                  <span role="status" className={`badge ${badge.cls}`}>
                    {badge.text}
                  </span>
                </div>

                {/* 4-Step Progress Timeline */}
                <div className="stack-sm" style={{ gap: "4px" }}>
                  <div className="step-bars-4">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className={`step-bar ${step >= n ? "done" : ""}`} />
                    ))}
                  </div>
                  <div className="step-bars-4 t-body-md text-muted" style={{ fontSize: "12px" }}>
                    <span className={step >= 1 ? "text-ink" : ""}>Posted</span>
                    <span className={step >= 2 ? "text-ink" : ""}>Claimed</span>
                    <span className={step >= 3 ? "text-ink" : ""}>Delivered</span>
                    <span className={step >= 4 ? "text-ink" : ""} style={{ textAlign: "right" }}>
                      Received
                    </span>
                  </div>
                </div>

                {shelter && (
                  <p className="t-body-md text-muted">
                    Destination: <strong>{shelter.shelterName}</strong>
                    {item.deliveryConfirmedAt &&
                      ` · Delivered and confirmed (${new Date(item.deliveryConfirmedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })})`}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div className="stack-col">
      <div>
        <h1 className="t-headline-lg">Donate</h1>
        <p className="t-body-md text-muted">
          Post winter items for volunteer pickup or check your donations.
        </p>
      </div>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Mobile Tabs */}
      <div className="mobile-only-tabs">
        <div role="tablist" aria-label="Donate or view list" className="tabs-bar" style={{ marginBottom: "16px" }}>
          <button
            role="tab"
            type="button"
            aria-selected={tab === "post"}
            className={`tab-item ${tab === "post" ? "active" : ""}`}
            onClick={() => setTab("post")}
          >
            Post donation
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === "list"}
            className={`tab-item ${tab === "list" ? "active" : ""}`}
            onClick={() => setTab("list")}
          >
            My list ({donations.length})
          </button>
        </div>

        {tab === "post" ? postForm : donationsList}
      </div>

      {/* Desktop Two-Column */}
      <div className="desktop-only-grid two-col-desktop">
        {postForm}
        {donationsList}
      </div>
    </div>
  );
}
