-- Пересчёт таблицы моделей из построчных прогнозов на тесте.
-- scored(model, y, p, threshold), параметры: cost_fp, cost_fn.
WITH confusion AS (
    SELECT model,
           COUNT(*)                                        AS n,
           SUM(y)                                          AS pos,
           SUM(IF(p >= threshold AND y = 1, 1, 0))         AS tp,
           SUM(IF(p >= threshold AND y = 0, 1, 0))         AS fp,
           SUM(IF(p <  threshold AND y = 1, 1, 0))         AS fn,
           SUM(IF(p <  threshold AND y = 0, 1, 0))         AS tn,
           AVG(POWER(p - y, 2))                            AS brier_score
    FROM scored GROUP BY model
),
by_score AS (
    SELECT model, p, SUM(y) AS pos, COUNT(*) AS n FROM scored GROUP BY model, p
),
ranked AS (
    SELECT model, pos, n,
           SUM(n)   OVER up   - (n - 1) / 2.0D  AS mid_rank,
           SUM(pos) OVER down                  AS cum_pos,
           SUM(n)   OVER down                  AS cum_n
    FROM by_score
    WINDOW up   AS (PARTITION BY model ORDER BY p      ROWS UNBOUNDED PRECEDING),
           down AS (PARTITION BY model ORDER BY p DESC ROWS UNBOUNDED PRECEDING)
),
ranking AS (
    SELECT r.model,
           (SUM(r.pos * r.mid_rank) - MAX(c.pos) * (MAX(c.pos) + 1) / 2.0D)
               / (MAX(c.pos) * (MAX(c.n) - MAX(c.pos)))       AS roc_auc,
           SUM(r.pos / c.pos * (r.cum_pos / r.cum_n))           AS average_precision
    FROM ranked r JOIN confusion c USING (model) GROUP BY r.model
)
SELECT model, n, tp, fp, fn, tn,
       (fp * {cost_fp} + fn * {cost_fn}) * 1000D / n         AS cost_per_1000,
       tp / (tp + fn)                                         AS sensitivity,
       try_divide(tp, tp + fp)                                AS precision,
       tn / (tn + fp)                                         AS specificity,
       2.0D * tp / (2.0D * tp + fp + fn)                        AS f1,
       brier_score, roc_auc, average_precision
FROM confusion JOIN ranking USING (model)
ORDER BY cost_per_1000
