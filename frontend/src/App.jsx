import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchBundles, fetchRequests } from "./api";
import { useAuth } from "./auth/AuthContext";
import ProtectedRoute from "./auth/ProtectedRoute";
import RoleRoute from "./auth/RoleRoute";
import AdminView from "./components/AdminView";
import AuthView from "./components/AuthView";
import BoardView from "./components/BoardView";
import ClaimModal from "./components/ClaimModal";
import CollectionPointView from "./components/CollectionPointView";
import DonorView from "./components/DonorView";
import PickupsView from "./components/PickupsView";
import PublicActivityView from "./components/PublicActivityView";
import ShelterView from "./components/ShelterView";

function getDefaultTabForUser(user) {
  if (!user) return "activity";
  if (user.status === "pending") return "activity";
  if (user.role === "donor") return "donate";
  if (user.role === "shelter") return "shelters";
  if (user.role === "admin") return "admin";
  return "board";
}

function getTabsForUser(user) {
  const tabs = [{ id: "activity", label: "Public Activity" }];
  if (!user) {
    tabs.push({ id: "login", label: "Log In / Sign Up" });
    return tabs;
  }

  if (user.status !== "approved") {
    return tabs;
  }

  tabs.push({ id: "board", label: "Board" });

  if (user.role === "donor") {
    tabs.push({ id: "donate", label: "My Donations" });
  }
  if (user.role === "volunteer") {
    tabs.push({ id: "pickups", label: "My Pickups" });
  }
  if (user.role === "shelter") {
    tabs.push({ id: "shelters", label: "Shelter Portal" });
  }
  if (user.role === "admin") {
    tabs.push({ id: "admin", label: "Admin" });
    tabs.push({ id: "collection", label: "Collection Points" });
    tabs.push({ id: "shelters", label: "Shelters" });
    tabs.push({ id: "donate", label: "Donations" });
  }

  return tabs;
}

export default function App() {
  const { user, role, status, isAuthenticated, loading: authLoading, logout } = useAuth();
  const [activeTab, setActiveTab] = useState("activity");
  const [authInitialMode, setAuthInitialMode] = useState("login");
  const [bundles, setBundles] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [banner, setBanner] = useState(null);
  const [claimingBundleId, setClaimingBundleId] = useState("");

  const showBanner = useCallback((type, text) => {
    setBanner({ type, text });
  }, []);

  const refreshBoard = useCallback(async () => {
    if (!isAuthenticated || status !== "approved") {
      setBundles([]);
      setRequests([]);
      return;
    }
    setLoadingBoard(true);
    setLoadError("");
    try {
      const [bundlesData, requestsData] = await Promise.all([
        fetchBundles(),
        fetchRequests(),
      ]);
      setBundles(bundlesData.bundles || []);
      setRequests(requestsData.requests || []);
    } catch (err) {
      setLoadError(err.message || "Could not load data from the API.");
    } finally {
      setLoadingBoard(false);
    }
  }, [isAuthenticated, status]);

  useEffect(() => {
    refreshBoard();
  }, [refreshBoard]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      if (activeTab !== "activity" && activeTab !== "login") {
        setActiveTab("activity");
      }
      return;
    }
    if (activeTab === "login") {
      setActiveTab(getDefaultTabForUser(user));
    }
  }, [authLoading, isAuthenticated, user, activeTab]);

  const requestsById = useMemo(() => {
    const map = {};
    for (const req of requests) {
      map[req.id] = req;
    }
    return map;
  }, [requests]);

  const claimingBundle = useMemo(
    () => bundles.find((b) => b.id === claimingBundleId) || null,
    [bundles, claimingBundleId]
  );

  const visibleTabs = useMemo(() => getTabsForUser(user), [user]);

  async function handleClaimSuccess(message) {
    setClaimingBundleId("");
    showBanner("success", message);
    await refreshBoard();
  }

  function handleAuthSuccess(loggedInUser) {
    setBanner(null);
    setActiveTab(getDefaultTabForUser(loggedInUser));
  }

  async function handleLogout() {
    await logout();
    setBanner(null);
    setBundles([]);
    setRequests([]);
    setActiveTab("activity");
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-inner">
          <div>
            <h1>Blanket Run</h1>
            <p className="subtitle">Winter relief stock, shelter needs, and conflict-safe pickups</p>
          </div>

          <div className="header-actions">
            {isAuthenticated && user && (
              <div className="user-pill">
                <span>{user.name}</span>
                <span className="badge badge-role">{role}</span>
                {status !== "approved" && (
                  <span className={`badge badge-${status}`}>{status}</span>
                )}
              </div>
            )}

            {isAuthenticated && status === "approved" && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={refreshBoard}
                disabled={loadingBoard}
              >
                {loadingBoard ? "Refreshing..." : "Refresh Board"}
              </button>
            )}

            {isAuthenticated && (
              <button type="button" className="btn btn-secondary" onClick={handleLogout}>
                Log Out
              </button>
            )}
          </div>
        </div>

        <nav className="tab-bar" aria-label="Main navigation">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => {
                if (tab.id === "login") setAuthInitialMode("login");
                setActiveTab(tab.id);
              }}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="main-content">
        {banner && (
          <div className={`alert alert-${banner.type} banner-row`} role="status">
            <span>{banner.text}</span>
            <button
              type="button"
              className="dismiss-btn"
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
            >
              ×
            </button>
          </div>
        )}

        {isAuthenticated && status === "pending" && (
          <div className="alert alert-pending" role="status">
            Your account is waiting for admin approval. You can view Public Activity while an
            administrator reviews your shelter profile.
          </div>
        )}

        {loadError && (
          <div className="alert alert-error" role="alert">
            {loadError}
          </div>
        )}

        {authLoading ? (
          <p className="empty-state">Checking your session...</p>
        ) : (
          <>
            {activeTab === "activity" && (
              <PublicActivityView
                isAuthenticated={isAuthenticated}
                onGoLogin={() => {
                  setAuthInitialMode("login");
                  setActiveTab("login");
                }}
                onGoSignup={() => {
                  setAuthInitialMode("signup");
                  setActiveTab("login");
                }}
              />
            )}

            {activeTab === "login" && !isAuthenticated && (
              <AuthView initialMode={authInitialMode} onAuthSuccess={handleAuthSuccess} />
            )}

            {activeTab === "board" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["donor", "volunteer", "shelter", "admin"]}>
                  <BoardView
                    bundles={bundles}
                    requests={requests}
                    requestsById={requestsById}
                    onStartClaim={(bundle) => {
                      setBanner(null);
                      setClaimingBundleId(bundle.id);
                    }}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}

            {activeTab === "donate" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["donor", "admin"]}>
                  <DonorView
                    requestsById={requestsById}
                    onRefreshBoard={refreshBoard}
                    onBanner={showBanner}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}

            {activeTab === "pickups" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["volunteer", "admin"]}>
                  <PickupsView
                    requestsById={requestsById}
                    onRefreshBoard={refreshBoard}
                    onBanner={showBanner}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}

            {activeTab === "shelters" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["shelter", "admin"]}>
                  <ShelterView
                    requests={requests}
                    requestsById={requestsById}
                    onRefreshBoard={refreshBoard}
                    onBanner={showBanner}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}

            {activeTab === "collection" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["admin"]}>
                  <CollectionPointView
                    bundles={bundles}
                    onRefreshBoard={refreshBoard}
                    onBanner={showBanner}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}

            {activeTab === "admin" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["admin"]}>
                  <AdminView
                    bundles={bundles}
                    requests={requests}
                    requestsById={requestsById}
                    onRefreshBoard={refreshBoard}
                    onBanner={showBanner}
                  />
                </RoleRoute>
              </ProtectedRoute>
            )}
          </>
        )}
      </main>

      {claimingBundle && (
        <ClaimModal
          bundle={claimingBundle}
          requests={requests}
          onClose={() => setClaimingBundleId("")}
          onClaimSuccess={handleClaimSuccess}
          onRefresh={refreshBoard}
        />
      )}
    </div>
  );
}
