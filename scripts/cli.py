import argparse
import fcntl
import time

from .config import ART, DATA
from .io import read_json, atomic_json


def pipeline(mode="real", asof=None, download=False, publish=True):
    """Train/score from features already prepared by the Jupyter Spark notebook."""
    from .model import load_splits, run

    if download:
        raise RuntimeError(
            "Dataset download is notebook-only: run 00_download_dataset.ipynb. "
            "Spark ETL is notebook-only: run 01_data_quality_and_eda.ipynb."
        )

    feature_path = DATA / "processed" / "features"
    if not feature_path.exists():
        raise RuntimeError(
            "Spark features are missing. Run models/notebooks/"
            "01_data_quality_and_eda.ipynb in JupyterLab first."
        )

    meta_path = ART / "spark.json"
    if not meta_path.is_file():
        raise RuntimeError(
            "Spark metadata is missing. Run models/notebooks/"
            "01_data_quality_and_eda.ipynb in JupyterLab first."
        )
    meta = read_json(meta_path)
    if meta.get("source") != mode:
        raise RuntimeError(
            f"Prepared feature source is {meta.get('source')!r}, requested {mode!r}."
        )

    if publish:
        from .warehouse import ensure_schema
        ensure_schema()

    return run(load_splits(asof), meta, source=mode, publish=publish)


def main():
    parser = argparse.ArgumentParser(description="Fresh Stockout Radar")
    parser.add_argument(
        "command",
        choices=["download", "train", "pipeline", "demo-local"],
    )
    parser.add_argument("--mode", choices=["real", "demo"], default="real")
    parser.add_argument("--asof")
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--no-warehouse", action="store_true")
    args = parser.parse_args()

    ART.mkdir(exist_ok=True, parents=True)
    with (ART / ".pipeline.lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another pipeline is running")

        if args.command == "download":
            from .download import run as fetch
            fetch()
        elif args.command == "train":
            from .model import load_splits, run
            meta = read_json(ART / "spark.json")
            if not args.no_warehouse:
                from .warehouse import ensure_schema
                ensure_schema()
            run(
                load_splits(args.asof),
                meta,
                source=meta["source"],
                publish=not args.no_warehouse,
            )
        elif args.command == "pipeline":
            pipeline(
                args.mode,
                args.asof,
                args.download,
                not args.no_warehouse,
            )
        else:
            from .demo import generate, local_features
            from .model import local_splits, run

            started = time.perf_counter()
            raw = generate()
            data = local_features(raw)
            meta = dict(
                mode="pandas reference",
                source="demo",
                daily_rows=len(raw),
                hourly_rows=None,
                stores=raw.store_id.nunique(),
                products=raw.product_id.nunique(),
                date_min=raw.dt.min(),
                date_max=raw.dt.max(),
                timings={
                    "Synthetic data & pandas reference features":
                        round(time.perf_counter() - started, 3)
                },
            )
            run(local_splits(data), meta, source="demo", publish=False)


if __name__ == "__main__":
    main()
