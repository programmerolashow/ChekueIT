import type { UnifiedVerificationRecord } from '../types/security';
import { QrScanPanel } from './scan/QrScanPanel';
import { ScanPage } from './scan/ScanPage';
import type { SaveReportFn } from './scan/UrlScanPanel';
import { Camera, Globe, QrCode, ShieldAlert } from './ui/icons';

export function QrScannerView({
  authToken,
  onSaveReport,
  onSelectReport,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
}) {
  return (
    <ScanPage
      title="Scan a QR code"
      description="See what a QR code really does before you open it: payments, logins, Wi-Fi and more."
      resetLabel="Scan another code"
      onSelectReport={onSelectReport}
      checks={[
        { icon: Camera, title: 'Decoded on your device', text: 'Camera, photo, PDF (pages 1–5) or pasted text. Nothing is opened.' },
        { icon: QrCode, title: 'What it contains', text: 'Links, payment requests, Wi-Fi credentials and contact cards.' },
        { icon: ShieldAlert, title: 'Purpose mismatch', text: 'Flags codes that claim one thing but lead somewhere else.' },
        { icon: Globe, title: 'Full link forensics', text: 'Redirects, domain age, TLS and live threat-intelligence feeds.' },
      ]}
      renderPanel={(onResult, recheck) => <QrScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={onResult} recheck={recheck} />}
    />
  );
}
