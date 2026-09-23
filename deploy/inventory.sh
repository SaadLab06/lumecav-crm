#!/usr/bin/env bash
# Read only. Lists what is on the VPS before anything is removed.
#   ssh root@HOST 'bash -s' < deploy/inventory.sh
echo "== OS";            cat /etc/os-release | head -2; uptime
echo "== Disk";          df -h / | tail -1
echo "== Listening";     ss -tlnp 2>/dev/null
echo "== Docker";        docker ps -a --format '{{.Names}}\t{{.Image}}\t{{.Status}}' 2>/dev/null; docker volume ls -q 2>/dev/null
echo "== Services";      systemctl list-units --type=service --state=running --no-pager --plain | awk '{print $1}'
echo "== Enabled units"; systemctl list-unit-files --state=enabled --no-pager --plain | awk '{print $1}'
echo "== Claw anything"; find / -xdev -iname '*claw*' -maxdepth 4 2>/dev/null | head -50
echo "== Node/PM2";      command -v node pm2 2>/dev/null; pm2 ls 2>/dev/null; npm ls -g --depth=0 2>/dev/null
echo "== Cron";          crontab -l 2>/dev/null; ls /etc/cron.d
echo "== Homes";         ls -la /root /home /opt /srv 2>/dev/null
echo "== SSH keys";      cat /root/.ssh/authorized_keys 2>/dev/null | awk '{print $1, $3}'
