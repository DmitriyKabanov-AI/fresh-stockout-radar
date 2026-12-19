"""Distributed feature engineering in local Spark; no full table collected to Python."""
import os, time
from pathlib import Path
from scripts.config import DATA, ART, IDS, FEATURES, HOURS
from scripts.io import atomic_json

def run(mode='real'):
    from pyspark.sql import SparkSession, Window, functions as F
    from pyspark import StorageLevel
    t=time.perf_counter(); timings={}
    def mark(name):
        nonlocal t
        now=time.perf_counter(); timings[name]=round(now-t,3); t=now
    master = os.getenv('SPARK_MASTER', 'spark://spark-master:7077')
    (DATA / 'spark-temp').mkdir(parents=True, exist_ok=True)
    (DATA.parent / 'spark-state').mkdir(parents=True, exist_ok=True)
    spark=(SparkSession.builder.appName('Fresh Stockout Radar · FreshRetailNet-50K').master(master)
        .config('spark.submit.deployMode','client')
        .config('spark.driver.memory',os.getenv('SPARK_DRIVER_MEMORY','512m'))
        .config('spark.driver.host',os.getenv('SPARK_DRIVER_HOST','notebook'))
        .config('spark.driver.bindAddress','0.0.0.0')
        .config('spark.driver.port',os.getenv('SPARK_DRIVER_PORT','37001'))
        .config('spark.blockManager.port',os.getenv('SPARK_BLOCKMANAGER_PORT','37002'))
        .config('spark.driver.maxResultSize','512m')
        .config('spark.executor.memory',os.getenv('SPARK_EXECUTOR_MEMORY','18g'))
        .config('spark.executor.cores',os.getenv('SPARK_EXECUTOR_CORES','6'))
        .config('spark.cores.max',os.getenv('SPARK_CORES_MAX','6'))
        .config('spark.executor.instances','1')
        .config('spark.rpc.askTimeout','300s')
        .config('spark.network.timeout','600s')
        .config('spark.executor.heartbeatInterval','60s')
        .config('spark.sql.shuffle.partitions',os.getenv('SPARK_SHUFFLE_PARTITIONS','256'))
        .config('spark.sql.adaptive.enabled','true')
        .config('spark.sql.session.timeZone','UTC')
        .config('spark.ui.enabled','true')
        .config('spark.ui.bindAddress','0.0.0.0')
        .config('spark.ui.port',os.getenv('SPARK_UI_PORT','4040'))
        .config('spark.local.dir',str(DATA/'spark-temp'))
        .config('spark.eventLog.enabled','true')
        .config('spark.eventLog.dir',(DATA.parent/'spark-state').as_uri())
        .getOrCreate())
    spark.sparkContext.setLogLevel('WARN')
    try:
        if mode=='demo':
            from scripts.demo import generate
            d=spark.createDataFrame(generate().to_dict('records'))
        else:
            paths=sorted(str(p) for p in (DATA/'raw').rglob('*.parquet'))
            if not paths: raise RuntimeError('Нет файлов Parquet. Выполните ноутбук 00 или добавьте исходные файлы.')
            d=spark.read.parquet(*paths).withColumn('_path',F.input_file_name())
            if 'source_split' not in d.columns:
                d=d.withColumn('source_split',F.when(F.col('_path').rlike('(?i)(eval|test)'),F.lit('eval')).otherwise(F.lit('train')))
            d=d.drop('_path')
        raw_n=d.count()
        d=d.withColumn('dt',F.to_date('dt')).withColumn('status_count',F.expr('aggregate(slice(hours_stock_status,7,16), 0, (a,x) -> a+cast(x as int))'))
        valid=F.col('dt').isNotNull() & (F.size('hours_sale')==24) & (F.size('hours_stock_status')==24) & F.expr('forall(hours_stock_status, x -> x is not null and x in (0,1)) AND forall(hours_sale, x -> x is not null and not isnan(x) and x >= 0 and x < 1e12)') & (F.col('status_count')==F.col('stock_hour6_22_cnt'))
        for c in IDS: valid=valid & F.col(c).isNotNull() & (F.col(c)>=0)
        d=d.withColumn('_valid',F.coalesce(valid,F.lit(False)))
        invalid=d.filter(~F.col('_valid')).count()
        if invalid: raise ValueError(f'{invalid} некорректных дневных строк; исправьте источник перед обработкой')
        d=d.drop('_valid','status_count').persist(StorageLevel.DISK_ONLY)
        n=d.count(); keys=['store_id','product_id']
        if d.select(*keys,'dt').distinct().count()!=n: raise ValueError('Дублируются ключи магазин/товар/дата')
        span=d.agg(F.min('dt'),F.max('dt'),F.countDistinct('store_id'),F.countDistinct('product_id')).first()
        mark('Read & validate daily data')
        hourly=(d.select('dt',*IDS,F.posexplode(F.arrays_zip('hours_sale','hours_stock_status')).alias('hour','v'))
                .select('dt',*IDS,F.col('hour').cast('int'),F.col('v.hours_sale').cast('double').alias('sales'),F.col('v.hours_stock_status').cast('int').alias('oos')))
        (hourly.repartition(int(os.getenv('SPARK_WRITE_PARTITIONS','256')),'dt').write.mode('overwrite').partitionBy('dt').parquet(str(DATA/'processed'/'hourly')))
        mark('Expand & write hourly facts')
        d=d.withColumn('sales_today',F.expr('aggregate(slice(hours_sale,7,16), cast(0 as double), (a,x) -> a+x)')).withColumn('oos_today',F.col('stock_hour6_22_cnt'))
        for dest,src in [('discount_today','discount'),('activity_today','activity_flag'),('holiday_today','holiday_flag'),('temp_today','avg_temperature'),('rain_today','precpt')]: d=d.withColumn(dest,F.col(src))
        d=d.withColumn('available_sales',F.expr('aggregate(slice(arrays_zip(hours_sale,hours_stock_status),7,16), cast(0 as double), (a,x) -> a+if(x.hours_stock_status=0,x.hours_sale,0D))')).withColumn('available_hours',16-F.col('oos_today'))
        d=d.withColumn('daynum',F.datediff('dt',F.lit('1970-01-01')))
        w=Window.partitionBy(*keys).orderBy('daynum'); w7=w.rangeBetween(-6,0); w14=w.rangeBetween(-13,0); wlag=w.rangeBetween(-6,-6); wnext=w.rangeBetween(1,1)
        for prefix,src in [('sales','sales_today'),('oos','oos_today')]:
            d=d.withColumn(f'{prefix}_lag7',F.first(src).over(wlag)).withColumn(f'{prefix}_mean7',F.avg(src).over(w7)).withColumn(f'{prefix}_mean14',F.avg(src).over(w14))
        d=d.withColumn('history_days',F.count('dt').over(w14))
        den=F.sum('available_hours').over(w7)
        d=d.withColumn('available_rate7',F.when(den>0,F.sum('available_sales').over(w7)/den))
        profile=[]
        for h in HOURS:
            v=F.when(F.col('hours_stock_status')[h]==0,F.col('hours_sale')[h]); profile.append(F.coalesce(F.avg(v).over(w7),F.col('available_rate7'),F.lit(0.)))
        d=d.withColumn('profile',F.array(*profile)).withColumn('profile_mean',F.expr('aggregate(profile,0D,(a,x)->a+x)/16')).withColumn('profile_peak',F.array_max('profile'))
        d=d.withColumn('store_oos_today',F.avg('oos_today').over(Window.partitionBy('store_id','dt'))).withColumn('product_oos_today',F.avg('oos_today').over(Window.partitionBy('product_id','dt')))
        d=d.withColumn('target_date',F.date_add('dt',1)).withColumn('next_dow',F.dayofweek('target_date')).withColumn('next_weekend',F.col('next_dow').isin(1,7).cast('int'))
        for dest,src in [('target_hours','oos_today'),('target_sales','sales_today'),('target_status','hours_stock_status'),('target_hour_sales','hours_sale'),('target_split','source_split')]: d=d.withColumn(dest,F.first(src).over(wnext))
        cols=['dt','target_date',*FEATURES,'profile','target_hours','target_sales','target_status','target_hour_sales','target_split']
        (d.select(*cols).write.mode('overwrite').parquet(str(DATA/'processed'/'features')))
        mark('Lag windows, censored-demand profile & next-day labels')
        meta=dict(mode='standalone',spark_version=spark.version,master=spark.sparkContext.master,app_id=spark.sparkContext.applicationId,default_parallelism=spark.sparkContext.defaultParallelism,shuffle_partitions=int(spark.conf.get('spark.sql.shuffle.partitions')),driver_memory=spark.sparkContext.getConf().get('spark.driver.memory','512m'),executor_memory=spark.sparkContext.getConf().get('spark.executor.memory','18g'),executor_cores=spark.sparkContext.getConf().get('spark.executor.cores','6'),raw_rows=raw_n,daily_rows=n,hourly_rows=n*24,invalid_rows=invalid,cores_max=int(spark.sparkContext.getConf().get("spark.cores.max", "6")),executor_instances=int(spark.sparkContext.getConf().get("spark.executor.instances", "1")),stores=span[2],products=span[3],date_min=str(span[0]),date_max=str(span[1]),timings=timings,source=mode)
        atomic_json(ART/'spark.json',meta)
        return meta
    finally: spark.stop()
