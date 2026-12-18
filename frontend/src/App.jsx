import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import ProfileView from "./components/ProfileView";
import PublicActivityView from "./components/PublicActivityView";
import ShelterView from "./components/ShelterView";

function getDefaultTabForUser(user) {
  if (!user) return "activity";
  if (user.status === "pending" || user.status === "rejected") return "pending";
  if (user.role === "donor") return "donate";
  if (user.role === "shelter") return "shelters";
  if (user.role === "admin") return "admin";
  return "board";
}

function getTabsForUser(user) {
  if (!user) {
    return [
      { id: "activity", label: "Impact", icon: "leaderboard" },
      { id: "login", label: "Log in", icon: "login" },
      { id: "signup", label: "Sign up", icon: "person_add" },
    ];
  }

  if (user.status !== "approved") {
    return [
      { id: "pending", label: "Status", icon: "hourglass_top" },
      { id: "activity", label: "Impact", icon: "leaderboard" },
    ];
  }

  if (user.role === "donor") {
    return [
      { id: "donate", label: "Donate", icon: "volunteer_activism" },
      { id: "board", label: "Board", icon: "dashboard" },
      { id: "activity", label: "Impact", icon: "leaderboard" },
    ];
  }

  if (user.role === "volunteer") {
    return [
      { id: "board", label: "Board", icon: "dashboard" },
      { id: "pickups", label: "My Pickups", icon: "local_shipping" },
      { id: "activity", label: "Impact", icon: "leaderboard" },
    ];
  }

  if (user.role === "shelter") {
    return [
      { id: "shelters", label: "Shelter", icon: "home" },
      { id: "board", label: "Board", icon: "dashboard" },
      { id: "activity", label: "Impact", icon: "leaderboard" },
    ];
  }

  if (user.role === "admin") {
    return [
      { id: "admin", label: "Admin", icon: "admin_panel_settings" },
      { id: "collection", label: "Stock", icon: "inventory_2" },
      { id: "board", label: "Board", icon: "dashboard" },
      { id: "activity", label: "Impact", icon: "leaderboard" },
    ];
  }

  return [{ id: "activity", label: "Impact", icon: "leaderboard" }];
}

export default function App() {
  const { user, role, status, isAuthenticated, loading: authLoading, logout, refreshUser } =
    useAuth();
  const [activeTab, setActiveTab] = useState("activity");
  const [authInitialMode, setAuthInitialMode] = useState("login");
  const [bundles, setBundles] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [banner, setBanner] = useState(null);
  const [claimingBundleId, setClaimingBundleId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  const showBanner = useCallback((type, text, actionLabel = "", actionTab = "") => {
    setBanner({ type, text, actionLabel, actionTab });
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
      if (activeTab !== "activity" && activeTab !== "login" && activeTab !== "signup") {
        setActiveTab("activity");
      }
      return;
    }
    if (activeTab === "login" || activeTab === "signup") {
      setActiveTab(getDefaultTabForUser(user));
    }
  }, [authLoading, isAuthenticated, user, activeTab]);

  useEffect(() => {
    function handleOutsideClick(e) {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("click", handleOutsideClick);
    return () => document.removeEventListener("click", handleOutsideClick);
  }, [menuOpen]);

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

  function selectNavTab(tabId) {
    setMenuOpen(false);
    if (tabId === "login") {
      setAuthInitialMode("login");
    } else if (tabId === "signup") {
      setAuthInitialMode("signup");
    }
    setActiveTab(tabId);
  }

  async function handleClaimSuccess(message) {
    setClaimingBundleId("");
    showBanner("success", message, "See My Pickups", "pickups");
    await refreshBoard();
  }

  function handleAuthSuccess(loggedInUser) {
    setBanner(null);
    setActiveTab(getDefaultTabForUser(loggedInUser));
  }

  async function handleLogout() {
    setMenuOpen(false);
    await logout();
    setBanner(null);
    setBundles([]);
    setRequests([]);
    setActiveTab("activity");
  }

  const firstName = user?.name ? user.name.trim().split(/\s+/)[0] : "Account";
  const isAuthScreen = activeTab === "login" || activeTab === "signup";

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="topbar-inner">
          <button
            type="button"
            className="brand-btn"
            onClick={() => selectNavTab(isAuthenticated ? getDefaultTabForUser(user) : "activity")}
          >
            <span className="brand-mark">
              <span className="material-symbols-outlined" aria-hidden="true">
                volunteer_activism
              </span>
            </span>
            <span className="t-headline-md">Blanket Run</span>
          </button>

          {/* Desktop Navigation Tabs */}
          <nav className="desktop-nav" aria-label="Main navigation">
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`desktop-nav-btn ${activeTab === tab.id ? "active" : ""}`}
                onClick={() => selectNavTab(tab.id)}
              >
                <span className="material-symbols-outlined icon-sm" aria-hidden="true">
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>

          {/* Right Action / Profile Dropdown */}
          <div className="topbar-right" ref={menuRef}>
            {!isAuthenticated ? (
              <button
                type="button"
                className="btn btn-tertiary btn-sm"
                onClick={() =>
                  selectNavTab(isAuthScreen ? "activity" : "login")
                }
              >
                {isAuthScreen ? "Impact" : "Sign in"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-tertiary btn-sm"
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  onClick={() => setMenuOpen((prev) => !prev)}
                >
                  <span className="material-symbols-outlined text-primary" aria-hidden="true">
                    account_circle
                  </span>
                  <span>{firstName}</span>
                  <span className="material-symbols-outlined icon-sm text-muted" aria-hidden="true">
                    expand_more
                  </span>
                </button>

                {menuOpen && (
                  <div className="profile-menu" role="menu">
                    <div className="profile-menu-head">
                      <div>
                        <div className="t-label-md">{user?.name}</div>
                        <div className="t-body-md text-muted" style={{ fontSize: "12px" }}>
                          {user?.email}
                        </div>
                      </div>
                      <span
                        className={`badge ${
                          status === "approved" ? "badge-available" : `badge-${status}`
                        }`}
                      >
                        {role}
                      </span>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      className="profile-menu-item"
                      onClick={() => selectNavTab("profile")}
                    >
                      <span className="material-symbols-outlined text-muted" aria-hidden="true">
                        person
                      </span>
                      <span>Profile &amp; Settings</span>
                    </button>

                    {role === "admin" && status === "approved" && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="profile-menu-item"
                          onClick={() => selectNavTab("shelters")}
                        >
                          <span className="material-symbols-outlined text-muted" aria-hidden="true">
                            home
                          </span>
                          <span>Shelter Requests</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="profile-menu-item"
                          onClick={() => selectNavTab("donate")}
                        >
                          <span className="material-symbols-outlined text-muted" aria-hidden="true">
                            volunteer_activism
                          </span>
                          <span>Donations</span>
                        </button>
                      </>
                    )}

                    <div className="profile-menu-divider">
                      <button
                        type="button"
                        role="menuitem"
                        className="profile-menu-item danger"
                        onClick={handleLogout}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">
                          logout
                        </span>
                        <span>Log out</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Status Banner */}
      {banner && (
        <div className={`banner-bar ${banner.type}`} role="status">
          <div className="banner-bar-inner">
            <div className="row-gap-sm">
              <span className="material-symbols-outlined" aria-hidden="true">
                {banner.type === "error" ? "error" : "check_circle"}
              </span>
              <span className="t-label-md">{banner.text}</span>
              {banner.actionLabel && banner.actionTab && (
                <button
                  type="button"
                  className="link-btn"
                  style={{ color: "inherit", textDecoration: "underline", minHeight: "32px" }}
                  onClick={() => {
                    const target = banner.actionTab;
                    setBanner(null);
                    selectNavTab(target);
                  }}
                >
                  {banner.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              className="btn btn-icon"
              style={{ border: "none", background: "transparent", color: "inherit" }}
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="main-wrap">
        {loadError && (
          <div className="banner-inline error" role="alert">
            <span>{loadError}</span>
            <button type="button" className="link-btn" onClick={refreshBoard}>
              Try again
            </button>
          </div>
        )}

        {authLoading ? (
          <div className="card empty-card">
            <p className="t-body-md text-muted">Checking your session...</p>
          </div>
        ) : (
          <>
            {activeTab === "activity" && (
              <PublicActivityView
                isAuthenticated={isAuthenticated}
                onGoLogin={() => selectNavTab("login")}
                onGoSignup={() => selectNavTab("signup")}
              />
            )}

            {isAuthScreen && !isAuthenticated && (
              <AuthView initialMode={authInitialMode} onAuthSuccess={handleAuthSuccess} />
            )}

            {activeTab === "pending" && isAuthenticated && (
              <div className="narrow-wrap">
                <section className="card card-lg empty-card" role="status">
                  <span
                    className="circle-icon-box"
                    style={{
                      width: "52px",
                      height: "52px",
                      background:
                        status === "rejected"
                          ? "var(--status-rejected-bg)"
                          : "var(--status-pending-bg)",
                      color:
                        status === "rejected"
                          ? "var(--status-rejected-text)"
                          : "var(--status-pending-text)",
                    }}
                  >
                    <span className="material-symbols-outlined icon-lg" aria-hidden="true">
                      {status === "rejected" ? "block" : "hourglass_top"}
                    </span>
                  </span>

                  <h1 className="t-headline-lg">
                    {status === "rejected"
                      ? "Your account was not approved"
                      : "Your account is waiting for admin approval."}
                  </h1>
                  <p className="t-body-md text-muted">
                    {status === "rejected"
                      ? "Please contact a Blanket Run coordinator if you believe this is a mistake."
                      : "We will unlock shelter requests and incoming delivery features once an admin approves your shelter."}
                  </p>

                  <div className="grid-2" style={{ width: "100%", paddingTop: "6px" }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-full"
                      onClick={async () => {
                        const updated = await refreshUser();
                        if (updated && updated.status === "approved") {
                          setActiveTab(getDefaultTabForUser(updated));
                        }
                      }}
                    >
                      Check again
                    </button>
                    <button type="button" className="btn btn-tertiary btn-full" onClick={handleLogout}>
                      Log out
                    </button>
                  </div>
                </section>
              </div>
            )}

            {activeTab === "profile" && (
              <ProtectedRoute>
                <ProfileView bundles={bundles} requests={requests} onLogout={handleLogout} />
              </ProtectedRoute>
            )}

            {activeTab === "board" && (
              <ProtectedRoute>
                <RoleRoute allowedRoles={["donor", "volunteer", "shelter", "admin"]}>
                  <BoardView
                    bundles={bundles}
                    requests={requests}
                    requestsById={requestsById}
                    loadingBoard={loadingBoard}
                    onRefreshBoard={refreshBoard}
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
                    onGoBoard={() => selectNavTab("board")}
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

      {/* Mobile Bottom Tab Bar */}
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`bottom-nav-btn ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => selectNavTab(tab.id)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              {tab.icon}
            </span>
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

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
