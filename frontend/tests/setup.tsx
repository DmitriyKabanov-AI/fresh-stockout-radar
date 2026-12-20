import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(cleanup);
vi.stubGlobal('scrollTo', vi.fn(() => Promise.resolve()));   // как в новых Chrome
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
Element.prototype.setPointerCapture = vi.fn();
vi.mock('../src/components/middle/Chart', () => ({
  axis: () => ({}),
  Chart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));
