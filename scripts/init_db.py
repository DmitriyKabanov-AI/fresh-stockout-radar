"""One-shot ClickHouse bootstrap for fresh and already-initialized Docker volumes."""
from .warehouse import ensure_schema


if __name__ == "__main__":
    result = ensure_schema()
    print(
        "ClickHouse is ready: database={database}; tables={tables}".format(
            database=result["database"],
            tables=", ".join(result["tables"]),
        ),
        flush=True,
    )
