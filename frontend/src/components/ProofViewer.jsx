import { useState } from "react";
import { fetchProofViewUrl } from "../api";

function formatShortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getLocationBadge(status) {
  if (status === "provided") {
    return { cls: "badge-delivered", text: "Location provided" };
  }
  if (status === "denied") {
    return { cls: "badge-pending", text: "Location denied" };
  }
  if (status === "unavailable") {
    return { cls: "badge-pending", text: "Location unavailable" };
  }
  return null;
}

export default function ProofViewer({ bundle, buttonLabel = "View proof photo" }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [proof, setProof] = useState(null);

  const locBadge = getLocationBadge(bundle.proofLocationStatus);

  async function handleToggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setLoading(true);
    setErrorMsg("");
    try {
      const data = await fetchProofViewUrl(bundle.id);
      setProof(data);
    } catch (err) {
      setErrorMsg(err.message || "Could not load proof photo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="stack-sm">
      <div className="row-between">
        <div className="row-gap-sm">
          <span
            role="status"
            className={`badge ${bundle.hasProof ? "badge-received" : "badge-pending"}`}
          >
            {bundle.hasProof ? "Photo proof saved" : "No photo"}
          </span>
          {locBadge && (
            <span role="status" className={`badge ${locBadge.cls}`}>
              {locBadge.text}
            </span>
          )}
        </div>

        {bundle.hasProof && (
          <button
            type="button"
            className="btn btn-tertiary btn-sm"
            onClick={handleToggle}
            disabled={loading}
          >
            <span className="material-symbols-outlined icon-sm" aria-hidden="true">
              {open ? "visibility_off" : "photo_camera"}
            </span>
            <span>{loading ? "Loading..." : open ? "Hide proof" : buttonLabel}</span>
          </button>
        )}
      </div>

      {bundle.proofAt && (
        <span className="t-body-md text-muted">
          Proof recorded {formatShortTime(bundle.proofAt)}
        </span>
      )}

      {open && (
        <div className="sub-box" style={{ gap: "10px" }}>
          {loading ? (
            <p className="t-body-md text-muted">Loading private proof link...</p>
          ) : errorMsg ? (
            <div className="banner-inline warning" role="alert">
              <span>{errorMsg}</span>
            </div>
          ) : proof ? (
            <>
              <img
                src={proof.viewUrl}
                alt="Handover proof items"
                style={{
                  width: "100%",
                  maxHeight: "260px",
                  objectFit: "cover",
                  borderRadius: "8px",
                  border: "1px solid var(--line)",
                }}
              />
              {proof.proofLocationStatus === "provided" &&
              proof.proofLat !== undefined &&
              proof.proofLng !== undefined ? (
                <div className="row-between">
                  <span className="t-body-md text-muted tabular-nums">
                    GPS: {Number(proof.proofLat).toFixed(5)}, {Number(proof.proofLng).toFixed(5)}
                    {proof.proofAccuracyM !== undefined ? ` (±${proof.proofAccuracyM}m)` : ""}
                  </span>
                  <a
                    href={`https://maps.google.com/?q=${proof.proofLat},${proof.proofLng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="t-label-md text-primary-dark"
                  >
                    Open map
                  </a>
                </div>
              ) : (
                <span className="t-body-md text-muted">
                  Location status: {proof.proofLocationStatus || "not provided"}
                </span>
              )}
              <span className="t-body-md text-muted">
                Supporting evidence captured at {formatShortTime(proof.proofAt)} (server time).
              </span>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
