import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Suspense, useEffect } from 'react';
import { NavLink, useLocation, useOutlet } from 'react-router-dom';
import { useReport } from '../api/client';
import { Button, Message, PageSkeleton } from '../components/ui';
import { formatDay } from '../lib/format';
import { setTheme, useTheme } from '../lib/theme';
import { ErrorBoundary } from './ErrorBoundary';
import { ReportContext } from './ReportContext';
import { Setup } from './Setup';

const NAV = [['/', 'Сегодня'], ['/risks', 'Очередь'], ['/stores', 'Магазины'], ['/products', 'Товары'], ['/models', 'Модели'], ['/data', 'Данные']] as const;

function Logo() {
  return (
    <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
      <rect width="32" height="32" rx="7" className="fill-ink" />
      <g className="fill-surface"><rect x="6" y="8" width="5" height="16" rx="1" /><rect x="13.5" y="13" width="5" height="11" rx="1" /></g>
      <rect x="21" y="20" width="5" height="4" rx="1" className="fill-tag" />
    </svg>
  );
}

function ThemeButton() {
  const dark = useTheme() === 'dark';
  return (
    <Button onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'} icon>
      <motion.svg key={String(dark)} initial={{ rotate: -60, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} transition={{ duration: 0.25 }} viewBox="0 0 24 24" className="size-5" aria-hidden
        fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5" /></> : <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5Z" />}
      </motion.svg>
    </Button>
  );
}

export function Layout() {
  const { data: report, error, isPending, isFetching, refetch } = useReport();
  const client = useQueryClient();
  const location = useLocation();
  const outlet = useOutlet();
  // Фигурные скобки нужны: в новых Chrome scrollTo возвращает Promise.
  useEffect(() => { void window.scrollTo(0, 0); }, [location.pathname]);
  const links = (
    <>{NAV.map(([to, label]) => (
      <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) =>
        `relative whitespace-nowrap rounded-md px-3 py-2 text-[15px] transition-colors duration-200 ${isActive ? 'font-semibold text-ink' : 'text-muted hover:text-ink'}`}>
        {({ isActive }) => (<>
          {isActive && <motion.span layoutId="nav" transition={{ type: 'spring', stiffness: 500, damping: 40 }} className="absolute inset-x-2 -bottom-[3px] h-[5px] rounded-sm bg-tag" />}
          <span className="relative">{label}</span></>)}
      </NavLink>))}</>
  );
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-tag focus:px-4 focus:py-2 focus:text-tag-ink">К содержанию</a>
      <header className="sticky top-0 z-30 bg-surface">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-2 px-3 pt-3 sm:gap-x-6 sm:px-8 lg:flex-nowrap lg:py-3">
          <NavLink to="/" className="flex items-center gap-2 whitespace-nowrap rounded-md font-tag text-[19px] sm:gap-3 sm:text-[22px] font-bold leading-none"><Logo />Fresh Stockout Radar</NavLink>
          <nav aria-label="Разделы" className="radar-nav order-last flex w-full justify-between overflow-x-auto py-1.5 sm:justify-start lg:order-none lg:w-auto lg:overflow-visible lg:p-0">{links}</nav>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            {report && <span className="hidden whitespace-nowrap text-right text-[13px] leading-tight text-muted sm:max-lg:block min-[1120px]:block">Данные до {formatDay(report.asof)}<br />прогноз на {formatDay(report.target_date)}</span>}
            <Button onClick={() => client.invalidateQueries()} aria-label="Обновить данные" icon>
              <svg viewBox="0 0 24 24" className={`size-5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 3v4h-4" /></svg>
            </Button>
            <ThemeButton />
          </div>
        </div>
        {report?.source === 'demo' && (
          <p className="bg-tag px-4 py-1.5 text-center text-sm text-tag-ink">Демонстрация на синтетических данных</p>
        )}
      </header>
      <main id="main" className="mx-auto max-w-[1440px] px-3 py-6 sm:px-8 sm:py-8">
        {report ? (
          <ReportContext.Provider value={report}>
            {report.labels.warnings.length > 0 && <div className="mb-6"><Message title="Справочник названий не прочитан">{report.labels.warnings.join('; ')}</Message></div>}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={location.pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                <ErrorBoundary><Suspense fallback={<PageSkeleton />}>{outlet}</Suspense></ErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </ReportContext.Provider>
        ) : isPending ? <PageSkeleton /> : <Setup error={error!} onRetry={() => refetch()} />}
      </main>
    </>
  );
}
