// Electron's capturePage can reject with "UnknownVizError" when the compositor has no frame to
// copy yet (seen under Xvfb with software GL, where the first frames come late). Asking again a
// moment later gets the next frame, so every capture goes through this short retry.

export const CAPTURE_TRIES = 4;
export const CAPTURE_RETRY_MS = 250;

/** Runs `capture`, retrying a rejected capture up to `tries` times in all; the last error is rethrown. */
export async function captureRetrying<T>(capture: () => Promise<T>, tries = CAPTURE_TRIES, waitMs = CAPTURE_RETRY_MS): Promise<T> {
  let last: unknown = new Error('capture was never attempted');
  for (let i = 0; i < tries; i++) {
    try {
      return await capture();
    } catch (e) {
      last = e;
      if (i + 1 < tries) await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw last;
}
