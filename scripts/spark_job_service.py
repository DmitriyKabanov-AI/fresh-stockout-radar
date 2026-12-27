"""Compatibility entry point; active Spark service lives in scripts.engine."""
from .engine import Jobs, job_environment, read_cgroup, create_handler, serve_spark_jobs

main = serve_spark_jobs
if __name__ == "__main__":
    main()
