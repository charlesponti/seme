import {
  HeadContent,
  Scripts,
  createRootRoute,
  Outlet,
  Link,
  useRouterState,
} from '@tanstack/react-router';
import appCss from '../styles.css?url';
import { ToastProvider } from '../components/ui/toast';
import { useState, useEffect } from 'react';
import { IdentityControl } from '../components/identity-control';
import { getApiKey, setApiKey, API_BASE, semeApi } from '../lib/api';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Seme Memory Dashboard' },
    ],
    links: [
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'icon', href: '/favicon-32.png', type: 'image/png', sizes: '32x32' },
      { rel: 'icon', href: '/favicon-16.png', type: 'image/png', sizes: '16x16' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Geist:ital,wght@0,100..900;1,100..900&family=Geist+Mono:wght@100..900&family=Geist+Pixel&display=swap',
      },
      { rel: 'stylesheet', href: appCss },
    ],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
});

function RootLayout() {
  // The key lives in sessionStorage, which the server can't see. Reading it during
  // the first render made SSR (gate) and the client (app) disagree, so hydration
  // failed and the gate flashed on every refresh. Start blank on both sides, then
  // read the key after mount.
  const [apiKey, setApiKeyState] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [chromeCounts, setChromeCounts] = useState<{ memories: number; entities: number } | null>(
    null,
  );
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  useEffect(() => {
    setApiKeyState(getApiKey());
    setReady(true);
    const handler = () => setApiKeyState(getApiKey());
    window.addEventListener('seme:unauthorized', handler);
    return () => window.removeEventListener('seme:unauthorized', handler);
  }, []);

  useEffect(() => {
    if (!apiKey) {
      setApiStatus('checking');
      setChromeCounts(null);
      return;
    }

    let active = true;
    async function refreshChrome() {
      setApiStatus((status) => (status === 'online' ? status : 'checking'));
      try {
        const [health, mems, ents] = await Promise.all([
          semeApi.health(),
          semeApi.memories({ limit: '1' }),
          semeApi.entities({ limit: '1' }),
        ]);
        if (!active) return;
        setApiStatus(health?.status === 'error' ? 'offline' : 'online');
        setChromeCounts({
          memories: typeof mems?.total === 'number' ? mems.total : 0,
          entities: typeof ents?.total === 'number' ? ents.total : 0,
        });
      } catch {
        if (!active) return;
        setApiStatus('offline');
        setChromeCounts(null);
      }
    }

    void refreshChrome();
    const timer = window.setInterval(refreshChrome, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [apiKey]);

  if (!ready) {
    return <div className="min-h-screen bg-background" />;
  }

  if (!apiKey) {
    return <PasswordGate onAuth={setApiKeyState} />;
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-50 h-12 border-b border-border bg-background px-6">
        <div className="mx-auto flex h-full max-w-7xl items-center gap-6">
          <Link to="/" className="flex shrink-0 items-center gap-3" aria-label="Seme dashboard">
            <img
              src="/logo-mark-black.svg"
              alt=""
              aria-hidden="true"
              width={22}
              height={22}
              className="h-[22px] w-[22px] shrink-0"
            />
            <h1 className="font-serif text-xl font-bold">Seme</h1>
          </Link>
          <nav className="flex min-w-0 gap-1 text-sm">
            {[
              { to: '/', label: 'Dashboard' },
              { to: '/memories', label: 'Memories' },
              { to: '/entities', label: 'Entities' },
              { to: '/graph', label: 'Graph' },
              { to: '/wiki', label: 'Wiki' },
              { to: '/tasks', label: 'Tasks' },
            ].map(({ to, label }) => (
              <Link
                key={to}
                to={to}
                className="px-3 py-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                activeProps={{ className: 'px-3 py-1.5 rounded-md text-foreground bg-accent' }}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-4">
            <div
              className="hidden items-center gap-3 font-mono text-[11px] leading-4 tabular-nums text-muted-foreground lg:flex"
              aria-live="polite"
            >
              <span className="flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    apiStatus === 'online'
                      ? 'bg-foreground'
                      : apiStatus === 'offline'
                        ? 'border border-foreground bg-background'
                        : 'border border-muted-foreground bg-background'
                  }`}
                />
                {apiStatus === 'online' ? 'API' : apiStatus === 'offline' ? 'API offline' : 'API'}
              </span>
              {chromeCounts && (
                <>
                  <span>{chromeCounts.memories.toLocaleString('en-US')} memories</span>
                  <span>{chromeCounts.entities.toLocaleString('en-US')} entities</span>
                </>
              )}
            </div>
            <IdentityControl />
          </div>
        </div>
      </header>
      <main
        className={
          pathname === '/graph'
            ? 'h-[calc(100dvh-3rem)] overflow-hidden'
            : 'mx-auto max-w-7xl px-6 py-8'
        }
      >
        <ToastProvider>
          <Outlet />
        </ToastProvider>
      </main>
    </div>
  );
}

function PasswordGate({ onAuth }: { onAuth: (key: string) => void }) {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(API_BASE + '/entities?limit=1', {
        headers: { Authorization: `Bearer ${password}` },
      });
      if (res.status === 401) {
        setError('Incorrect password');
        setSubmitting(false);
        return;
      }
      if (!res.ok) {
        setError(`Request failed (${res.status})`);
        setSubmitting(false);
        return;
      }
      setApiKey(password);
      onAuth(password);
    } catch (err: any) {
      setError(err?.message || 'Failed to verify password');
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl border border-border bg-card p-6"
      >
        <div className="flex items-center gap-3 mb-4">
          <img
            src="/favicon.svg"
            alt=""
            aria-hidden="true"
            width={48}
            height={48}
            className="h-12 w-12 shrink-0"
          />
          <h1 className="text-xl font-bold">Seme</h1>
        </div>
        <p className="text-sm text-muted-foreground mb-4">Enter gate password to continue.</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm mb-3"
          placeholder="Password"
        />
        <button
          type="submit"
          disabled={submitting || !password}
          className="w-full rounded-md bg-foreground text-background px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          {submitting ? 'Checking…' : 'Unlock'}
        </button>
        {error && <p className="text-sm text-muted-foreground mt-3">{error}</p>}
      </form>
    </div>
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="bg-background">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
