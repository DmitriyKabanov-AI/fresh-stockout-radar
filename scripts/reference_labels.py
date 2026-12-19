"""Проверенные названия обезличенных идентификаторов FreshRetailNet-50K.

Официальные данные не раскрывают соответствия. Справочник добавляется
вручную только при наличии подтверждённого источника. Расчёты и SQL
по-прежнему используют исходные числовые идентификаторы.
"""
import csv
from .config import DATA

SOURCE_URL = 'https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K'
FIELDS = {'id', 'name_ru', 'source'}


def read_reference_labels():
    result = {'cities': {}, 'categories': {}, 'warnings': [],
              'dataset_url': SOURCE_URL}
    for key in ('cities', 'categories'):
        path = DATA / 'reference' / f'{key}.csv'
        if not path.is_file():
            continue
        try:
            labels = {}
            with path.open(encoding='utf-8-sig', newline='') as handle:
                reader = csv.DictReader(handle, delimiter=',')
                if not FIELDS.issubset(reader.fieldnames or []):
                    raise ValueError('Ожидаются столбцы id,name_ru,source')
                for line, row in enumerate(reader, 2):
                    raw = (row.get('id') or '').strip()
                    name = (row.get('name_ru') or '').strip()
                    source = (row.get('source') or '').strip()
                    if not raw and not name and not source:
                        continue
                    if not raw.isascii() or not raw.isdecimal() or not name or not source:
                        raise ValueError(f'Строка {line}: нужен ID, название и источник')
                    index = str(int(raw))
                    if index in labels:
                        raise ValueError(f'Строка {line}: повтор ID {index}')
                    labels[index] = {'name': name, 'source': source}
            result[key] = labels
        except (OSError, UnicodeError, csv.Error, ValueError) as exc:
            result['warnings'].append(f'{path.name}: {exc}')
    return result
