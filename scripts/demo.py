"""Deterministic synthetic data. Same daily schema as FRN; no real metrics implied."""
import numpy as np
import pandas as pd
from .config import HOURS, SEED, IDS

def generate(stores=12,products=16,days=90):
    rng=np.random.default_rng(SEED); dates=pd.date_range('2024-03-28',periods=days)
    rows=[]
    shape=np.array([.35,.5,.7,1,1.3,1.4,1.1,.9,.8,1,1.35,1.6,1.7,1.4,.9,.55]); shape/=shape.mean()
    for store in range(stores):
      for product in range(products):
        base=.15+product*.045+store*.02; prev=0
        for day in dates:
            discount=.8 if rng.random()<.17 else 1.; activity=int(discount<1)
            rate=base*(1.2 if day.dayofweek>=5 else 1)*(1.25 if activity else 1)
            demand=rng.poisson(rate*shape*10)/10
            risk=1/(1+np.exp(-(-2.0+2*base+.8*prev+activity*.7+.3*(day.dayofweek>=5))))
            count=int(rng.integers(1,10)) if rng.random()<risk else 0; prev=int(count>0)
            status=np.zeros(24,dtype=int); status[22-count:22]=1 if count else 0
            sales=np.zeros(24); sales[6:22]=demand*(1-status[6:22]); sales=np.round(sales,2)
            rows.append(dict(city_id=store%3,store_id=store,product_id=product,first_category_id=product%4,second_category_id=product%8,third_category_id=product,management_group_id=product%2,dt=day.strftime('%Y-%m-%d'),sale_amount=float(sales.sum()),hours_sale=sales.tolist(),stock_hour6_22_cnt=count,hours_stock_status=status.tolist(),discount=discount,holiday_flag=0,activity_flag=activity,precpt=float(rng.exponential(1)),avg_temperature=float(18+rng.normal(0,2)),avg_humidity=70.,avg_wind_level=2.,source_split='train' if day<dates[-7] else 'eval'))
    return pd.DataFrame(rows)

def local_features(raw):
    """Small-data reference implementation, used for bundled demo and parity tests."""
    d=raw.sort_values(['store_id','product_id','dt']).copy(); d['dt']=pd.to_datetime(d.dt)
    d['sales_today']=d.hours_sale.map(lambda a:sum(a[6:22])); d['oos_today']=d.stock_hour6_22_cnt
    for dest,src in [('discount_today','discount'),('activity_today','activity_flag'),('holiday_today','holiday_flag'),('temp_today','avg_temperature'),('rain_today','precpt')]: d[dest]=d[src]
    d['available_sales']=[sum(s[h] for h in HOURS if o[h]==0) for s,o in zip(d.hours_sale,d.hours_stock_status)]
    d['available_hours']=16-d.oos_today
    g=d.groupby(['store_id','product_id'],sort=False)
    for dest,src in [('sales_lag7','sales_today'),('oos_lag7','oos_today')]: d[dest]=g[src].shift(6) # target t+1 minus 7
    for prefix,src in [('sales','sales_today'),('oos','oos_today')]:
      for n in (7,14): d[f'{prefix}_mean{n}']=g[src].transform(lambda x:x.rolling(n,min_periods=1).mean())
    d['history_days']=g['dt'].transform(lambda x:pd.Series(np.arange(1,len(x)+1),index=x.index).clip(upper=14))
    d['available_rate7']=g.available_sales.transform(lambda x:x.rolling(7,min_periods=1).sum()) / g.available_hours.transform(lambda x:x.rolling(7,min_periods=1).sum()).replace(0,np.nan)
    for h in HOURS:
        d[f'v{h}']=[s[h] if o[h]==0 else np.nan for s,o in zip(d.hours_sale,d.hours_stock_status)]
        d[f'p{h}']=g[f'v{h}'].transform(lambda x:x.rolling(7,min_periods=1).mean()).fillna(d.available_rate7)
    d['profile']=d[[f'p{h}' for h in HOURS]].fillna(0).values.tolist(); d['profile_mean']=d.profile.map(np.mean); d['profile_peak']=d.profile.map(max)
    d['store_oos_today']=d.groupby(['store_id','dt']).oos_today.transform('mean'); d['product_oos_today']=d.groupby(['product_id','dt']).oos_today.transform('mean')
    d['target_date']=d.dt+pd.Timedelta(days=1); d['next_dow']=((d.target_date.dt.dayofweek+1)%7)+1; d['next_weekend']=d.next_dow.isin([1,7]).astype(int)
    d['target_hours']=g.oos_today.shift(-1); d['target_sales']=g.sales_today.shift(-1); d['target_status']=g.hours_stock_status.shift(-1); d['target_hour_sales']=g.hours_sale.shift(-1); d['target_split']=g.source_split.shift(-1)
    d['dt']=d.dt.dt.strftime('%Y-%m-%d'); d['target_date']=d.target_date.dt.strftime('%Y-%m-%d')
    return d
