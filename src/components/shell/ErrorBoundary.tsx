import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from '../ui/icons';
import { Button, Card } from '../ui/primitives';

/**
 * Contains a crash to the current screen instead of blanking the whole app.
 * `resetKey` (the active page) clears the error when the user navigates away.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('View crashed:', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Card className="text-center py-12">
        <div className="size-12 rounded-full bg-risk-elevated-soft text-risk-elevated-ink flex items-center justify-center mx-auto mb-4">
          <AlertTriangle weight="bold" className="size-6" />
        </div>
        <h2 className="text-base font-semibold text-ink">This screen ran into a problem</h2>
        <p className="text-sm text-ink-muted mt-1 max-w-sm mx-auto">
          Your data is safe. Try again, or switch to another screen and come back.
        </p>
        <p className="font-mono text-xs text-ink-faint mt-3 break-all">{this.state.error.message}</p>
        <Button variant="secondary" icon={RefreshCw} className="mt-5" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </Card>
    );
  }
}
