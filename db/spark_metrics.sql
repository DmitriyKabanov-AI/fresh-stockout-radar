-- Spark SQL 3.5. Вход — временное представление scored(model, y, p, threshold).
-- Выполняется в spark/pipeline.py, отдельно от инициализации ClickHouse.
-- Независимый расчёт 35 метрик для каждого периода (ML Test и Forecast).
-- Параметры cost_fp, cost_fn, prior, threshold берутся из отчёта, а не из .env.
-- Группировка одинаковых p обеспечивает точный учёт ties в ROC-AUC и AP.
WITH confusion AS (
    SELECT model, COUNT(*) AS n, SUM(CAST(y AS BIGINT)) AS pos,
           SUM(IF(p >= threshold AND y = 1, 1, 0)) AS tp,
           SUM(IF(p >= threshold AND y = 0, 1, 0)) AS fp,
           SUM(IF(p <  threshold AND y = 1, 1, 0)) AS fn,
           SUM(IF(p <  threshold AND y = 0, 1, 0)) AS tn,
           SUM(IF(y IS NULL OR y NOT IN (0,1) OR p IS NULL OR isnan(p) OR p < 0 OR p > 1
                  OR threshold IS NULL OR isnan(threshold) OR threshold NOT BETWEEN 0 AND 1
                  OR ABS(threshold - {threshold}) > 1e-12, 1, 0)) AS invalid,
           AVG(POWER(p - y, 2)) AS brier_score,
           AVG(POWER({prior} - y, 2)) AS brier_reference,
           AVG(-y * LN(GREATEST(1e-9, LEAST(1D-1e-9, p)))
               -(1-y) * LN(1D-GREATEST(1e-9, LEAST(1D-1e-9, p)))) AS log_loss
    FROM scored GROUP BY model
),
by_score AS (
    SELECT model, p, SUM(CAST(y AS BIGINT)) AS pos, COUNT(*) AS n
    FROM scored GROUP BY model, p
),
ranked AS (
    SELECT model, pos, n,
           SUM(n) OVER up - (n - 1) / 2.0D AS mid_rank,
           SUM(pos) OVER down AS cum_pos, SUM(n) OVER down AS cum_n
    FROM by_score
    WINDOW up AS (PARTITION BY model ORDER BY p ROWS UNBOUNDED PRECEDING),
           down AS (PARTITION BY model ORDER BY p DESC ROWS UNBOUNDED PRECEDING)
),
ranking AS (
    SELECT r.model,
           CASE WHEN MAX(c.pos) > 0 AND MAX(c.pos) < MAX(c.n)
                THEN try_divide(SUM(r.pos * r.mid_rank) - CAST(MAX(c.pos) AS DOUBLE) * (MAX(c.pos)+1) / 2.0D,
                                CAST(MAX(c.pos) AS DOUBLE) * (MAX(c.n)-MAX(c.pos))) END AS roc_auc,
           CASE WHEN MAX(c.pos) > 0 AND MAX(c.pos) < MAX(c.n)
                THEN SUM(try_divide(r.pos, c.pos) * try_divide(r.cum_pos, r.cum_n)) END AS average_precision
    FROM ranked r JOIN confusion c USING (model) GROUP BY r.model
),
bins AS (
    SELECT model, LEAST(CAST(FLOOR(p*10D) AS INT), 9) AS bin,
           SUM(p*n) AS sum_p, SUM(pos) AS sum_y
    FROM by_score GROUP BY model, LEAST(CAST(FLOOR(p*10D) AS INT), 9)
),
calibration AS (
    SELECT model, SUM(ABS(sum_p-sum_y)) AS error_sum FROM bins GROUP BY model
),
rates AS (
    SELECT c.*, r.roc_auc, r.average_precision,
           try_divide(cal.error_sum, c.n) AS ece,
           try_divide(tp, tp+fn) AS sensitivity, try_divide(tn, tn+fp) AS specificity,
           try_divide(tp, tp+fp) AS precision, try_divide(tn, tn+fn) AS npv,
           try_divide(tp+tn, n) AS accuracy,
           try_divide(CAST(tp+fp AS DOUBLE)*(tp+fn)+CAST(tn+fn AS DOUBLE)*(tn+fp),
                      CAST(n AS DOUBLE)*n) AS chance,
           coalesce(try_divide(2D*tp, 2D*tp+fp+fn), 0D) AS f1,
           try_divide(2D*tn, 2D*tn+fn+fp) AS f1_neg
    FROM confusion c JOIN ranking r USING (model) JOIN calibration cal USING (model)
)
SELECT model, n, tp, tn, fp, fn, invalid,
       try_divide((fp*{cost_fp}+fn*{cost_fn})*1000D,n) AS cost_per_1000,
       sensitivity, precision, average_precision, specificity, npv,
       coalesce(try_divide(CAST(tp AS DOUBLE)*tn-CAST(fp AS DOUBLE)*fn,
          SQRT(CAST(tp+fp AS DOUBLE)*(tp+fn)*(tn+fp)*(tn+fn))),0D) AS mcc,
       brier_score, 1D-try_divide(brier_score,brier_reference) AS brier_skill_score,
       coalesce(try_divide(1.25D*tp,1.25D*tp+0.25D*fn+fp),0D) AS f05,
       coalesce(try_divide(5D*tp,5D*tp+4D*fn+fp),0D) AS f2,
       coalesce(try_divide(1.25D*tn,1.25D*tn+0.25D*fp+fn),0D) AS f05_neg,
       coalesce(try_divide(5D*tn,5D*tn+4D*fp+fn),0D) AS f2_neg,
       roc_auc, f1, ece, accuracy,
       (sensitivity+specificity)/2D AS balanced_accuracy,
       try_divide(fp,fp+tn) AS fpr, try_divide(fn,fn+tp) AS fnr,
       try_divide(fp,fp+tp) AS fdr, try_divide(fn,fn+tn) AS forate,
       f1_neg, (try_divide(2D*tp,2D*tp+fp+fn)+f1_neg)/2D AS macro_f1,
       SQRT(sensitivity*specificity) AS gmean,
       try_divide(accuracy-chance,1D-chance) AS kappa,
       sensitivity+specificity-1D AS youden_j,
       log_loss, try_divide(tp+fp,n) AS alert_share, try_divide(pos,n) AS prevalence
FROM rates
ORDER BY cost_per_1000, model
