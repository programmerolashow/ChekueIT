import type { UnifiedVerificationRecord } from '../types/security';
import { ScanPage } from './scan/ScanPage';
import { UrlScanPanel, type SaveReportFn } from './scan/UrlScanPanel';
import { Globe, Lock, ShieldAlert, Calendar } from './ui/icons';

export function UrlCheckerView({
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
      title="Check a link"
      description="Find out where a link really goes and whether it's phishing, before anyone opens it."
      resetLabel="Check another link"
      onSelectReport={onSelectReport}
      checks={[
        { icon: Globe, title: 'Real destination', text: 'Follows up to 5 redirects from our server, blocking private networks.' },
        { icon: ShieldAlert, title: 'Threat feeds', text: 'URLhaus, OpenPhish and, when configured, Google Safe Browsing and VirusTotal.' },
        { icon: Calendar, title: 'Domain age & look-alikes', text: 'Newly registered domains, homograph tricks, shorteners and risky TLDs.' },
        { icon: Lock, title: 'Login & payment traps', text: 'Password, card, BVN, NIN and OTP fields on the page, and forms posting elsewhere.' },
      ]}
      renderPanel={(onResult, recheck) => <UrlScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={onResult} recheck={recheck} />}
    />
  );
}
