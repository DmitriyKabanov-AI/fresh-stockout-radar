#!/usr/bin/env bash
# Установка и обновление Fresh Stockout Radar.
#   bash utils/deploy.sh [ПАПКА]
# Без аргумента берётся папка уже запущенного проекта, иначе /opt/fresh-stockout-radar.
# Не трогает: data/raw, data/reference, модели, отчёты, тома Docker, базу radar (50K).
set -euo pipefail

NAME=fresh-stockout-radar
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\nОшибка: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "не найден docker"
docker compose version >/dev/null 2>&1 || die "нужен плагин docker compose v2"
docker info >/dev/null 2>&1 || die "демон Docker недоступен"

TARGET="${1:-}"
if [[ -z "$TARGET" ]]; then
  TARGET="$(docker ps -a --filter "label=com.docker.compose.project=$NAME" \
    --format '{{.Label "com.docker.compose.project.working_dir"}}' | sort -u | head -n 1)"
  TARGET="${TARGET:-/opt/$NAME}"
fi
mkdir -p "$TARGET"
TARGET="$(cd "$TARGET" && pwd)"
[[ "$TARGET" == "/" || "$TARGET" == "/opt" || "$TARGET" == "$HOME" ]] && die "нельзя ставить проект в $TARGET"
say "Папка проекта: $TARGET"

# Защита от установки поверх чужого проекта.
if [[ "$SRC" != "$TARGET" && -n "$(ls -A "$TARGET")" ]]; then
  found="$(grep -hE '^name:' "$TARGET"/{compose,docker-compose}.y*ml 2>/dev/null | head -n 1 | tr -d "\"' " | cut -d: -f2 || true)"
  [[ "$found" == "$NAME" ]] || die "в $TARGET лежит другой проект (${found:-без имени}). Укажите другую папку."
fi

free_gb=$(( $(df -Pk "$TARGET" | awk 'NR==2 {print $4}') / 1024 / 1024 ))
(( free_gb >= 20 )) || die "свободно ${free_gb} ГБ, нужно не меньше 20"
ram_gb=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 / 1024 ))
if (( ram_gb < 30 )); then
  echo "Внимание: ОЗУ ${ram_gb} ГБ. Настройки рассчитаны на 32 ГБ; уменьшите SPARK_* и ENGINE_MEM_LIMIT в .env."
fi

OLD_ENV=""
if [[ "$SRC" != "$TARGET" ]]; then
  if [[ -f "$TARGET/compose.yaml" ]]; then
    BACKUP="$(dirname "$TARGET")/backups/$NAME-$(date +%Y%m%d-%H%M%S).tgz"
    say "Резервная копия кода и .env: $BACKUP"
    mkdir -p "$(dirname "$BACKUP")"
    (umask 077; tar -C "$TARGET" --exclude=./data/raw --exclude=./data/processed --exclude=./data/spark-temp \
      --exclude=./spark-state --exclude='*/node_modules' --exclude=./models/artifacts -czf "$BACKUP" .)
    say "Останавливаю контейнеры, тома сохраняются"
    (cd "$TARGET" && docker compose down --remove-orphans)
  fi
  [[ -f "$TARGET/.env" ]] && OLD_ENV="$(cat "$TARGET/.env")"
  say "Копирую файлы"
  # Код заменяется целиком, иначе старые модули остались бы рядом с новыми.
  for dir in airflow/scripts db docs frontend scripts spark utils models/notebooks; do
    rm -rf "${TARGET:?}/$dir"
    mkdir -p "$(dirname "$TARGET/$dir")"
    cp -a "$SRC/$dir" "$TARGET/$dir"
  done
  mkdir -p "$TARGET"/{data/raw,data/processed,data/reference,models/artifacts/predictions,spark-state}
  for file in cities.csv categories.csv README.md; do
    [[ -f "$TARGET/data/reference/$file" ]] || cp "$SRC/data/reference/$file" "$TARGET/data/reference/"
  done
  for file in compose.yaml Dockerfile requirements.txt README.md .env.example .dockerignore .gitignore; do
    cp "$SRC/$file" "$TARGET/$file"
  done
elif [[ -f "$TARGET/.env" ]]; then
  OLD_ENV="$(cat "$TARGET/.env")"
fi
cd "$TARGET"

say "Настраиваю .env"
old() { printf '%s\n' "$OLD_ENV" | sed -n "s/^$1=//p" | tail -n 1 | tr -d '\r'; }
put() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "$1="* ]]; then printf '%s=%s\n' "$1" "$2"; else printf '%s\n' "$line"; fi
  done < .env > .env.tmp
  mv .env.tmp .env
}
if [[ "$OLD_ENV" == *TARGET_WINDOW=* ]]; then
  echo "Найден .env версии 2, оставляю без изменений."
else
  umask 077
  cp .env.example .env
  for key in SERVER_BIND_IP FRONTEND_HOST_PORT API_HOST_PORT AIRFLOW_HOST_PORT JUPYTER_HOST_PORT \
             SPARK_HOST_PORT CH_HOST_PORT COST_FP COST_FN JUPYTER_TOKEN CH_PASSWORD; do
    value="$(old "$key")"
    if [[ -z "$value" ]]; then
      case "$key" in
        CH_PASSWORD)
          docker volume inspect "${NAME}_ch-data" >/dev/null 2>&1 && \
            die "том ClickHouse уже есть, а CH_PASSWORD в прежнем .env не найден. Впишите старый пароль в $TARGET/.env"
          value="$(openssl rand -hex 24)" ;;
        JUPYTER_TOKEN) value="$(openssl rand -hex 24)" ;;
        *) continue ;;
      esac
    fi
    put "$key" "$value"
  done
fi
chmod 600 .env
umask 022
docker compose config -q

say "Собираю образы"
docker compose build
say "Запускаю"
# Зависимости в compose.yaml ждут готовности ClickHouse, Spark, engine и api.
docker compose up -d --remove-orphans || {
  docker compose ps
  die "не все сервисы поднялись. Журнал: cd $TARGET && docker compose logs --tail 80"
}

env_value() { sed -n "s/^$1=//p" .env | tail -n 1; }
say "Готово"
cat <<EOF
Интерфейс:  http://$(env_value SERVER_BIND_IP):$(env_value FRONTEND_HOST_PORT)

Полный расчёт (загрузка, Spark, обучение, сверка):
  cd $TARGET && docker compose exec -T notebook python -m scripts.cli all

Журнал обучения:
  tail -f $TARGET/models/artifacts/jobs/*.log
EOF
