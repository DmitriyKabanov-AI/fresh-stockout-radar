import { motion } from 'framer-motion';
import { PageHeader } from '@/components/PageHeader';
import { itemVariants, listVariants } from '@/lib/motion';

const STEPS = [
  { name: 'FreshRetailNet-50K', note: 'Hugging Face dataset, hourly sales and stock status' },
  {
    name: 'Spark ETL',
    note: 'Standalone Spark from Jupyter: quality checks, daily and hourly facts, features',
  },
  { name: 'ClickHouse', note: 'Hourly facts, daily stockouts, published predictions' },
  { name: 'ML', note: 'CatBoost classifier + duration model, Platt calibration, TreeSHAP, PSI' },
  { name: 'FastAPI', note: '/health, /report, /predictions, /history' },
  { name: 'React UI', note: 'This app, served by nginx, /api proxied to FastAPI' },
];

const ENDPOINTS = [
  ['GET /report', 'KPIs, P*, monitoring, drift, SHAP, run status'],
  ['GET /predictions', 'Risk list, top 10, city summary, store and product pages'],
  ['GET /history', 'Daily sales and stockout hours for one product in one store'],
  ['GET /health', 'Connection banner'],
];

export function AboutPage() {
  return (
    <>
      <PageHeader title="About" subtitle="Next-day stockout forecast for fresh products, store by store" />
      <section className="card p-4" aria-labelledby="arch">
        <h2 id="arch" className="mb-4 text-[15px]">
          Architecture
        </h2>
        <motion.ol
          variants={listVariants}
          initial="initial"
          animate="animate"
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6"
        >
          {STEPS.map((s, i) => (
            <motion.li
              key={s.name}
              variants={itemVariants}
              className="relative rounded-md border border-border bg-surface-2 p-3"
            >
              <span className="num text-xs text-muted">{String(i + 1).padStart(2, '0')}</span>
              <p className="mt-1 font-semibold">{s.name}</p>
              <p className="mt-1 text-xs text-muted">{s.note}</p>
              {i < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-2 top-1/2 hidden -translate-y-1/2 text-muted lg:block"
                >
                  →
                </span>
              )}
            </motion.li>
          ))}
        </motion.ol>
      </section>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="card p-4" aria-labelledby="how">
          <h2 id="how" className="text-[15px]">
            How the forecast works
          </h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted">
            <li>
              For each store × product, the model predicts the chance of at least one hour without stock
              tomorrow (06–21).
            </li>
            <li>A second model predicts how many hours it lasts. Expected hours = probability × duration.</li>
            <li>An alert fires when probability ≥ P* = FP cost / (FP cost + FN cost).</li>
            <li>Lost demand is a proxy in normalized units, not revenue.</li>
            <li>
              Splits are chronological: train → calibration → test. The threshold is chosen without test data.
            </li>
          </ul>
        </section>
        <section className="card p-4" aria-labelledby="api">
          <h2 id="api" className="text-[15px]">
            API used by this UI
          </h2>
          <table className="mt-2 w-full text-sm">
            <caption className="sr-only">Backend endpoints and where they are used</caption>
            <tbody>
              {ENDPOINTS.map(([e, use]) => (
                <tr key={e} className="border-b border-border/70 last:border-0">
                  <th
                    scope="row"
                    className="whitespace-nowrap py-2 pr-3 text-left font-mono text-xs font-medium"
                  >
                    {e}
                  </th>
                  <td className="py-2 text-muted">{use}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="card mt-4 p-4" aria-labelledby="data">
        <h2 id="data" className="text-[15px]">
          Dataset and license
        </h2>
        <p className="mt-2 text-sm text-muted">
          <a
            className="font-medium text-accent hover:underline"
            href="https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K"
            target="_blank"
            rel="noreferrer"
          >
            FreshRetailNet-50K
          </a>{' '}
          by Dingdong Inc.: 50,000 store × product series, 898 stores in 18 cities, 865 perishable products,
          hourly sales with stock status and weather, promo and holiday covariates. Licensed under{' '}
          <a
            className="font-medium text-accent hover:underline"
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 4.0
          </a>
          . This project uses the data as is, for a non-commercial portfolio. Changes: aggregation to daily
          and hourly facts, derived features and model outputs.
        </p>
      </section>
    </>
  );
}
