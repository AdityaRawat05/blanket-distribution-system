import { useCallback, useEffect, useState } from "react";
import { fetchPublicActivity } from "../api";

const SEASON_GOAL = 750;

export default function PublicActivityView({ isAuthenticated, onGoLogin, onGoSignup }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  const loadActivity = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetchPublicActivity();
      setData(res);
    } catch (err) {
      setErrorMsg(err.message || "Could not load public activity.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  const summary = data?.summary || {};
  const points = data?.collectionPoints || [];

  const availableUnits = Number(summary.availableUnits || 0);
  const claimedUnits = Number(summary.claimedUnits || 0);
  const deliveredUnits = Number(summary.deliveredUnits || 0);
  const sheltersServed = Number(summary.sheltersServed || 0);
  const totalGiven = availableUnits + claimedUnits + deliveredUnits;
  const progressPct = Math.min(100, Math.round((totalGiven / SEASON_GOAL) * 100));

  return (
    <div className="medium-wrap">
      {/* Hero Card */}
      <section className="card card-lg" aria-labelledby="impact-hero-title">
        <div className="row-between">
          <div className="stack-sm" style={{ gap: "4px" }}>
            <h1 id="impact-hero-title" className="t-headline-lg">
              Warm nights, delivered.
            </h1>
            <p className="t-body-lg text-muted">
              Real blankets and jackets reaching real shelters in Bengaluru.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-icon"
            onClick={loadActivity}
            disabled={loading}
            aria-label="Refresh impact stats"
            title="Refresh impact stats"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              refresh
            </span>
          </button>
        </div>

        {!isAuthenticated && (
          <div className="grid-2" style={{ paddingTop: "4px" }}>
            <button type="button" className="btn btn-tertiary btn-full" onClick={onGoLogin}>
              Sign in
            </button>
            <button type="button" className="btn btn-primary btn-full" onClick={onGoSignup}>
              Create account
            </button>
          </div>
        )}
      </section>

      {errorMsg && (
        <div className="banner-inline error" role="alert">
          <span>{errorMsg}</span>
          <button type="button" className="link-btn" onClick={loadActivity}>
            Try again
          </button>
        </div>
      )}

      {/* Three Big Stat Cards */}
      {loading && !data ? (
        <div className="card empty-card">
          <p className="t-body-md text-muted">Loading impact numbers...</p>
        </div>
      ) : (
        <>
          <section aria-label="Impact totals" className="grid-3">
            <article className="card" style={{ alignItems: "center", textAlign: "center", gap: "4px" }}>
              <span className="t-stat-lg tabular-nums">{totalGiven}</span>
              <span className="t-body-md text-muted">items given</span>
            </article>
            <article className="card" style={{ alignItems: "center", textAlign: "center", gap: "4px" }}>
              <span className="t-stat-lg tabular-nums">{deliveredUnits}</span>
              <span className="t-body-md text-muted">delivered</span>
            </article>
            <article className="card" style={{ alignItems: "center", textAlign: "center", gap: "4px" }}>
              <span className="t-stat-lg tabular-nums">{sheltersServed}</span>
              <span className="t-body-md text-muted">shelters</span>
            </article>
          </section>

          {/* Progress to Goal */}
          <section className="card" aria-labelledby="progress-heading">
            <div className="row-between">
              <h2 id="progress-heading" className="t-headline-md">
                Progress to goal
              </h2>
              <span className="t-stat-md text-primary-dark tabular-nums">{progressPct}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Winter drive progress to ${SEASON_GOAL} items`}
              className="progress-track"
            >
              <div className="progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <p className="t-body-md text-muted tabular-nums">
              {totalGiven} of {SEASON_GOAL} winter items pledged · {summary.openRequests ?? 0} open
              shelter requests
            </p>
          </section>

          {/* Drop-off Points */}
          <section className="stack-sm" aria-labelledby="dropoff-heading">
            <h2 id="dropoff-heading" className="t-headline-md">
              Drop-off points
            </h2>

            {points.length === 0 ? (
              <div className="card empty-card">
                <p className="t-body-md text-muted">
                  No available items waiting at public drop-off points right now.
                </p>
              </div>
            ) : (
              <div className="stack-sm">
                {points.map((pt) => (
                  <article key={pt.collectionPoint} className="card">
                    <header className="row-gap-sm">
                      <span className="material-symbols-outlined text-accent" aria-hidden="true">
                        location_on
                      </span>
                      <h3 className="t-label-lg">{pt.collectionPoint}</h3>
                    </header>
                    <div className="row-gap-sm" style={{ gap: "16px" }}>
                      <span className="row-gap-sm" style={{ gap: "6px" }}>
                        <span className="material-symbols-outlined text-primary" aria-hidden="true">
                          bed
                        </span>
                        <span className="t-body-lg tabular-nums">
                          <strong>{pt.availableBlankets}</strong> blankets
                        </span>
                      </span>
                      <span className="row-gap-sm" style={{ gap: "6px" }}>
                        <span className="material-symbols-outlined text-accent" aria-hidden="true">
                          checkroom
                        </span>
                        <span className="t-body-lg tabular-nums">
                          <strong>{pt.availableJackets}</strong> jackets
                        </span>
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
