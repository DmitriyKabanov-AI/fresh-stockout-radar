from datetime import datetime,timedelta,timezone
import os,time,requests
from airflow import DAG
from airflow.operators.python import PythonOperator,get_current_context

def refresh():
    ctx=get_current_context(); conf=ctx['dag_run'].conf or {}; url='http://engine:8001'; mode=conf.get('mode',os.getenv('RADAR_MODE','real'))
    # A static benchmark cannot provide today's facts. Score latest available date unless explicitly replaying an as-of date.
    response=requests.post(url+'/jobs',json={'mode':mode,'asof':conf.get('asof'),'download':conf.get('download',mode=='real')},timeout=30); response.raise_for_status(); job=response.json()['job_id']
    deadline=time.monotonic()+23*3600
    while time.monotonic()<deadline:
        r=requests.get(f'{url}/jobs/{job}',timeout=30); r.raise_for_status(); status=r.json()['state']
        if status=='success': return job
        if status=='failed': raise RuntimeError(f'Pipeline failed; see models/artifacts/jobs/{job}.log')
        time.sleep(20)
    raise TimeoutError('Pipeline deadline exceeded')
with DAG('fresh_stockout_daily',start_date=datetime(2024,1,1,tzinfo=timezone.utc),schedule='0 3 * * *',catchup=False,max_active_runs=1,default_args={'retries':0},is_paused_upon_creation=True,tags=['retail','spark','ml']) as dag:
    PythonOperator(task_id='refresh_features_train_score_monitor',python_callable=refresh,execution_timeout=timedelta(hours=24))
