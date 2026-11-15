import { Bug, CheckCircle2, Lightbulb, Loader2, MessageSquarePlus, Send, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  submitQuickFeedback,
  type FeedbackCategory,
  type FeedbackPriority,
} from '../lib/storageService';

export function QuickFeedbackModal({
  open,
  onClose,
  uid,
  defaultEmail,
  pageContext,
}: {
  open: boolean;
  onClose: () => void;
  uid: string | null;
  defaultEmail?: string | null;
  pageContext: string;
}) {
  const [category, setCategory] = useState<FeedbackCategory>('feature_request');
  const [priority, setPriority] = useState<FeedbackPriority>('medium');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [contactEmail, setContactEmail] = useState(defaultEmail || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    if (defaultEmail && !contactEmail) {
      setContactEmail(defaultEmail);
    }
  }, [defaultEmail]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const resetForm = () => {
    setSubject('');
    setMessage('');
    setError(null);
    setSubmittedId(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (subject.trim().length < 3) {
      setError('Please enter a subject of at least 3 characters.');
      return;
    }
    if (message.trim().length < 10) {
      setError('Please provide at least 10 characters of detail so the team can act on it.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitQuickFeedback({
        uid,
        contactEmail: contactEmail.trim() || undefined,
        category,
        severityOrPriority: priority,
        subject,
        message,
        pageContext,
      });
      setSubmittedId(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send feedback right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-[1px] print:hidden"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-feedback-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageSquarePlus className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />
            <div>
              <h2 id="quick-feedback-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quick Feedback
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Submit a feature request or report an issue directly to the ChekueIT team
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback modal"
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submittedId ? (
          <div className="p-6 text-center space-y-4">
            <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {category === 'bug_report' ? 'Bug Report Received' : 'Feature Request Received'}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto">
                Thank you for helping improve ChekueIT. Your submission has been logged for review.
              </p>
              <div className="pt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Reference: {submittedId}
              </div>
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Submit Another
              </button>
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  onClose();
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-md">
              <button
                type="button"
                onClick={() => setCategory('feature_request')}
                className={`flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded transition-colors ${
                  category === 'feature_request'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                <span>Feature Request</span>
              </button>
              <button
                type="button"
                onClick={() => setCategory('bug_report')}
                className={`flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded transition-colors ${
                  category === 'bug_report'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Bug className="w-3.5 h-3.5 text-red-500" />
                <span>Report a Bug</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={
                    category === 'bug_report'
                      ? 'e.g., QR camera fails to focus on Safari'
                      : 'e.g., Support batch CSV import for URLs'
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {category === 'bug_report' ? 'Severity' : 'Priority'}
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as FeedbackPriority)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {category === 'bug_report' ? 'Steps to Reproduce & Expected Behavior' : 'Feature Details & Use Case'}
                </label>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {message.length}/2000
                </span>
              </div>
              <textarea
                rows={4}
                required
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={
                  category === 'bug_report'
                    ? 'Describe what happened, what you expected, and any steps to reproduce...'
                    : 'Describe the workflow or security check you would like ChekueIT to support...'
                }
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Contact Email (Optional)
                </label>
                <input
                  type="email"
                  maxLength={254}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="you@organization.org"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="px-3 py-2 bg-slate-50 dark:bg-[#11192C] border border-slate-200 dark:border-slate-800 rounded-md text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                <span>Active Screen</span>
                <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{pageContext}</span>
              </div>
            </div>

            {error && (
              <div className="p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-md text-xs text-red-800 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#11192C] border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Feedback</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
