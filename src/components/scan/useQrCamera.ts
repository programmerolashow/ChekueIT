import jsQR from 'jsqr';
import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraState = 'idle' | 'starting' | 'scanning' | 'error';

const DECODE_INTERVAL_MS = 120; // ~8 decodes/s: responsive without cooking the phone
const MAX_DECODE_WIDTH = 720; // downscale frames before jsQR; QR codes stay readable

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
 * Live QR scanning with getUserMedia + jsQR.
 * - Throttled, downscaled decoding (phones stay cool, battery lasts).
 * - Stops automatically on unmount and pauses while the tab is hidden.
 * - Exposes torch control on devices that support it.
 * `onDetect` is read through a ref, so the latest callback (and the context it
 * closes over) is always used.
 */
export function useQrCamera(onDetect: (payload: string) => void) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastDecodeRef = useRef(0);
  const tickRef = useRef(0);
  const onDetectRef = useRef(onDetect);
  onDetectRef.current = onDetect;

  const [state, setState] = useState<CameraState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const stop = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchOn(false);
    setTorchAvailable(false);
    setState((s) => (s === 'error' ? s : 'idle'));
  }, []);

  const loop = useCallback(
    (now: number) => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !streamRef.current) return;
      rafRef.current = requestAnimationFrame(loop);
      if (now - lastDecodeRef.current < DECODE_INTERVAL_MS || video.readyState < video.HAVE_ENOUGH_DATA) return;
      lastDecodeRef.current = now;

      const scale = Math.min(1, MAX_DECODE_WIDTH / video.videoWidth);
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      if (!w || !h) return;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);
      // Inverted (light-on-dark) codes are rarer; try them every 4th decode only.
      tickRef.current = (tickRef.current + 1) % 4;
      const code = jsQR(img.data, w, h, { inversionAttempts: tickRef.current === 0 ? 'attemptBoth' : 'dontInvert' });
      if (code?.data?.trim()) {
        navigator.vibrate?.(40);
        const payload = code.data.trim();
        stop();
        onDetectRef.current(payload);
      }
    },
    [stop]
  );

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(describeCameraError(new DOMException('', 'NotFoundError')));
      setState('error');
      return;
    }
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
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

  return { videoRef, canvasRef, state, error, start, stop, torchAvailable, torchOn, toggleTorch };
}
