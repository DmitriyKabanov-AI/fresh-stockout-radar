import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { server } from '@/mocks/server';

// ECharts needs real layout; in jsdom we render a labelled placeholder instead.
vi.mock('@/components/EChart', () => ({
  EChart: () => <div data-testid="echart" />,
}));

// matchMedia mock with a live reduced-motion flag; listeners are notified on change
// (Framer Motion caches the preference and updates it through these listeners).
let reduced = false;
const listeners = new Set<() => void>();
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    get matches() {
      return query.includes('prefers-reduced-motion') ? reduced : false;
    },
    media: query,
    onchange: null,
    addListener: (cb: () => void) => listeners.add(cb),
    removeListener: (cb: () => void) => listeners.delete(cb),
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
    dispatchEvent: () => false,
  }),
});
(globalThis as unknown as { __setReducedMotion: (v: boolean) => void }).__setReducedMotion = (v: boolean) => {
  reduced = v;
  listeners.forEach((cb) => cb());
};

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
window.scrollTo = () => {};

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
