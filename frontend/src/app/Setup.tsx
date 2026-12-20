import { ApiError, useLinks, useStatus } from '../api/client';
import { Button, Message, PageTitle, buttonClass } from '../components/ui';

/** Экран до первого расчёта: что уже готово и какая команда нужна дальше. */
export function Setup({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const waiting = error instanceof ApiError && error.status === 503;
  const { data: status } = useStatus(waiting);
  const { data: links } = useLinks();
  if (!waiting) return <Message title="Сервер не ответил" action={<Button variant="primary" onClick={onRetry}>Повторить</Button>}>{error.message}</Message>;
  const steps: [string, boolean | undefined][] = [
    ['Датасет скачан и проверен', status?.downloaded], ['Признаки и факты готовы', status?.prepared], ['Модели обучены, прогноз опубликован', status?.reported]];
  return (
    <>
      <PageTitle title="Осталось запустить расчёт">{error.message}</PageTitle>
      <div className="max-w-2xl rounded-lg bg-surface p-6">
        <ol className="space-y-3">{steps.map(([name, done], i) => (
          <li key={name} className="flex items-center gap-3">
            <span className={`num grid size-8 place-items-center rounded-md font-tag text-lg font-bold ${done ? 'bg-leaf text-white dark:text-[#08231b]' : 'bg-sunken text-muted'}`}>
              {done ? <svg viewBox="0 0 16 16" className="size-4" aria-label="готово"><path d="m3 8.5 3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" /></svg> : i + 1}
            </span>{name}
          </li>))}</ol>
        {status?.job === 'running' && <p className="mt-4 font-medium text-leaf">Обучение идёт. Страница обновится сама.</p>}
        {status?.job === 'failed' && <p className="mt-4 font-medium text-beet">Последнее обучение не завершилось. Журнал лежит в models/artifacts/jobs.</p>}
        <p className="mt-6 text-sm text-muted">На сервере, в папке проекта:</p>
        <pre className="mt-1 overflow-x-auto rounded-md bg-sunken p-3 text-sm"><code>docker compose exec notebook python -m scripts.engine all</code></pre>
        {links?.jupyter && <p className="mt-4"><a href={links.jupyter} target="_blank" rel="noreferrer" className={buttonClass()}>Или пройти по ноутбукам</a></p>}
      </div>
    </>
  );
}
