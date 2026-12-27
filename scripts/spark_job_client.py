"""Notebook compatibility client, delegates to the central engine."""
from .engine import run_spark_job, active_job

def main():
    import argparse
    from .engine import storage, submit
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["prepare", "verify", "all"])
    args = parser.parse_args()
    if args.stage == "all":
        storage.download_dataset()
        run_spark_job("prepare")
        submit()
        run_spark_job("verify")
    else:
        run_spark_job(args.stage)

if __name__ == "__main__":
    main()
