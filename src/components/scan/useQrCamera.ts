import jsQR from 'jsqr';
import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraState = 'idle' | 'starting' | 'scanning' | 'error';

/** Real timings from this device, shown to the user and kept for the QR performance report. */
export interface QrScanMetrics {
  engine: 'native' | 'jsqr';
  /** start() → first video frame ready. */
  cameraInitMs: number | null;
  /** first frame ready → code detected. */
  timeToDecodeMs: number | null;
  /** Mean time of one decode attempt. */
  avgDecodeMs: number | null;
  attempts: number;
}

const DECODE_INTERVAL_MS = 120; // jsQR: ~8 decodes/s, responsive without cooking the phone
const NATIVE_INTERVAL_MS = 60; // BarcodeDetector is native and much cheaper
const MAX_DECODE_SIDE = 640; // jsQR works on the centre crop, downscaled to this size
const CROP = 0.8; // the viewfinder covers the centre of the frame

interface NativeDetector {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}

/** Chrome on Android/macOS and Safari 17+ ship a native QR detector; others fall back to jsQR. */
async function createNativeDetector(): Promise<NativeDetector | null> {
  const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): NativeDetector; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!BD) return null;
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? [];
    if (!formats.includes('qr_code')) return null;
    return new BD({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

function describeCameraError(err: unknown): string {
  if (!window.isSecureContext) return 'The camera needs a secure (HTTPS) connection. Open ChekueIT over https:// to scan.';
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera permission was denied. Allow camera access for this site in your browser settings, or upload a photo of the QR code instead.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device. Upload a photo or PDF instead.';
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close it and try again.';
  return `Camera unavailable${err instanceof Error && err.message ? `: ${err.message}` : ''}. Upload a photo instead.`;
}

/**
 * Live QR scanning.
 * - Native BarcodeDetector when available, else jsQR on a reused canvas,
 *   cropped to the viewfinder area and downscaled.
 * - One decode in flight at a time; stops on the first hit.
 * - Stops automatically on unmount and while the tab is hidden.
 * - Torch control on devices that support it.
 * `onDetect` is read through a ref, so the latest callback is always used.
 */
export function useQrCamera(onDetect: (payload: string, metrics: QrScanMetrics) => void) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDecodeRef = useRef(0);
  const busyRef = useRef(false);
  const tickRef = useRef(0);
  const detectorRef = useRef<NativeDetector | null>(null);
  const metricsRef = useRef<QrScanMetrics>({ engine: 'jsqr', cameraInitMs: null, timeToDecodeMs: null, avgDecodeMs: null, attempts: 0 });
  const startedAtRef = useRef(0);
  const firstFrameAtRef = useRef(0);
  const decodeTotalRef = useRef(0);
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;

  const [state, setState] = useState<CameraState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [engine, setEngine] = useState<'native' | 'jsqr' | null>(null);

  const stop = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    busyRef.current = false;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchOn(false);
    setTorchAvailable(false);
    setState((s) => (s === 'error' ? s : 'idle'));
  }, []);

  const found = useCallback(
    (payload: string) => {
      const now = performance.now();
      const m = metricsRef.current;
      m.timeToDecodeMs = Math.round(now - firstFrameAtRef.current);
      m.avgDecodeMs = m.attempts ? Math.round((decodeTotalRef.current / m.attempts) * 10) / 10 : null;
      navigator.vibrate?.(40);
      stop();
      onDetectRef.current(payload, { ...m });
    },
    [stop]
  );

  const decodeJsQr = useCallback((video: HTMLVideoElement): string | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const side = Math.min(video.videoWidth, video.videoHeight) * CROP;
    const sx = (video.videoWidth - side) / 2;
    const sy = (video.videoHeight - side) / 2;
    const out = Math.round(Math.min(MAX_DECODE_SIDE, side));
    if (!out) return null;
    if (canvas.width !== out) {
      canvas.width = out;
      canvas.height = out;
      ctxRef.current = null;
    }
    const ctx = (ctxRef.current ??= canvas.getContext('2d', { willReadFrequently: true }));
    if (!ctx) return null;
    ctx.drawImage(video, sx, sy, side, side, 0, 0, out, out);
    const img = ctx.getImageData(0, 0, out, out);
    // Inverted (light-on-dark) codes are rarer; try them every 4th decode only.
    tickRef.current = (tickRef.current + 1) % 4;
    const code = jsQR(img.data, out, out, { inversionAttempts: tickRef.current === 0 ? 'attemptBoth' : 'dontInvert' });
    return code?.data?.trim() || null;
  }, []);

  const loop = useCallback(
    (now: number) => {
      const video = videoRef.current;
      if (!video || !streamRef.current) return;
      rafRef.current = requestAnimationFrame(loop);
      const interval = detectorRef.current ? NATIVE_INTERVAL_MS : DECODE_INTERVAL_MS;
      if (busyRef.current || now - lastDecodeRef.current < interval || video.readyState < video.HAVE_ENOUGH_DATA) return;
      if (!firstFrameAtRef.current) {
        firstFrameAtRef.current = now;
        metricsRef.current.cameraInitMs = Math.round(now - startedAtRef.current);
      }
      lastDecodeRef.current = now;
      const t0 = performance.now();
      metricsRef.current.attempts++;
      const detector = detectorRef.current;
      if (detector) {
        busyRef.current = true;
        detector
          .detect(video)
          .then((codes) => {
            decodeTotalRef.current += performance.now() - t0;
            busyRef.current = false;
            const hit = codes.find((c) => c.rawValue?.trim());
            if (hit && streamRef.current) found(hit.rawValue.trim());
          })
          .catch(() => {
            // Some implementations fail on certain frames; fall back for the rest of the session.
            busyRef.current = false;
            detectorRef.current = null;
            metricsRef.current.engine = 'jsqr';
            setEngine('jsqr');
          });
        return;
      }
      const payload = decodeJsQr(video);
      decodeTotalRef.current += performance.now() - t0;
      if (payload) found(payload);
    },
    [decodeJsQr, found]
  );

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(describeCameraError(new DOMException('', 'NotFoundError')));
      setState('error');
      return;
    }
    setState('starting');
    startedAtRef.current = performance.now();
    firstFrameAtRef.current = 0;
    decodeTotalRef.current = 0;
    try {
      // Ask for the camera and prepare the detector at the same time.
      const [stream, detector] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            // Continuous autofocus where supported (ignored elsewhere).
            advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
          },
          audio: false,
        }),
        detectorRef.current ? Promise.resolve(detectorRef.current) : createNativeDetector(),
      ]);
      detectorRef.current = detector;
      metricsRef.current = { engine: detector ? 'native' : 'jsqr', cameraInitMs: null, timeToDecodeMs: null, avgDecodeMs: null, attempts: 0 };
      setEngine(detector ? 'native' : 'jsqr');
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      const track = stream.getVideoTracks()[0];
      const caps = (track?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorchAvailable(Boolean(caps.torch));
      setState('scanning');
      lastDecodeRef.current = 0;
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setError(describeCameraError(err));
      setState('error');
    }
  }, [loop]);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
    }
  }, [torchOn]);

  // Release the camera when the user switches apps/tabs; they can resume with one tap.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && streamRef.current) stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [stop]);

  return { videoRef, canvasRef, state, error, start, stop, torchAvailable, torchOn, toggleTorch, engine };
}
