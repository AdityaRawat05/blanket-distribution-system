const MAX_EDGE_PX = 1600;
const TARGET_MAX_BYTES = 2 * 1024 * 1024;
const GEOLOCATION_TIMEOUT_MS = 8000;

/**
 * Resize and compress a browser image File to <= 1600px on the long edge and < 2 MB JPEG.
 */
export async function compressImageToJpeg(file) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read selected image."));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const longest = Math.max(width, height);
    const scale = longest > MAX_EDGE_PX ? MAX_EDGE_PX / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browser canvas is unavailable.");
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of [0.84, 0.7, 0.55, 0.42]) {
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", quality)
      );
      if (!blob) {
        throw new Error("Could not encode JPEG image.");
      }
      if (blob.size <= TARGET_MAX_BYTES || quality === 0.42) {
        return blob;
      }
    }
    throw new Error("Could not compress image.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Capture high-accuracy location at the moment of photo capture without blocking on failure.
 * Returns { locationStatus: 'provided'|'denied'|'unavailable', lat?, lng?, accuracyM? }.
 */
export function captureBrowserLocation() {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve({ locationStatus: "unavailable" });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          locationStatus: "provided",
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (err && err.code === 1) {
          resolve({ locationStatus: "denied" });
        } else {
          resolve({ locationStatus: "unavailable" });
        }
      },
      {
        enableHighAccuracy: true,
        timeout: GEOLOCATION_TIMEOUT_MS,
        maximumAge: 0,
      }
    );
  });
}
