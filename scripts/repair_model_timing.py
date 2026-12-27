"""Repair only the missing legacy analytics stage in the current report, without retraining."""
from __future__ import annotations

import argparse
import re
from pathlib import Path

from . import storage as cfg

STAGE = "Операционная аналитика"
START = "ML: операционная аналитика, 30 горизонтов и профиль восстановления"
END = "ML: сохранение полного CSV и публикация метрик"
CLOCK = re.compile(r"^(\d\d):(\d\d):(\d\d)\s+(.*)$")


def analytics_seconds(log: str, run_id: str) -> int:
    """Use one verified log for this report; HH:MM:SS has one-second resolution."""
    entries = []
    for line in log.splitlines():
        match = CLOCK.match(line)
        if match:
            hh, mm, ss = map(int, match.groups()[:3])
            if hh < 24 and mm < 60 and ss < 60:
                entries.append((hh * 3600 + mm * 60 + ss, match.group(4)))
    # The current worker's final summary identifies the completed report.
    summary = re.compile(r"^Расчёт " + re.escape(run_id[:8]) + r": данные до ")
    ends = [i for i, (_, msg) in enumerate(entries) if summary.match(msg)]
    starts = [i for i, (_, msg) in enumerate(entries) if msg == START]
    stops = [i for i, (_, msg) in enumerate(entries) if msg == END]
    if len(ends) != 1 or len(starts) != 1 or len(stops) != 1 or not starts[0] < stops[0] < ends[0]:
        raise ValueError("Лог не подтверждает единственный завершённый этап текущего run_id")
    elapsed = (entries[stops[0]][0] - entries[starts[0]][0]) % 86400
    if elapsed <= 0:
        raise ValueError("В логе отсутствует измеримое время")
    return elapsed


def matching_logs(jobs: Path, run_id: str):
    for path in jobs.glob("*.log"):
        state = path.with_suffix(".json")
        if not state.is_file() or cfg.read_json(state).get("state") != "success":
            continue
        try:
            yield path, analytics_seconds(path.read_text(encoding="utf-8", errors="replace"), run_id)
        except ValueError:
            continue


def repair(report_path: Path, jobs: Path, dry_run: bool = False):
    report = cfg.read_json(report_path)
    run_id = report["run_id"]
    stages = report["stages"]
    if any(row["stage"] == STAGE for row in stages):
        print(f"{run_id[:8]}: этап уже учтён; изменений нет")
        return False
    matches = list(matching_logs(jobs, run_id))
    if len(matches) != 1:
        raise RuntimeError(f"Нужно ровно одно успешное совпадение лога для {run_id[:8]}, найдено {len(matches)}; отчёт не изменён")
    path, seconds = matches[0]
    row = {
        "stage": STAGE,
        "kind": "ml",
        "expression": "30 горизонтов + профиль восстановления (время по сохранённому логу, точность до секунды)",
        "inputs": "месячный прогноз и обученные модели",
        "output": "analytics_month.parquet; recovery_profile.json",
        "rows": (report.get("holdout") or {}).get("planned"),
        "seconds": seconds,
    }
    # Insert in pipeline order before publication, not after.
    index = next((i for i, stage in enumerate(stages) if stage["stage"] in (
        "Экспорт метрик в CSV", "Запись метрик в ClickHouse"
    )), len(stages))
    stages.insert(index, row)
    print(f"{run_id[:8]}: {STAGE} +{seconds} с (лог {path.name}); сумма этапов {sum(s['seconds'] for s in stages):.1f} с")
    if not dry_run:
        cfg.atomic_json(report_path, report)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="показать результат, не менять отчёт")
    args = parser.parse_args()
    with cfg.pipeline_lock():
        repair(cfg.ART / "report.json", cfg.ART / "jobs", args.dry_run)


if __name__ == "__main__":
    main()
