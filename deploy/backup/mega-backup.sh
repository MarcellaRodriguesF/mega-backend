#!/usr/bin/env bash
# =============================================================================
# MEGA — backup do banco + arquivos (homologação/produção)
#
#   ENV_FILE=/srv/mega-homolog/api/.env BACKUP_DIR=/srv/mega-homolog/backups \
#     bash mega-backup.sh
#
# Lê DATABASE_URL e FILE_STORAGE_PATH do ENV_FILE. Gera, em uma pasta por
# execução (permissão 700): db.dump (pg_dump formato custom), storage.tar.gz,
# counts.txt (contagem de linhas das tabelas principais, para a prova de
# restauração) e SHA256SUMS. Verifica a integridade (pg_restore --list e
# tar -tz) antes de considerar o backup válido. Remove backups com mais de
# RETENTION_DAYS (padrão 14). Não altera o banco nem os arquivos de origem.
# Agendar via cron/systemd timer após validar uma restauração (mega-restore-check.sh).
# =============================================================================
set -euo pipefail
umask 077

ENV_FILE="${ENV_FILE:?Informe ENV_FILE (arquivo .env da API)}"
BACKUP_DIR="${BACKUP_DIR:?Informe BACKUP_DIR}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

read_env() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
DATABASE_URL="$(read_env DATABASE_URL)"
STORAGE_DIR="$(read_env FILE_STORAGE_PATH)"
[ -n "$DATABASE_URL" ] || { echo "DATABASE_URL ausente em $ENV_FILE" >&2; exit 1; }
[ -d "$STORAGE_DIR" ] || { echo "FILE_STORAGE_PATH inexistente: $STORAGE_DIR" >&2; exit 1; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/$STAMP"
mkdir -p "$TARGET"
echo "[backup] destino: $TARGET"

pg_dump --format=custom --no-owner --no-privileges --file="$TARGET/db.dump" --dbname="$DATABASE_URL"
psql --dbname="$DATABASE_URL" --no-psqlrc --tuples-only --no-align --field-separator='|' -c "
  SELECT 'users', count(*) FROM users UNION ALL
  SELECT 'implementations', count(*) FROM implementations UNION ALL
  SELECT 'activities', count(*) FROM activities UNION ALL
  SELECT 'tickets', count(*) FROM tickets UNION ALL
  SELECT 'ticket_attachments', count(*) FROM ticket_attachments UNION ALL
  SELECT 'daily_reports', count(*) FROM daily_reports UNION ALL
  SELECT 'daily_report_photos', count(*) FROM daily_report_photos UNION ALL
  SELECT 'audit_logs', count(*) FROM audit_logs UNION ALL
  SELECT '_prisma_migrations', count(*) FROM _prisma_migrations
  ORDER BY 1" > "$TARGET/counts.txt"
# Caminho do pacote relativo (o "-f" com letra de unidade confunde o tar do Windows).
( cd "$STORAGE_DIR" && tar -czf - . ) > "$TARGET/storage.tar.gz"

# Integridade: o dump é legível e o pacote de arquivos abre.
pg_restore --list "$TARGET/db.dump" > /dev/null
tar -tz < "$TARGET/storage.tar.gz" > /dev/null
( cd "$TARGET" && sha256sum db.dump storage.tar.gz counts.txt > SHA256SUMS )
echo "[backup] ok: $(du -sh "$TARGET" | cut -f1) — $(wc -l < "$TARGET/counts.txt") tabelas contadas"

# Retenção: só pastas no formato do carimbo, mais antigas que RETENTION_DAYS.
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*T*Z' -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} +
