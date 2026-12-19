"""Internal job service; not exposed on a host port. Single pipeline process."""
import os, subprocess, sys, threading, uuid
from fastapi import FastAPI,HTTPException
from pydantic import BaseModel
from .config import ART,ROOT
from .io import atomic_json,read_json
app=FastAPI(title='Внутренний сервис расчёта Fresh Stockout Radar'); lock=threading.Lock(); active=None
class Job(BaseModel):
    mode:str='real'; asof:str|None=None; download:bool=False
@app.get('/health')
def health(): return {'status':'ok'}
@app.post('/jobs')
def submit(job:Job):
    global active
    if job.mode not in ('real','demo'): raise HTTPException(400,'Недопустимый режим')
    if job.download: raise HTTPException(400,'Данные скачиваются и обрабатываются Spark только через ноутбуки 00 и 01 в JupyterLab.')
    if job.asof:
        from datetime import date
        try: date.fromisoformat(job.asof)
        except ValueError: raise HTTPException(400,'Некорректная дата')
    with lock:
        if active and active.poll() is None: raise HTTPException(409,'Расчёт уже запущен')
        rid=uuid.uuid4().hex; folder=ART/'jobs'; folder.mkdir(parents=True,exist_ok=True)
        cmd=[sys.executable,'-m','scripts.cli','pipeline','--mode',job.mode]
        if job.asof: cmd+=['--asof',job.asof]
        if job.download: cmd+=['--download']
        path=folder/f'{rid}.json'; atomic_json(path,{'state':'running'})
        with (folder/f'{rid}.log').open('w') as f: active=subprocess.Popen(cmd,cwd=ROOT,stdout=f,stderr=subprocess.STDOUT)
        proc=active
        def finish():
            rc=proc.wait(); atomic_json(path,{'state':'success' if rc==0 else 'failed','returncode':rc})
        threading.Thread(target=finish,daemon=True).start()
        return {'job_id':rid}
@app.get('/jobs/{rid}')
def status(rid:str):
    if len(rid)!=32 or any(c not in '0123456789abcdef' for c in rid): raise HTTPException(404)
    path=ART/'jobs'/f'{rid}.json'
    if not path.exists(): raise HTTPException(404)
    return read_json(path)
