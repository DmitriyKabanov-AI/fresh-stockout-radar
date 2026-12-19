from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from .config import ART
from .io import read_json
from .reference_labels import read_reference_labels
import os
app=FastAPI(title='Fresh Stockout Radar — прогноз дефицита',version='1.0.0',description='Прогноз, метрики качества и мониторинг реального расчёта.')
origins = [x.strip() for x in os.getenv('RADAR_CORS_ORIGINS', 'http://10.11.10.204:18470').split(',') if x.strip()]
app.add_middleware(CORSMiddleware,allow_origins=origins,allow_methods=['GET'],allow_headers=['*'])

def report():
    try: return read_json(ART/'report.json')
    except FileNotFoundError: raise HTTPException(503,'Сначала выполните расчёт в JupyterLab')
@app.get('/health')
def health(): return {'status':'ok','report_available':(ART/'report.json').exists()}
@app.get('/report')
def get_report():
    return {**report(), 'reference_labels': read_reference_labels()}
@app.get('/predictions')
def predictions(city:int|None=None,category:int|None=None,store:int|None=None,product:int|None=None,min_risk:float=Query(0,ge=0,le=1),sort:str=Query('lost_demand',pattern='^(lost_demand|probability|expected_hours|demand_forecast)$'),limit:int=Query(30,ge=1,le=200),offset:int=Query(0,ge=0),run_id:str|None=None):
    r=report()
    if run_id and run_id!=r['run_id']: raise HTTPException(409,'Отчёт изменился; обновите дашборд')
    filters={'city_id':city,'first_category_id':category,'store_id':store,'product_id':product}
    if not r['warehouse']:
        rows=read_json(ART/'predictions'/f"{r['run_id']}.json"); rows=[x for x in rows if x['probability']>=min_risk and all(v is None or x[k]==v for k,v in filters.items())]; rows.sort(key=lambda x:(-x[sort],x['store_id'],x['product_id']));
        return dict(total=len(rows),rows=rows[offset:offset+limit],run_id=r['run_id'],source=r['source'])
    from .warehouse import client
    from .warehouse import COLS
    where=['run_id={rid:String}','probability >= {risk:Float64}']; params={'rid':r['run_id'],'risk':min_risk,'limit':limit,'offset':offset}
    for k,v in filters.items():
        if v is not None: where.append(k+'={'+k+':Int64}'); params[k]=v
    sql=' AND '.join(where); c=client()
    try:
        total=c.query(f'SELECT count() FROM predictions WHERE {sql}',parameters=params).result_rows[0][0]
        result=c.query(f"SELECT {','.join(COLS[1:])} FROM predictions WHERE {sql} ORDER BY {sort} DESC,store_id,product_id LIMIT {{limit:UInt32}} OFFSET {{offset:UInt32}}",parameters=params)
        return dict(total=total,rows=[dict(zip(result.column_names,x)) for x in result.result_rows],run_id=r['run_id'],source=r['source'])
    finally: c.close()
@app.get('/history')
def history(store:int,product:int,days:int=Query(14,ge=1,le=90),run_id:str|None=None):
    r=report()
    if run_id and run_id!=r['run_id']: raise HTTPException(409,'Отчёт изменился')
    if not r['warehouse']: return {'rows':[],'available':False}
    from .warehouse import client
    c=client()
    try:
        result=c.query('SELECT dt, observed_sales, stockout_hours FROM daily_stockouts WHERE store_id={s:Int64} AND product_id={p:Int64} AND dt <= {d:Date} ORDER BY dt DESC LIMIT {n:UInt32}',parameters={'s':store,'p':product,'d':r['asof'],'n':days})
        return {'rows':[dict(zip(result.column_names,x)) for x in reversed(result.result_rows)],'available':True}
    finally: c.close()
