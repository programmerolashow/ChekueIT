import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { initFirebase } from './lib/firebase';
import './index.css';

const root = createRoot(document.getElementById('root')!);

function ConfigError({ message }: { message: string }) {
  return (
    <main className="min-h-dvh flex items-center justify-center p-6 bg-canvas text-ink">
      <div className="max-w-md text-center">
        <h1 className="text-lg font-semibold">ChekueIT can't start</h1>
        <p className="text-sm text-ink-muted mt-2">{message}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-5 h-11 px-5 rounded-full bg-brand text-brand-ink text-sm font-medium"
        >
          Try again
        </button>
      </div>
    </main>
  );
}

initFirebase()
  .then(() => root.render(<App />))
  .catch((err: unknown) => {
    console.error('Startup failed:', err);
    root.render(<ConfigError message={err instanceof Error ? err.message : 'Unable to load configuration.'} />);
  });
