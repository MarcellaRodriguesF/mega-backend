#!/usr/bin/env bash
# =============================================================================
# MEGA — prova de restauração de um backup (em banco DESCARTÁVEL)
#
#   ENV_FILE=/srv/mega-homolog/api/.env bash mega-restore-check.sh /srv/mega-homolog/backups/<pasta>
#
# 1. confere SHA256SUMS;
# 2. cria o banco descartável <banco>_restorecheck (mesmo servidor), restaura
#    o dump e compara a contagem de linhas com counts.txt;
# 3. extrai storage.tar.gz em pasta temporária e confere a quantidade de arquivos;
# 4. remove o banco e a pasta temporários.
# Nunca restaura sobre o banco de origem. Backup só é válido se passar aqui.
# =============================================================================
set -euo pipefail
umask 077

SOURCE="${1:?Informe a pasta do backup}"
ENV_FILE="${ENV_FILE:?Informe ENV_FILE (arquivo .env da API)}"
read_env() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
DATABASE_URL="$(read_env DATABASE_URL)"

( cd "$SOURCE" && sha256sum --check --quiet SHA256SUMS )
echo "[restauração] checksums ok"

BASE="${DATABASE_URL%%\?*}"; DBNAME="${BASE##*/}"; SERVER="${BASE%/*}"
CHECK_DB="${DBNAME}_restorecheck"
case "$CHECK_DB" in *_restorecheck) ;; *) echo "nome inválido" >&2; exit 1;; esac
[ "$CHECK_DB" != "$DBNAME" ] || { echo "recusado: destino igual à origem" >&2; exit 1; }
CHECK_URL="$SERVER/$CHECK_DB"
MAINT_URL="$SERVER/postgres"
TMP="$(mktemp -d)"
cleanup() {
  psql --dbname="$MAINT_URL" --no-psqlrc -q -c "DROP DATABASE IF EXISTS \"$CHECK_DB\"" > /dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

psql --dbname="$MAINT_URL" --no-psqlrc -q -c "DROP DATABASE IF EXISTS \"$CHECK_DB\"" -c "CREATE DATABASE \"$CHECK_DB\"" > /dev/null
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$CHECK_URL" "$SOURCE/db.dump"
psql --dbname="$CHECK_URL" --no-psqlrc --tuples-only --no-align --field-separator='|' -c "
  SELECT 'users', count(*) FROM users UNION ALL
  SELECT 'implementations', count(*) FROM implementations UNION ALL
  SELECT 'activities', count(*) FROM activities UNION ALL
  SELECT 'tickets', count(*) FROM tickets UNION ALL
  SELECT 'ticket_attachments', count(*) FROM ticket_attachments UNION ALL
  SELECT 'daily_reports', count(*) FROM daily_reports UNION ALL
  SELECT 'daily_report_photos', count(*) FROM daily_report_photos UNION ALL
  SELECT 'audit_logs', count(*) FROM audit_logs UNION ALL
  SELECT '_prisma_migrations', count(*) FROM _prisma_migrations
  ORDER BY 1" > "$TMP/restored-counts.txt"
if diff -q "$SOURCE/counts.txt" "$TMP/restored-counts.txt" > /dev/null; then
  echo "[restauração] banco ok: contagens idênticas ($(wc -l < "$TMP/restored-counts.txt") tabelas)"
else
  echo "[restauração] FALHOU: contagens diferentes" >&2; diff "$SOURCE/counts.txt" "$TMP/restored-counts.txt" >&2; exit 1
fi

mkdir "$TMP/storage"
( cd "$TMP/storage" && tar -xz ) < "$SOURCE/storage.tar.gz"
EXPECTED="$(tar -tz < "$SOURCE/storage.tar.gz" | grep -vc '/$' || true)"
RESTORED="$(find "$TMP/storage" -type f | wc -l | tr -d ' ')"
[ "$EXPECTED" = "$RESTORED" ] || { echo "[restauração] FALHOU: arquivos $RESTORED de $EXPECTED" >&2; exit 1; }
echo "[restauração] arquivos ok: $RESTORED"
echo "[restauração] APROVADA (banco descartável e pasta temporária removidos ao sair)"
