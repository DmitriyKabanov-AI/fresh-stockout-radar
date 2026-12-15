from pathlib import Path
import os
ROOT = Path(os.getenv('PROJECT_ROOT', Path(__file__).resolve().parents[1]))
DATA = ROOT / 'data'; MODELS = ROOT / 'models'; ART = MODELS / 'artifacts'
SEED = 42
HOURS = list(range(6,22))
IDS = ['city_id','store_id','product_id','first_category_id','second_category_id','third_category_id','management_group_id']
FEATURES = IDS + ['next_dow','next_weekend','sales_today','oos_today','discount_today','activity_today','holiday_today','temp_today','rain_today','sales_lag7','oos_lag7','sales_mean7','sales_mean14','oos_mean7','oos_mean14','available_rate7','store_oos_today','product_oos_today','history_days','profile_mean','profile_peak']
COST_FP= float(os.getenv('COST_FP','1')); COST_FN=float(os.getenv('COST_FN','5'))
TRAIN_CAP=int(os.getenv('TRAIN_CAP','400000')); EVAL_CAP=int(os.getenv('EVAL_CAP','350000'))
THREADS=int(os.getenv('ML_THREADS','4'))