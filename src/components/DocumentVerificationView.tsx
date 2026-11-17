import type { DocumentContext } from '../lib/analysisApi';
import type { UnifiedVerificationRecord } from '../types/security';
import { DocumentScanPanel } from './scan/DocumentScanPanel';
import { ScanPage } from './scan/ScanPage';
import type { SaveReportFn } from './scan/UrlScanPanel';
import { Database, FileSearch, QrCode, ShieldCheck } from './ui/icons';

export function DocumentVerificationView({
  authToken,
  onSaveReport,
  onStartBulkDocumentUpload,
  onSelectReport,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onStartBulkDocumentUpload: (files: File[], options?: DocumentContext) => void;
  onSelectReport: (record: UnifiedVerificationRecord) => void;
}) {
  return (
    <ScanPage
      title="Verify a document"
      description="Check certificates, transcripts, IDs, letters and receipts for forgery and tampering."
      resetLabel="Verify another document"
      onSelectReport={onSelectReport}
      checks={[
        { icon: Database, title: 'Issuer registry', text: "The file's SHA-256 fingerprint is matched against records registered by issuing organisations." },
        { icon: FileSearch, title: 'Tampering signs', text: 'Text, layout and visual edits are analysed across up to 3 pages.' },
        { icon: QrCode, title: 'Embedded QR codes', text: 'Up to 5 codes inside the document are decoded and checked like links.' },
        { icon: ShieldCheck, title: 'Conservative verdicts', text: 'Verified requires an active registry match and a low risk score.' },
      ]}
      renderPanel={(onResult) => (
        <DocumentScanPanel authToken={authToken} onSaveReport={onSaveReport} onResult={onResult} onStartBulk={onStartBulkDocumentUpload} />
      )}
    />
  );
}
