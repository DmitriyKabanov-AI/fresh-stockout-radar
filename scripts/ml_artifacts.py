"""Write model-by-model Parquet files without concatenating all model grids in RAM."""
from pathlib import Path
import os
import tempfile


def write_parquet_tables(path: Path, tables, compression="zstd") -> None:
    import pyarrow.parquet as pq

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, suffix=".parquet.tmp")
    os.close(fd)
    writer = None
    try:
        for table in tables:
            if writer is None:
                writer = pq.ParquetWriter(temp, table.schema, compression=compression)
            writer.write_table(table, row_group_size=262144)
        if writer is None:
            raise ValueError("No tables to write")
        writer.close()
        writer = None
        os.chmod(temp, 0o644)
        os.replace(temp, path)
    finally:
        if writer is not None:
            writer.close()
        if os.path.exists(temp):
            os.unlink(temp)
