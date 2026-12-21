const cached = new Map<string, Intl.NumberFormat>();

export function number(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const key = String(digits);
  if (!cached.has(key)) {
    cached.set(key, new Intl.NumberFormat('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  }
  return cached.get(key)!.format(value).replace('-', '−');
}

export const percent = (value: number | null | undefined, digits = 0): string =>
  value === null || value === undefined ? '—' : `${number(value * 100, digits)}%`;

export function compact(value: number): string {
  if (value >= 1e6) return `${number(value / 1e6, value >= 1e8 ? 0 : 2)} млн`;
  if (value >= 1e4) return `${number(value / 1e3)} тыс.`;
  return number(value);
}

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 1) return `${number(seconds, 1)} с`;
  if (seconds < 60) return `${number(seconds, seconds < 10 ? 1 : 0)} с`;
  const total = Math.round(seconds);
  return total % 60 ? `${Math.floor(total / 60)} мин ${total % 60} с` : `${total / 60} мин`;
}

export function bytes(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value < 1024 ** 2 ? `${number(value / 1024)} КБ` : `${number(value / 1024 ** 2, 1)} МБ`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(Math.round(n)) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  return b > 1 && b < 5 ? few : many;
}

const parse = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const day = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDay = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export const formatDay = (iso: string) => day.format(parse(iso));
export const formatShort = (iso: string) => shortDay.format(parse(iso));
export const formatFull = (iso: string) => full.format(parse(iso)).replace(/\s*г\.$/, '');
export const formatMonth = (ym: string) => monthName.format(parse(`${ym}-01`)).replace(/\s*г\.$/, '');

/** Слот суточного цикла: 0 = 06:00, 18 = 00:00 следующего дня. */
export const slotTime = (slot: number) => `${String((slot + 6) % 24).padStart(2, '0')}:00`;

export type RiskLevel = 'high' | 'medium' | 'low';
export const riskLevel = (p: number, threshold: number): RiskLevel =>
  p < threshold ? 'low' : p >= Math.max(0.5, threshold) ? 'high' : 'medium';

export const cityName = (id: number, labels?: Record<string, string>) => labels?.[id] ?? `Город ${id}`;
export const categoryName = (id: number, labels?: Record<string, string>) => labels?.[id] ?? `Категория ${id}`;
