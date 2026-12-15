import argparse, time, fcntl, subprocess, sys
from .config import ART, ROOT
from .io import read_json,atomic_json

def pipeline(mode='real',asof=None,download=False,publish=True):
    from .model import load_splits,run
    if download:
        from .download import run as fetch
        fetch()
    # Separate Spark JVM lifetime from CatBoost training to stay within memory budget.
    subprocess.run([sys.executable, "-m", "spark.prepare", mode],cwd=ROOT,check=True)
    meta=read_json(ART/"spark.json")
    if publish:
        from .warehouse import publish_hourly
        t=time.perf_counter(); n=publish_hourly()
        if n!=meta['hourly_rows']: raise RuntimeError('Hourly count mismatch')
        meta['timings']['ClickHouse hourly publication']=round(time.perf_counter()-t,3); atomic_json(ART/'spark.json',meta)
    return run(load_splits(asof),meta,source=mode,publish=publish)

def main():
    p=argparse.ArgumentParser(description='Fresh Stockout Radar'); p.add_argument('command',choices=['download','prepare','train','pipeline','demo-local']); p.add_argument('--mode',choices=['real','demo'],default='real'); p.add_argument('--asof'); p.add_argument('--download',action='store_true'); p.add_argument('--no-warehouse',action='store_true'); args=p.parse_args()
    ART.mkdir(exist_ok=True,parents=True)
    with (ART/'.pipeline.lock').open('w') as lock:
        try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError: raise SystemExit('Another pipeline is running')
        if args.command=='download':
            from .download import run; run()
        elif args.command=='prepare':
            from spark.prepare import run; run(args.mode)
        elif args.command=='train':
            from .model import load_splits,run; meta=read_json(ART/'spark.json'); run(load_splits(args.asof),meta,source=meta['source'],publish=not args.no_warehouse)
        elif args.command=='pipeline': pipeline(args.mode,args.asof,args.download,not args.no_warehouse)
        else:
            from .demo import generate,local_features
            from .model import local_splits,run
            t=time.perf_counter(); raw=generate(); data=local_features(raw); meta=dict(mode='pandas reference',source='demo',daily_rows=len(raw),hourly_rows=None,stores=raw.store_id.nunique(),products=raw.product_id.nunique(),date_min=raw.dt.min(),date_max=raw.dt.max(),timings={'Synthetic data & pandas reference features':round(time.perf_counter()-t,3)})
            run(local_splits(data),meta,source='demo',publish=False)
if __name__=='__main__': main()
