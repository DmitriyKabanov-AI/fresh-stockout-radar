import { useEda, useProducts } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Explorer } from '../components/middle/Explorer';
import { useQueryState } from '../lib/useQueryState';

export default function Products() {
  const report = useReportData();
  const { getNumber, set } = useQueryState();
  const filter = getNumber('category');
  const eda = useEda(report.run_id);
  const groups = useProducts(report.run_id, filter);
  return (
    <Explorer
      kind="products"
      groups={groups}
      eda={eda}
      filter={filter}
      onSelect={(id) => set({ category: id, page: undefined, product: undefined })}
    />
  );
}
