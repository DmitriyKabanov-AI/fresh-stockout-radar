import { motion } from 'framer-motion';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useReport } from '@/api/queries';
import { DemoBadge, OfflineBanner } from '@/components/Banners';
import { cn } from '@/lib/cn';
import { fmt } from '@/lib/format';
import { pageVariants } from '@/lib/motion';
import { ThemeToggle } from './theme';

const NAV = [
  { to: '/', label: 'Overview', end: true },
  { to: '/risks', label: 'Risk list' },
  { to: '/stores', label: 'Stores' },
  { to: '/monitoring', label: 'Monitoring' },
  { to: '/about', label: 'About' },
];

function Logo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className="h-7 w-7 shrink-0">
      <rect width="32" height="32" rx="7" className="fill-accent" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="white" strokeWidth="2" opacity=".5" />
      <circle cx="16" cy="16" r="4.5" fill="none" stroke="white" strokeWidth="2" />
      <path d="M16 16 L24 9" stroke="white" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function RunInfo() {
  const { data } = useReport();
  if (!data) return null;
  return (
    <p className="hidden text-xs text-muted lg:block">
      Forecast for <span className="font-medium text-text">{fmt.date(data.target_date)}</span> · data as of{' '}
      {fmt.date(data.asof)}
    </p>
  );
}

export function Layout() {
  const location = useLocation();
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only-focusable fixed left-2 top-2 z-50 rounded bg-accent px-3 py-2 text-accent-fg"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-4 px-4">
          <NavLink
            to="/"
            className="flex items-center gap-2 font-semibold"
            aria-label="Fresh Stockout Radar, home"
          >
            <Logo />
            <span className="hidden whitespace-nowrap sm:inline">Fresh Stockout Radar</span>
          </NavLink>
          <nav aria-label="Main" className="hidden md:block">
            <NavItems />
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <RunInfo />
            <DemoBadge />
            <ThemeToggle />
          </div>
        </div>
        <nav aria-label="Main mobile" className="overflow-x-auto border-t border-border px-2 md:hidden">
          <NavItems />
        </nav>
      </header>
      <OfflineBanner />
      <motion.main
        id="main"
        key={location.pathname}
        variants={pageVariants}
        initial="initial"
        animate="animate"
        className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6"
        tabIndex={-1}
      >
        <Outlet />
      </motion.main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-[1400px] flex-wrap justify-between gap-2 px-4 py-4 text-xs text-muted">
          <span>Fresh Stockout Radar · portfolio project</span>
          <span>Data: FreshRetailNet-50K by Dingdong Inc., CC BY 4.0</span>
        </div>
      </footer>
    </div>
  );
}

function NavItems() {
  return (
    <ul className="flex items-center gap-1">
      {NAV.map((n) => (
        <li key={n.to}>
          <NavLink
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              cn(
                'block whitespace-nowrap rounded-sm px-3 py-2 text-sm font-medium transition-colors duration-fast',
                isActive ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-surface-2 hover:text-text',
              )
            }
          >
            {n.label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}
