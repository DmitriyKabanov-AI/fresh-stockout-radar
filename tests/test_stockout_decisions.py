"""Monthly calibration, operational cost and the separate review queue."""
import numpy as np
import pandas as pd
import pytest

from scripts import metrics as mt, model


def test_priority_threshold_ties_and_no_signal():
    # 0.9 and 0.5 tie on Youden J. Prefer recall, including ties at the cutoff.
    y = np.array([1, 0, 1, 0])
    p = np.array([0.9, 0.7, 0.5, 0.1])
    threshold = mt.priority_threshold(y, p)
    assert threshold == 0.5
    assert mt.priority_threshold(y, np.ones(4)) is None
    assert mt.priority_threshold(np.zeros(4), p) is None
    assert mt.priority_metrics(y, p, None, 1, 5) is None
    result = mt.priority_metrics(y, p, threshold, 1, 5)
    assert (result["tp"], result["fp"], result["fn"], result["tn"]) == (2, 1, 0, 1)
    assert result["balanced_accuracy"] == 0.75
    assert result["cost_per_1000"] == 250
    assert mt.priority_metrics(y[:1], p[:1], threshold, 1, 5)["balanced_accuracy"] is None


def test_calibration_roundtrip_and_batch_invariance(monkeypatch):
    rng = np.random.default_rng(42)
    n = 1200
    x = pd.DataFrame({k: rng.random(n) for k in model.FEATURES})
    x["horizon"] = np.tile(np.arange(1, 31), n // 30)
    raw = rng.uniform(.25, .75, n)
    y = (rng.random(n) < (.7 * x.oos_rate28 + .3 * raw)).to_numpy(int)
    cal = model.Platt().fit(raw, y, x)
    restored = model.Platt.from_params(cal.params())
    assert cal.context and restored.context
    # Nothing from target day labels or any other batch should enter prediction.
    with pytest.raises(ValueError):
        restored(raw)
    expected = cal(raw, x)
    x["target_any"] = 1 - y
    x["p"] = raw
    monkeypatch.setattr(model.cfg, "PREDICT_BATCH", 137)
    class Estimator:
        def raw(self, frame):
            return frame.p.to_numpy()
    actual = model._predict_batches(Estimator(), restored, x, "check")
    np.testing.assert_allclose(actual, expected, atol=1e-12)
    assert np.isfinite(actual).all() and (actual >= 0).all() and (actual <= 1).all()
    # Existing univariate calibration files still load.
    old = model.Platt.from_params({"coef": 1., "intercept": 0.})
    np.testing.assert_allclose(old(raw), raw)
    assert not model.Platt().fit(raw[:30], y[:30], x.iloc[:30]).context


def test_priority_queue_preserves_economic_tradeoff():
    # A stockout costs five times more than a false alarm. An extra queue
    # should never turn a missed stockout into an apparent saving.
    cut = mt.priority_threshold([0, 0, 1, 1], [.25, .40, .65, .80])
    y = np.array([0, 0, 1, 1])
    p = np.array([.35, .50, .60, .75])
    economic = mt.priority_metrics(y, p, mt.cost_threshold(1, 5), 1, 5)
    queue = mt.priority_metrics(y, p, cut, 1, 5)
    assert economic["alert_share"] == 1
    assert queue["alert_share"] == .25
    assert queue["balanced_accuracy"] > economic["balanced_accuracy"]
    assert queue["cost_per_1000"] > economic["cost_per_1000"]
