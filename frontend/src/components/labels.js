// Коды полей и API остаются неизменными; переводим только отображение.
export const labels={
 roc_auc:'ROC-AUC',average_precision:'Средняя точность (AP)',pr_auc_trapezoid:'PR-AUC (трапеции)',
 accuracy:'Доля верных ответов',balanced_accuracy:'Сбалансированная точность',
 precision:'Точность (Precision)',recall:'Полнота (Recall)',f1:'F1',f2:'F2',f05:'F0,5',
 specificity:'Специфичность (TNR)',sensitivity:'Чувствительность (TPR)',lr_plus:'LR+',lr_minus:'LR−',
 npv:'Точность отрицательных прогнозов (NPV)',mcc:'Коэффициент Мэтьюса (MCC)',kappa:'Каппа Коэна',
 f1_macro:'F1 (по классам)',f1_weighted:'F1 (взвешенная)',precision_macro:'Точность (по классам)',
 recall_macro:'Полнота (по классам)',fpr:'Доля ложных тревог (FPR)',fnr:'Доля пропусков (FNR)',
 fdr:'Доля ложных обнаружений',forate:'Доля ошибочных отрицаний',g_mean:'Геометрическое среднее',
 youden_j:'Индекс Юдена',csi:'Индекс Жаккара',log_loss:'Логарифмические потери',
 brier_score:'Ошибка Брайера',brier_skill_score:'Относительное качество Брайера',ece:'Ошибка калибровки (ECE)',
 mce:'Макс. ошибка калибровки (MCE)',ks:'Статистика KS',cost_per_1000:'Цена ошибок / 1 000',
 n_scored:'Число наблюдений',mae:'Средняя абсолютная ошибка (MAE)',rmse:'Среднеквадратичная ошибка (RMSE)',
 r2:'Коэффициент детерминации R²',wape:'Взвешенная ошибка (WAPE)',mape:'MAPE (ненулевой факт)',
 smape:'Симметричная ошибка (sMAPE)',bias:'Смещение',max_error:'Максимальная ошибка',
 f05_neg:'F0,5 · наличие',f2_neg:'F2 · наличие',train_sec:'Время обучения'
};
export const featureLabels={
 city_id:'Город',store_id:'Магазин',product_id:'Товар',first_category_id:'Категория 1-го уровня',
 second_category_id:'Категория 2-го уровня',third_category_id:'Категория 3-го уровня',management_group_id:'Группа управления',
 next_dow:'День недели прогноза',next_weekend:'Выходной в день прогноза',sales_today:'Продажи за день',
 oos_today:'Часы дефицита за день',discount_today:'Скидка за день',activity_today:'Акция за день',
 holiday_today:'Праздник за день',temp_today:'Температура за день',rain_today:'Осадки за день',
 sales_lag7:'Продажи за 7 дней до прогноза',oos_lag7:'Дефицит за 7 дней до прогноза',
 sales_mean7:'Средние продажи · 7 дней',sales_mean14:'Средние продажи · 14 дней',
 oos_mean7:'Средний дефицит · 7 дней',oos_mean14:'Средний дефицит · 14 дней',
 available_rate7:'Продажи в час наличия · 7 дней',store_oos_today:'Средний дефицит в магазине',
 product_oos_today:'Средний дефицит товара',history_days:'Дней истории',profile_mean:'Средний спрос по часам',
 profile_peak:'Пиковый спрос по часам'
};
export const stageLabels={
 'Read & validate daily data':'Чтение и проверка дневных данных',
 'Expand & write hourly facts':'Разворот 24 часов и запись фактов',
 'Lag windows, censored-demand profile & next-day labels':'Лаги, профиль спроса и целевая переменная',
 'ClickHouse hourly publication':'Загрузка почасовых фактов в ClickHouse',
 'CatBoost classification':'Обучение · CatBoost (классификация)',
 'CatBoost conditional duration':'Обучение · CatBoost (регрессия)',
 'Platt calibration':'Калибровка Платта и расчёт вероятностей',
 'Holdout evaluation & drift':'Оценка на тесте и расчёт дрейфа',
 'TreeSHAP (raw log-odds)':'Объяснение прогноза · TreeSHAP',
 'Next-day inference':'Прогноз на следующий день',
 'ClickHouse forecast publication':'Запись прогнозов в ClickHouse',
 'Load chronological splits':'Загрузка хронологических выборок',
 'Synthetic data & pandas reference features':'Синтетические данные и признаки pandas'
};
export const splitLabels={train:'Обучение',calibration:'Калибровка',test:'Тест'};
export const referenceName=(report,type,id)=>{
 const item=report?.reference_labels?.[type]?.[String(id)];
 return item?.name || (type==='cities'?'Город не раскрыт':'Категория не раскрыта')+' · '+id;
};
export const referenceTitle=(report,type,id)=>{
 const item=report?.reference_labels?.[type]?.[String(id)];
 return item?.name ? 'Исходный ID: '+id+' · Источник: '+item.source : 'Исходный ID: '+id+' · Название в датасете не опубликовано';
};
