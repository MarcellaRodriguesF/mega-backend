#!/usr/bin/env bash
# =============================================================================
# MEGA — inspeção do servidor dedicado (SOMENTE LEITURA)
#
# Não instala, não atualiza, não altera arquivos, serviços, firewall ou
# usuários. Não pede senha: comandos que exigem root usam `sudo -n` e apenas
# registram "sem permissão" se não houver sudo sem senha.
#
# Uso (no servidor):   bash inspect-server.sh > inspecao-mega.txt 2>&1
# Depois, envie o arquivo gerado. Revise antes: ele contém nomes de host,
# IPs e versões instaladas, mas nenhuma senha, chave ou variável de ambiente.
#
# Alvo do teste de ping (opcional): bash inspect-server.sh 192.0.2.10
# =============================================================================
set -u
PING_TARGET="${1:-1.1.1.1}"

section() { printf '\n==================== %s ====================\n' "$1"; }
run() {
  # Executa um comando somente de leitura, mostrando-o antes da saída.
  printf '\n$ %s\n' "$*"
  if ! command -v "${1}" >/dev/null 2>&1 && [ "$1" != "sudo" ]; then
    echo "(comando não encontrado)"
    return 0
  fi
  timeout 20 "$@" 2>&1 | head -n 80
  return 0
}
as_root() {
  # Somente leitura com sudo não interativo (nunca pede senha).
  printf '\n$ sudo -n %s\n' "$*"
  if [ "$(id -u)" -eq 0 ]; then timeout 20 "$@" 2>&1 | head -n 80; return 0; fi
  if sudo -n true 2>/dev/null; then timeout 20 sudo -n "$@" 2>&1 | head -n 80; else echo "(sem sudo sem senha: verificar manualmente como root)"; fi
  return 0
}

section "Data e identificação"
run date -Is
run hostname
run uname -a
[ -r /etc/os-release ] && { printf '\n$ cat /etc/os-release\n'; cat /etc/os-release; }
run timedatectl
run uptime

section "Acesso administrativo"
run id
printf '\n$ sudo -n true\n'; if [ "$(id -u)" -eq 0 ]; then echo "executando como root"; elif sudo -n true 2>/dev/null; then echo "sudo sem senha: SIM"; else echo "sudo sem senha: NÃO (pode existir sudo com senha)"; fi
[ -d /usr/local/cpanel ] && { echo; echo "cPanel/WHM detectado:"; cat /usr/local/cpanel/version 2>/dev/null; } || echo "cPanel/WHM: não detectado"
run getenforce

section "Recursos"
run nproc
run free -h
run df -hT -x tmpfs -x devtmpfs
run lsblk -o NAME,SIZE,TYPE,MOUNTPOINT,FSTYPE

section "Node.js e gerenciadores de processo"
run node -v
run npm -v
run npx --version
[ -d "$HOME/.nvm" ] && echo "nvm instalado em $HOME/.nvm" || echo "nvm: não encontrado no HOME"
run pm2 -v
run systemctl --version
run systemctl is-system-running

section "PostgreSQL"
run psql --version
run pg_lsclusters
run systemctl is-active postgresql
printf '\n$ systemctl list-units --type=service | grep -i postgres\n'; systemctl list-units --type=service --no-pager 2>/dev/null | grep -i postgres || echo "(nenhum serviço postgres listado)"
run pg_dump --version
run pg_restore --version

section "Servidor web, HTTPS e portas"
run nginx -v
run apachectl -v
run httpd -v
run certbot --version
run openssl version
printf '\n$ ss -tln (portas TCP em escuta)\n'; ss -tln 2>/dev/null || netstat -tln 2>/dev/null || echo "(ss/netstat indisponível)"

section "Firewall"
as_root ufw status verbose
as_root firewall-cmd --state
as_root firewall-cmd --list-all
run csf -v
as_root iptables -S
as_root nft list ruleset

section "Rede e DNS"
run ip -brief address
run ip route
[ -r /etc/resolv.conf ] && { printf '\n$ grep nameserver /etc/resolv.conf\n'; grep nameserver /etc/resolv.conf; }
printf '\n$ curl -sS -o /dev/null -w "%%{http_code}" https://registry.npmjs.org/\n'; timeout 15 curl -sS -o /dev/null -w "%{http_code}\n" https://registry.npmjs.org/ 2>&1 || echo "(sem acesso HTTPS de saída ou curl ausente)"

section "ICMP (monitoramento por ping)"
run which ping
printf '\n$ getcap $(command -v ping)\n'; command -v getcap >/dev/null && getcap "$(command -v ping)" 2>&1 || echo "(getcap indisponível)"
printf '\n$ ls -l $(command -v ping)\n'; ls -l "$(command -v ping)" 2>&1
run sysctl net.ipv4.ping_group_range
run ping -c 2 -W 2 "$PING_TARGET"
echo "(a API/worker rodará como usuário comum: o ping acima foi executado por $(id -un))"

section "Diretórios candidatos para storage e backups"
for dir in /srv /var/lib /opt /home "$HOME"; do
  [ -d "$dir" ] || continue
  printf '\n%s\n' "$dir"; ls -ld "$dir"; df -h "$dir" | tail -n 1
  [ -w "$dir" ] && echo "gravável por $(id -un): sim" || echo "gravável por $(id -un): não"
done

section "Agendamento (backups)"
run crontab -l
run systemctl list-timers --no-pager

section "Fim"
echo "Inspeção concluída sem alterações no servidor."
