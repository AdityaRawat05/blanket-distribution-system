const STORAGE_KEY = "blanketRunVolunteer";

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `vol-${crypto.randomUUID()}`;
  }
  return `vol-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getSavedVolunteer() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { volunteerId: "", name: "" };
    const parsed = JSON.parse(raw);
    return {
      volunteerId: typeof parsed.volunteerId === "string" ? parsed.volunteerId : "",
      name: typeof parsed.name === "string" ? parsed.name : "",
    };
  } catch {
    return { volunteerId: "", name: "" };
  }
}

export function saveVolunteerName(name) {
  const trimmed = name.trim();
  const existing = getSavedVolunteer();
  const volunteer = {
    volunteerId: existing.volunteerId || generateId(),
    name: trimmed,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(volunteer));
  return volunteer;
}
