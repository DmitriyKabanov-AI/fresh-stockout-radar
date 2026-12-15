"""ClickHouse transport. Immutable forecast batches identified by run_id."""
import os
from pathlib import Path
from .config import DATA

def client():
    import clickhouse_connect
    return clickhouse_connect.get_client(host=os.getenv('CH_HOST','clickhouse'),port=int(os.getenv('CH_PORT','8123')),username=os.getenv('CH_USER','radar'),password=os.getenv('CH_PASSWORD','radar_local'),database='radar',connect_timeout=15,send_receive_timeout=300)

def publish_hourly():
    import requests, pyarrow.parquet as pq
    from urllib.parse import urlencode
    from datetime import date
    c=client(); c.command('TRUNCATE TABLE hourly_stage')
    # Parquet partition dt is encoded in the directory, not file. Stream bounded row groups.
    paths=sorted((DATA/'processed'/'hourly').rglob('*.parquet'))
    total=0
    for file in paths:
        dt=date.fromisoformat(file.parent.name.split('=',1)[1]); reader=pq.ParquetFile(file)
        for batch in reader.iter_batches(batch_size=65536):
            import pyarrow as pa
            tab=pa.Table.from_batches([batch]); tab=tab.append_column('dt',pa.array([dt]*len(tab),type=pa.date32()))
            c.insert_arrow('hourly_stage',tab); total+=len(tab)
    if not total: raise RuntimeError('No hourly rows to publish')
    if c.query('SELECT count() FROM hourly_stage').result_rows[0][0]!=total: raise RuntimeError('Hourly row-count mismatch')
    c.command('EXCHANGE TABLES hourly AND hourly_stage'); c.command('TRUNCATE TABLE hourly_stage'); c.close()
    return total

COLS=['run_id','target_date','city_id','store_id','product_id','first_category_id','probability','expected_hours','conditional_hours','lost_demand','demand_forecast','profile','sales_today','oos_today','history_days']
def publish_predictions(run_id, rows):
    from datetime import date
    c=client()
    for i in range(0,len(rows),10000):
        batch=[]
        for r in rows[i:i+10000]:
            batch.append([run_id,date.fromisoformat(r['target_date']),*[r[k] for k in COLS[2:]]])
        c.insert('predictions',batch,column_names=COLS)
    n=c.query('SELECT count() FROM predictions WHERE run_id={rid:String}',parameters={'rid':run_id}).result_rows[0][0]
    if n!=len(rows): raise RuntimeError('Prediction count mismatch')
    c.close()
