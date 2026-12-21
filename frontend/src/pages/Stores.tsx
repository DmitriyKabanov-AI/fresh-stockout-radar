import { useStores } from '../api/client';
import { useReportData } from '../app/ReportContext';
import { Explorer } from '../components/middle/Explorer';
import { useQueryState } from '../lib/useQueryState';

export default function Stores() {
  const report = useReportData();
  const { getNumber, set } = useQueryState();
  const filter = getNumber('city');
  const groups = useStores(report.run_id, filter);
  return (
    <Explorer kind="stores" groups={groups} filter={filter} onSelect={(id) => set({ city: id, page: undefined, store: undefined })} />
  );
}
