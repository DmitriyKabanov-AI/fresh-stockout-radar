import { ChartNoAxesCombined, Database, LayoutDashboard, Radar } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Suspense, useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { useReport } from '../api/client';
import { Button, Message, PageSkeleton } from '../components/ui';
import { formatDay, formatFull } from '../lib/format';
import { setTheme, useTheme } from '../lib/theme';
import { ErrorBoundary } from './ErrorBoundary';
import { ReportContext } from './ReportContext';
import { ForecastContext, useForecastState } from './ForecastContext';
import { Setup } from './Setup';

const NAV = [
  ['/', 'Обзор', LayoutDashboard],
  ['/analytics', 'Аналитика', ChartNoAxesCombined],
  ['/forecast', 'Прогноз', Radar],
  ['/models', 'Данные по моделям', Database],
] as const;

function Logo() {
  return (
    <span className="radar-brand-logo" aria-hidden="true">
      <svg viewBox="0 0 38 38" fill="none">
        <circle cx="19" cy="19" r="16" stroke="var(--s1)" strokeOpacity=".35" strokeWidth="1.4"/>
        <circle cx="19" cy="19" r="10.5" stroke="var(--s1)" strokeOpacity=".48" strokeWidth="1.2"/>
        <circle cx="19" cy="19" r="5" stroke="var(--s1)" strokeOpacity=".65" strokeWidth="1.2"/>
        <g className="radar-brand-sweep">
          <path d="M19 19 L19 3 A16 16 0 0 1 30.3 7.7 Z" fill="var(--s1)" fillOpacity=".45"/>
          <line x1="19" y1="19" x2="19" y2="3" stroke="var(--s1)" strokeWidth="1.6" strokeLinecap="round"/>
        </g>
        <circle cx="25.5" cy="12" r="2" fill="var(--s4)"/>
        <circle cx="12" cy="23" r="1.8" fill="var(--s2)"/>
        <circle cx="22" cy="26" r="1.6" fill="var(--s1)"/>
      </svg>
    </span>
  );
}

function ThemeButton() {
  const dark = useTheme() === 'dark';
  return (
    <Button
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}
      icon
    >
      <motion.svg
        key={String(dark)}
        initial={{ rotate: -60, opacity: 0 }}
        animate={{ rotate: 0, opacity: 1 }}
        transition={{ duration: 0.25 }}
        viewBox="0 0 24 24"
        className="size-5"
        aria-hidden
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        {dark ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
          </>
        ) : (
          <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5Z" />
        )}
      </motion.svg>
    </Button>
  );
}

export function Layout() {
  const { data: report, error, isPending, isFetching, refetch } = useReport();
  const forecast = useForecastState(report);
  const client = useQueryClient();
  const location = useLocation();
  const outlet = useOutlet();
  const navigate = useNavigate();
  const [resetVersion, setResetVersion] = useState(0);
  const refresh = () => {
    // Restore both shared forecast settings and page-local controls. Keep the
    // current section and theme; filters and open cards are URL parameters.
    forecast?.reset();
    if (location.search) {
      void navigate({ pathname: location.pathname, search: '', hash: location.hash }, { replace: true });
    }
    setResetVersion(v => v + 1);
    void client.invalidateQueries();
  };
  // Фигурные скобки нужны: в новых Chrome scrollTo возвращает Promise.
  useEffect(() => {
    if (!location.hash) void window.scrollTo(0, 0);
  }, [location.pathname]);
  const links = NAV.map(([to, label, Icon]) => (
    <NavLink key={to} to={to} end={to === '/'}>
      <Icon aria-hidden size={17} strokeWidth={1.85} />
      {label}
    </NavLink>
  ));
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-tag focus:px-4 focus:py-2 focus:text-tag-ink"
      >
        К содержанию
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="wordmark">
            <Logo />
            Fresh Stockout Radar
          </NavLink>
          <nav aria-label="Разделы" className="radar-nav">
            {links}
          </nav>
          <div className="header-tools">
            {report?.source === 'demo' && (
              <span className="pill amber demo" title="Демонстрация на синтетических данных">
                Демо
              </span>
            )}
            {report && forecast && (
              <div className="asof">
                <span title={'Обучение и калибровка · до ' + formatFull(forecast.cutoff)}>
                  Обучение до {formatDay(forecast.cutoff)}
                </span>
                <br />
                <span title={'Выбранная дата сценария · ' + formatFull(forecast.targetDate) + ' · максимум ' + formatFull(forecast.forecastEnd)}>
                  Прогноз на {formatDay(forecast.targetDate)}
                </span>
              </div>
            )}
            <Button onClick={refresh} aria-label="Обновить данные" icon>
              <svg
                viewBox="0 0 24 24"
                className={isFetching ? 'animate-spin' : ''}
                aria-hidden
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M20 12a8 8 0 1 1-2.4-5.7M20 3v4h-4" />
              </svg>
            </Button>
            <ThemeButton />
          </div>
        </div>
      </header>
      <main id="main" className="dashboard">
        {report ? (
          <ForecastContext.Provider value={forecast}>
            <ReportContext.Provider value={report}>
              {report.labels.warnings.length > 0 && (
                <div className="mb-6">
                  <Message title="Справочник названий не прочитан">{report.labels.warnings.join('; ')}</Message>
                </div>
              )}
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={location.pathname + report.run_id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                >
                  <ErrorBoundary key={resetVersion}>
                    <Suspense fallback={<PageSkeleton />}>{outlet}</Suspense>
                  </ErrorBoundary>
                </motion.div>
              </AnimatePresence>
            </ReportContext.Provider>
          </ForecastContext.Provider>
        ) : isPending ? (
          <PageSkeleton />
        ) : (
          <Setup error={error!} onRetry={() => refetch()} />
        )}
      </main>
    </>
  );
}
