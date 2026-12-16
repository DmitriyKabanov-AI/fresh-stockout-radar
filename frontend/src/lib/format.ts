const LOCALE = 'en-US';

const intFmt = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const dec1 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dec2 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec3 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const pct0 = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 0 });
const pct1 = new Intl.NumberFormat(LOCALE, {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const dateFmt = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const shortDate = new Intl.DateTimeFormat(LOCALE, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const dateTimeFmt = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const DASH = '—';

export const fmt = {
  int: (v: number | null | undefined) => (ok(v) ? intFmt.format(v) : DASH),
  dec1: (v: number | null | undefined) => (ok(v) ? dec1.format(v) : DASH),
  dec2: (v: number | null | undefined) => (ok(v) ? dec2.format(v) : DASH),
  dec3: (v: number | null | undefined) => (ok(v) ? dec3.format(v) : DASH),
  compact: (v: number | null | undefined) => (ok(v) ? compact.format(v) : DASH),
  pct: (v: number | null | undefined) => (ok(v) ? pct0.format(v) : DASH),
  pct1: (v: number | null | undefined) => (ok(v) ? pct1.format(v) : DASH),
  hours: (v: number | null | undefined) => (ok(v) ? `${dec1.format(v)} h` : DASH),
  /** Date-only ISO strings ("2024-06-30") are formatted in UTC so they never shift a day. */
  date: (iso: string | null | undefined) => (iso ? safe(() => dateFmt.format(toDate(iso))) : DASH),
  shortDate: (iso: string | null | undefined) => (iso ? safe(() => shortDate.format(toDate(iso))) : DASH),
  weekday: (iso: string | null | undefined) => (iso ? safe(() => weekday.format(toDate(iso))) : DASH),
  dateTime: (iso: string | null | undefined) => (iso ? safe(() => dateTimeFmt.format(new Date(iso))) : DASH),
  hour: (h: number) => `${String(h).padStart(2, '0')}:00`,
  duration: (seconds: number | null | undefined) => {
    if (!ok(seconds)) return DASH;
    if (seconds < 60) return `${dec1.format(seconds)} s`;
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${intFmt.format(m)} min ${s} s`;
  },
};

function toDate(iso: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : new Date(iso);
}
function safe(f: () => string): string {
  try {
    return f();
  } catch {
    return DASH;
  }
}

/** Opening hours used by the pipeline (config.HOURS = 6..21). profile[i] maps to hour 6 + i. */
export const HOURS = Array.from({ length: 16 }, (_, i) => 6 + i);

export const label = {
  store: (id: number) => `Store ${id}`,
  city: (id: number) => `City ${id}`,
  product: (id: number) => `Product ${id}`,
  category: (id: number) => `Category ${id}`,
};
