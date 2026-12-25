import { useState } from 'react';
import { takeSharedLink } from '../../lib/pwa';
import { requestUrlAnalysis } from '../../lib/analysisApi';
import type { DocumentAnalysisReport, UnifiedVerificationRecord, UrlAnalysisReport, VerificationType } from '../../types/security';
import { AlertCircle, Globe, Link2, Paste } from '../ui/icons';
import { Button, Field, Input, Notice } from '../ui/primitives';
import type { RecheckRef } from './ScanPage';
import { AnalysisProgress, ContextDisclosure } from './ScanShared';

export type SaveReportFn = (
  type: VerificationType,
  subjectTitle: string,
  report: UrlAnalysisReport | DocumentAnalysisReport
) => Promise<UnifiedVerificationRecord>;

const URL_STEPS = [
  'Following redirects safely (private networks blocked)',
  'Checking TLS certificate and domain age',
  'Querying threat-intelligence feeds',
];

export function UrlScanPanel({
  authToken,
  onSaveReport,
  onResult,
  compact,
  recheck,
}: {
  authToken: string | null;
  onSaveReport: SaveReportFn;
  onResult: (record: UnifiedVerificationRecord) => void;
  compact?: boolean;
  recheck?: RecheckRef;
}) {
  // A link shared to ChekueIT from another app arrives prefilled (never auto-checked).
  const [url, setUrl] = useState(() => (compact ? '' : takeSharedLink() ?? ''));
  const [purpose, setPurpose] = useState('');
  const [expectedDomain, setExpectedDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canPaste = typeof navigator !== 'undefined' && Boolean(navigator.clipboard?.readText) && window.isSecureContext;

  const submit = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    const target = url.trim();
    if (!target || loading) return;
    setError(null);
    setLoading(true);
    try {
      const check = async () => {
        const report = await requestUrlAnalysis(target, { intendedPurpose: purpose, expectedDomain }, authToken);
        onResult(await onSaveReport('url', report.destinationDomain || target, report));
      };
      await check();
      if (recheck) recheck.current = check;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete the link check.');
    } finally {
      setLoading(false);
    }
  };

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) setUrl(text.slice(0, 4096));
    } catch {
      setError('Clipboard access was blocked. Long-press the field and paste instead.');
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Link to check" htmlFor="url-input" hint={compact ? undefined : 'Paste a link from an SMS, email, WhatsApp message or website.'}>
        <div className="flex gap-2">
          <Input
            id="url-input"
            leadingIcon={Link2}
            type="text"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={4096}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://…"
            className="font-mono"
          />
          {canPaste && (
            <Button variant="secondary" icon={Paste} onClick={() => void paste()} className="shrink-0" aria-label="Paste from clipboard">
              <span className="hidden sm:inline">Paste</span>
            </Button>
          )}
        </div>
      </Field>

      <ContextDisclosure
        description="Say what the link claims to be, so ChekueIT can flag a mismatched destination."
        filledCount={[purpose, expectedDomain].filter((v) => v.trim()).length}
      >
        <Field label="What is it for?" htmlFor="url-purpose">
          <Input id="url-purpose" value={purpose} maxLength={300} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Bank login, school fees payment" />
        </Field>
        <Field label="Official domain" htmlFor="url-domain">
          <Input
            id="url-domain"
            value={expectedDomain}
            maxLength={200}
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setExpectedDomain(e.target.value)}
            placeholder="e.g. gtbank.com"
            className="font-mono"
          />
        </Field>
      </ContextDisclosure>

      {error && (
        <Notice tone="critical" icon={AlertCircle}>
          {error}
        </Notice>
      )}

      {loading && <AnalysisProgress steps={URL_STEPS} />}

      <Button type="submit" variant="primary" size="lg" icon={Globe} loading={loading} disabled={!url.trim()} block>
        {loading ? 'Checking link…' : 'Check link'}
      </Button>
      {!compact && (
        <p className="text-xs text-ink-faint text-center">
          ChekueIT visits the link from its own server, so nothing opens on your device.
        </p>
      )}
    </form>
  );
}
