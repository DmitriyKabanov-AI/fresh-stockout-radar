import { MotionConfig, useReducedMotion } from 'framer-motion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError } from '@/api/client';
import { ThemeProvider } from './theme';

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        refetchOnWindowFocus: false,
        // Do not hammer the API on client errors or a missing report; retry network blips twice.
        retry: (count, err) => {
          if (err instanceof ApiError && (err.kind === 'http' || err.kind === 'parse')) return false;
          return count < 2;
        },
        retryDelay: (n) => Math.min(800 * 2 ** n, 4000),
      },
    },
  });
}

/** Mirrors OS reduced-motion into <html data-reduced-motion> for CSS-only effects. */
function ReducedMotionFlag() {
  const reduce = useReducedMotion();
  useEffect(() => {
    document.documentElement.setAttribute('data-reduced-motion', String(!!reduce));
  }, [reduce]);
  return null;
}

export function Providers({ children, client }: { children: React.ReactNode; client?: QueryClient }) {
  const [qc] = useState(() => client ?? makeQueryClient());
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        {/* reducedMotion="user": transform animations are disabled when the OS asks for it. */}
        <MotionConfig reducedMotion="user">
          <ReducedMotionFlag />
          {children}
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
