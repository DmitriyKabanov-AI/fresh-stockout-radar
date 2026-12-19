"""Chronological train / calibration / test and next-day scoring. CatBoost CPU."""
import time, uuid, os
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from catboost import CatBoostClassifier, CatBoostRegressor, Pool
from sklearn.linear_model import LogisticRegression
from .config import ART, MODELS, DATA, FEATURES, IDS, SEED, HOURS, COST_FP,COST_FN,TRAIN_CAP,EVAL_CAP,THREADS
from .metrics import classification, regression, threshold, sweep, psi, daily_quality
from .io import atomic_json,read_json

def design(d):
    # Categorical IDs are kept as categorical strings, never treated as ordered numbers.
    x=d[FEATURES].copy()
    for k in IDS: x[k]=x[k].astype('int64').astype(str)
    for k in set(FEATURES)-set(IDS): x[k]=pd.to_numeric(x[k],errors='coerce').astype('float32')
    return x

def pool(d,y=None): return Pool(design(d),label=y,cat_features=IDS)
def logit(p):
    p=np.clip(p,1e-6,1-1e-6); return np.log(p/(1-p)).reshape(-1,1)
def calibrate(cal,p): return cal.predict_proba(logit(p))[:,1]

def load_splits(asof=None):
    import pyarrow.dataset as ds
    source=ds.dataset(str(DATA/'processed'/'features'),format='parquet'); import pyarrow as pa
    meta=read_json(ART/'spark.json'); asof=asof or meta['date_max']
    # Read only dates and split labels for partition planning, via bounded batches.
    from datetime import date
    asdate=date.fromisoformat(asof); datefield=ds.field('target_date'); dtfield=ds.field('dt'); labeled=ds.field('target_hours').is_valid() & (datefield<=pa.scalar(asdate,type=pa.date32()))
    train_dates=set(); eval_dates=set()
    for b in source.to_batches(columns=['target_date','target_split'],filter=labeled,batch_size=65536):
        df=b.to_pandas(); train_dates.update(df.loc[df.target_split=='train','target_date'].unique()); eval_dates.update(df.loc[df.target_split=='eval','target_date'].unique())
    train_dates=sorted(train_dates); eval_dates=sorted(eval_dates)
    if len(train_dates)<25: raise ValueError('Нужно не менее 25 дат обучения с метками')
    if not eval_dates:
        eval_dates=train_dates[-7:]; train_dates=train_dates[:-7]
    first_eval=min(eval_dates); train_dates=[d for d in train_dates if d<first_eval]
    if len(train_dates)<18: raise ValueError('Недостаточно дат до тестового периода')
    cut=train_dates[-min(14,max(5,len(train_dates)//5))]; test_start=first_eval
    def take(f,cap):
        n=source.count_rows(filter=f); rng=np.random.default_rng(SEED); parts=[]
        # Bernoulli sample followed by deterministic hard cap; do not collect all features.
        frac=min(1,cap/max(n,1)*1.03)
        for b in source.to_batches(filter=f,batch_size=32768):
            x=b.to_pandas(); keep=rng.random(len(x))<frac
            if keep.any(): parts.append(x.loc[keep])
        if not parts: raise ValueError('Пустая хронологическая выборка')
        out=pd.concat(parts,ignore_index=True)
        if len(out)>cap: out=out.sample(cap,random_state=SEED)
        for k in ['dt','target_date']: out[k]=out[k].astype(str)
        return out,n
    # No eval labels enter training/calibration; when fallback test is from train, date still excludes it.
    tr,ntr=take(labeled & (datefield<pa.scalar(cut,type=pa.date32())) & (ds.field('target_split')=='train'),TRAIN_CAP)
    va,nva=take(labeled & (datefield>=pa.scalar(cut,type=pa.date32())) & (datefield<pa.scalar(test_start,type=pa.date32())) & (ds.field('target_split')=='train'),EVAL_CAP)
    te,nte=take(labeled & (datefield>=pa.scalar(test_start,type=pa.date32())),EVAL_CAP)
    # Scoring universe is the complete latest observed day (no sampling).
    f=dtfield==pa.scalar(asdate,type=pa.date32()); n=source.count_rows(filter=f)
    if not n or n>250000: raise ValueError('Дата прогноза отсутствует или число пар превышает 250 тыс.; разделите расчёт')
    current,_=take(f,n)
    return tr,va,te,current,dict(train_total=ntr,calibration_total=nva,test_total=nte)

def local_splits(d):
    labeled=d[d.target_hours.notna()]; dates=sorted(labeled.loc[labeled.target_split=='train','target_date'].unique()); cut=dates[-14]
    tr=labeled[(labeled.target_split=='train')&(labeled.target_date<cut)]; va=labeled[(labeled.target_split=='train')&(labeled.target_date>=cut)]; te=labeled[labeled.target_split=='eval']; cur=d[d.dt==d.dt.max()]
    return tr,va,te,cur,dict(train_total=len(tr),calibration_total=len(va),test_total=len(te))

def run(splits,meta,source='real',publish=False,output=None,initial_timings=None):
    tr,va,te,cur,totals=splits; t=time.perf_counter(); timings=dict(initial_timings or {})
    def mark(k):
        nonlocal t
        now=time.perf_counter(); timings[k]=round(now-t,3); t=now
    if not (tr.target_date.max()<va.target_date.min()<=va.target_date.max()<te.target_date.min()<=te.target_date.max()<=cur.dt.min()): raise ValueError('Пересечение временных выборок')
    y=(tr.target_hours>0).astype(int).to_numpy(); vy=(va.target_hours>0).astype(int).to_numpy(); ty=(te.target_hours>0).astype(int).to_numpy()
    if min(len(np.unique(y)),len(np.unique(vy)),len(np.unique(ty)))<2: raise ValueError('В каждой выборке нужны оба класса')
    iterations=int(os.getenv('ML_ITERATIONS','220' if source=='real' else '100'))
    params=dict(iterations=iterations,depth=6,learning_rate=.09,random_seed=SEED,thread_count=THREADS,verbose=False,allow_writing_files=False)
    clf=CatBoostClassifier(**params,loss_function='Logloss'); clf.fit(pool(tr,y)); mark('CatBoost classification')
    positive=tr[tr.target_hours>0]; reg=CatBoostRegressor(**params,loss_function='RMSE'); reg.fit(pool(positive,positive.target_hours)); mark('CatBoost conditional duration')
    cal=LogisticRegression(random_state=SEED).fit(logit(clf.predict_proba(pool(va))[:,1]),vy); mark('Platt calibration')
    tp_raw=clf.predict_proba(pool(te))[:,1]; tp=calibrate(cal,tp_raw); vp=calibrate(cal,clf.predict_proba(pool(va))[:,1]); cond=np.clip(reg.predict(pool(te)),1,16); ep=tp*cond
    tstar=threshold(COST_FP,COST_FN); prior=float(y.mean()); test=classification(ty,tp,tstar,prior,COST_FP,COST_FN); raw=classification(ty,tp_raw,tstar,prior,COST_FP,COST_FN); validation=classification(vy,vp,tstar,prior,COST_FP,COST_FN)
    base_prob=np.clip((te.oos_mean7.to_numpy()/16),0,1); base=classification(ty,base_prob,tstar,prior,COST_FP,COST_FN)
    # More comparable persistence baseline: empirical last 7-day event rate is not stored; hours/16 is a heuristic score.
    duration=regression(te.target_hours,ep); baseline_duration=regression(te.target_hours,te.oos_mean7); cond_metrics=regression(te.loc[ty==1,'target_hours'],cond[ty==1]);
    prof=np.asarray(te.profile.tolist(),float); observed=np.asarray(te.target_hour_sales.tolist(),float)[:,6:22]; status=np.asarray(te.target_status.tolist(),int)[:,6:22]; mask=status==0
    hourly=regression(observed[mask],prof[mask]); loss_proxy=np.maximum(prof-observed,0)*status
    # Counterfactual proxy, not a known target. Uncensored hours provide a masked-observation backtest.
    rng=np.random.default_rng(SEED); artificial=mask & (rng.random(mask.shape)<.2); masked=regression(observed[artificial],prof[artificial]) if artificial.any() else {}
    trend=[]; drift=[]; reference=tr.sample(min(len(tr),50000),random_state=SEED)
    monitored=['sales_today','oos_today','available_rate7','profile_mean','sales_mean7']
    for day,idx in te.groupby('target_date').indices.items():
        x=te.iloc[idx]; trend.append(dict(date=str(day),n=len(idx),actual=float(ty[idx].mean()),predicted=float(tp[idx].mean()),actual_hours=float(x.target_hours.mean()),expected_hours=float(ep[idx].mean()),estimated_lost_demand=float(loss_proxy[idx].sum()),observed_sales=float(x.target_sales.sum())))
        # Ежедневные метрики на той же независимой выборке.
        trend[-1].update(daily_quality(
            ty[idx],tp[idx],tp_raw[idx],ep[idx],x.target_hours,
            x.oos_mean7,tstar,COST_FP,COST_FN))
        vals={f:psi(reference[f],x[f]) for f in monitored}; drift.append(dict(date=str(day),**vals))
    vals={f:psi(reference[f],cur[f]) for f in monitored}; drift.append(dict(date=str(cur.target_date.iloc[0]),**vals))
    mark('Holdout evaluation & drift')
    sample=te.sample(min(750,len(te)),random_state=SEED); sh=clf.get_feature_importance(pool(sample),type='ShapValues'); importance=np.abs(sh[:,:-1]).mean(axis=0); shap_rows=sorted([dict(feature=f,value=float(v)) for f,v in zip(FEATURES,importance)],key=lambda r:-r['value']); mark('TreeSHAP (raw log-odds)')
    cp=calibrate(cal,clf.predict_proba(pool(cur))[:,1]); ch=np.clip(reg.predict(pool(cur)),1,16); expected=cp*ch; cp_profile=np.asarray(cur.profile.tolist(),float); demand=cp_profile.sum(axis=1); lost=expected*cp_profile.mean(axis=1)
    rows=[]
    for i,(_,r) in enumerate(cur.iterrows()):
        rows.append(dict(target_date=str(r.target_date),city_id=int(r.city_id),store_id=int(r.store_id),product_id=int(r.product_id),first_category_id=int(r.first_category_id),probability=float(cp[i]),expected_hours=float(expected[i]),conditional_hours=float(ch[i]),lost_demand=float(lost[i]),demand_forecast=float(demand[i]),profile=cp_profile[i].tolist(),sales_today=float(r.sales_today),oos_today=float(r.oos_today),history_days=int(r.history_days)))
    rows.sort(key=lambda r:-r['lost_demand']); mark('Next-day inference')
    run_id=uuid.uuid4().hex; output=output or ART; output.mkdir(parents=True,exist_ok=True)
    model_dir=MODELS/run_id; model_dir.mkdir(parents=True,exist_ok=True); clf.save_model(str(model_dir/'classifier.cbm')); reg.save_model(str(model_dir/'duration.cbm'))
    atomic_json(model_dir/'calibration.json',dict(coef=float(cal.coef_[0,0]),intercept=float(cal.intercept_[0]),features=FEATURES,source=source,train_end=str(tr.target_date.max()),calibration_end=str(va.target_date.max())))
    if publish:
        from .warehouse import publish_predictions
        publish_predictions(run_id,rows); mark('ClickHouse forecast publication')
    else: atomic_json(output/'predictions'/f'{run_id}.json',rows)
    report=dict(schema_version=1,run_id=run_id,source=source,created_at=datetime.now(timezone.utc).isoformat(),asof=str(cur.dt.iloc[0]),target_date=str(cur.target_date.iloc[0]),summary=dict(pairs=len(rows),stores=int(cur.store_id.nunique()),products=int(cur.product_id.nunique()),alerts=int((cp>=tstar).sum()),expected_hours=float(expected.sum()),lost_demand=float(lost.sum()),demand=float(demand.sum()),mean_risk=float(cp.mean())),cost=dict(fp=COST_FP,fn=COST_FN,threshold=tstar),splits={**totals,**{k:dict(n=len(x),start=str(x.target_date.min()),end=str(x.target_date.max())) for k,x in [('train',tr),('calibration',va),('test',te)]}},classification=test,uncalibrated=raw,validation=validation,baseline=base,threshold_sweep=sweep(ty,tp),validation_sweep=sweep(vy,vp),duration=duration,duration_baseline=baseline_duration,conditional_duration=cond_metrics,hourly_demand=hourly,masked_demand=masked,trend=trend,drift=drift,shap=shap_rows,spark=meta,timings=timings,model=dict(name='CatBoost + Platt',iterations=iterations,threads=THREADS,shap_sample=len(sample),prior=prior,train_cap=TRAIN_CAP,eval_cap=EVAL_CAP),categories=sorted(map(int,cur.first_category_id.unique())),cities=sorted(map(int,cur.city_id.unique())),warehouse=publish)
    atomic_json(output/'report.json',report); return report
