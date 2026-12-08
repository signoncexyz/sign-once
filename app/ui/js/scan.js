// Camera QR scanning with jsQR (global, loaded by index.html). Frames are decoded locally; no pixel leaves the page.
const MAX_W = 720;

const REASONS = {
  NotAllowedError: "Camera access was blocked. Allow it in Windows settings, or use Paste or Open file instead.",
  NotFoundError: "No camera found on this computer. Use Paste or Open file instead.",
  NotReadableError: "The camera is in use by another program. Close it, or use Paste or Open file.",
  OverconstrainedError: "This camera cannot give a picture this app can read. Use Paste or Open file.",
};

/** Start the camera in `video`; call onText(string) for every decoded QR. Resolves a stop() function. */
export async function startCamera(video, onText, onError) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This window cannot use a camera. Use Paste or Open file instead.");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
  } catch (e) {
    throw new Error(REASONS[e?.name] ?? `Could not open the camera: ${e?.message ?? e}`);
  }
  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  await video.play();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let alive = true;
  let last = "";
  const tick = () => {
    if (!alive) return;
    if (video.readyState >= 2 && video.videoWidth) {
      const scale = Math.min(1, MAX_W / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const hit = globalThis.jsQR?.(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      if (hit?.data && hit.data !== last) {
        last = hit.data;
        try { onText(hit.data); } catch (e) { onError?.(e); }
      }
    }
    setTimeout(() => requestAnimationFrame(tick), 70);
  };
  requestAnimationFrame(tick);
  return () => {
    alive = false;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
}
