const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path, options = {}) {
  if (!API_BASE) {
    throw new ApiError("VITE_API_URL is not configured.", 0);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      (data && data.error) || `Request failed (${response.status}). Please try again.`;
    throw new ApiError(message, response.status);
  }

  return data;
}

export function fetchBundles() {
  return request("/bundles");
}

export function addBundle(payload) {
  return request("/bundles", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBundle(bundleId, payload) {
  return request(`/bundles/${encodeURIComponent(bundleId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchRequests() {
  return request("/requests");
}

export function addRequest(payload) {
  return request("/requests", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateRequest(requestId, payload) {
  return request(`/requests/${encodeURIComponent(requestId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function claimBundle(bundleId, payload) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/claim`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deliverBundle(bundleId) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/deliver`, {
    method: "POST",
  });
}

export function fetchPickups(volunteerId) {
  const qs = new URLSearchParams({ volunteerId }).toString();
  return request(`/pickups?${qs}`);
}
