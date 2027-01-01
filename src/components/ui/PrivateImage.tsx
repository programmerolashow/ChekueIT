import { useEffect, useState } from 'react';
import { adminSession } from '../../lib/adminApi';
import { getAuthToken } from '../../lib/auth';

/** A picture that needs the sign-in token, so it is fetched and shown from memory. */
export function PrivateImage({ path, alt, asAdmin, className }: { path: string; alt: string; asAdmin?: boolean; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    void (async () => {
      try {
        const token = await getAuthToken();
        const unlock = asAdmin ? adminSession.get() : null;
        const res = await fetch(path, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(unlock ? { 'X-Admin-Session': unlock } : {}) } });
        if (!res.ok) throw new Error();
        const blob = await res.blob();
        if (!live) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path, asAdmin]);
  if (failed) return <span className="text-[13px] text-ink-muted">The picture could not be loaded.</span>;
  return url ? <img src={url} alt={alt} className={className} /> : <span aria-hidden className={`inline-block ${className ?? ''}`} />;
}
