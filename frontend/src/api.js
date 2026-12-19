import { getAccessToken } from "./auth/authService";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request(path, options = {}, { includeAuth = true } = {}) {
  if (!API_BASE) {
    throw new ApiError("VITE_API_URL is not configured.", 0);
  }

  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  if (includeAuth) {
    const token = await getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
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

export function fetchPublicActivity() {
  return request("/public/activity", {}, { includeAuth: false });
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

export function generateHandoverCode(bundleId) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/handover-code`, {
    method: "POST",
  });
}

export function deliverBundle(bundleId, payload) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/deliver`, {
    method: "POST",
    body: JSON.stringify(payload || {}),
  });
}

export function confirmReceipt(bundleId) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/confirm-receipt`, {
    method: "POST",
  });
}

export function fetchPickups() {
  return request("/pickups");
}

export function fetchDonations() {
  return request("/donations");
}

export function fetchDeliveries() {
  return request("/deliveries");
}

export function fetchAdminUsers() {
  return request("/admin/users");
}

export function updateUserStatus(userId, status) {
  return request(`/admin/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function assignBundle(bundleId, payload) {
  return request(`/admin/bundles/${encodeURIComponent(bundleId)}/assign`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function requestProofUploadUrl(bundleId, contentType = "image/jpeg") {
  return request(`/bundles/${encodeURIComponent(bundleId)}/proof-upload-url`, {
    method: "POST",
    body: JSON.stringify({ contentType }),
  });
}

export async function uploadProofToS3(uploadData, blob) {
  const formData = new FormData();
  const fields = uploadData?.fields || {};
  for (const [key, value] of Object.entries(fields)) {
    formData.append(key, value);
  }
  formData.append("file", blob, "proof.jpg");

  const response = await fetch(uploadData.url, {
    method: "POST",
    body: formData,
  });
  if (!response.ok) {
    throw new Error(`Photo storage rejected upload (${response.status}).`);
  }
}

export function recordBundleProof(bundleId, payload) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/proof`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchProofViewUrl(bundleId) {
  return request(`/bundles/${encodeURIComponent(bundleId)}/proof`);
}
