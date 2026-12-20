import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// В Docker первая загрузка аналитики читает несколько МБ фикстур и ленивые модули.
// Ждём появления реальных элементов, не отключая и не ослабляя сами проверки.
configure({ asyncUtilTimeout: 10_000 });

afterEach(cleanup);
vi.stubGlobal('scrollTo', vi.fn(() => Promise.resolve()));   // как в новых Chrome
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
Element.prototype.setPointerCapture = vi.fn();
vi.mock('../src/components/middle/Chart', () => ({
  axis: () => ({}),
  Chart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));
