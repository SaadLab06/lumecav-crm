# Deploying LUMECAV CRM to the VPS

Target: Hostinger KVM 4, Ubuntu 24.04. Everything runs in Docker: the self-hosted Supabase
stack (upstream compose, Envoy gateway, every port bound to 127.0.0.1) and Caddy on port 80, which serves the app and proxies the API
on the same origin.

## 0. Before anything: access and a clean box

The box previously ran OpenClaw, an agent with shell access, so treat it as untrusted.

**Recommended: reinstall the OS from hPanel** (VPS, OS and Panel, Change OS, plain
Ubuntu 24.04). It is the only way to be sure nothing is left behind (cron jobs, systemd
units, SSH keys, npm globals), it takes about five minutes, and the same screen lets you
set a new root password and paste an SSH public key.

Paste this key there. It is the laptop's dedicated deploy key (`~/.ssh/lumecav_vps`,
already wired for this IP in `~/.ssh/config`):

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHiTmoGnaFy48It7nJOsv+8tHishDjOwMPjmEG1mpbLi lumecav-deploy
```

Keeping the current install instead, add it with (asks the root password once):

```bash
ssh-copy-id -i ~/.ssh/lumecav_vps.pub root@72.62.233.218
```

Then list what is on the box, read it, and only then remove things:

```bash
ssh root@72.62.233.218 'bash -s' < deploy/inventory.sh
```

## 1. Deploy

From the repo root, in Git Bash:

```bash
bash deploy/deploy.sh root@72.62.233.218 http://72.62.233.218
```

It installs Docker, fetches the official Supabase compose files, generates every secret
on the VPS (`/opt/lumecav/supabase/.env`, root only), applies `supabase/migrations/*` in
order, loads the seed, then replaces the six demo passwords with random ones listed in
`/root/lumecav-comptes.txt`. Re-running it applies only new migrations and republishes the
app; the database and secrets are kept.

Get the accounts: `ssh root@72.62.233.218 cat /root/lumecav-comptes.txt`

## 2. Still to decide before real use

- **HTTPS.** Point a domain at the VPS, replace `:80` with the domain in
  `/opt/lumecav/Caddyfile`, `docker restart lumecav-caddy`, and re-run deploy.sh with the
  `https://` URL. Until then logins travel over plain HTTP.
- **Demo data and the demo clock.** The seed is the mockup's demo (orders CMD-2026-009 to
  013) and `app.horloge` is pinned to 2026-09-13 with the "jour suivant" simulation
  button, exactly like the mockup. Going live means emptying the demo rows and switching
  `app.aujourd_hui()` to the real date.
- **Adapters.** Slack logs to the console, WordPress is a no-op, AI uses fixtures, files
  stay in Supabase Storage (Drive is LU-20).
- **Backups off the box.** A nightly dump already runs at 03:30 into
  `/var/backups/lumecav` (14 days kept), on the same disk. Copy it elsewhere to survive
  losing the VPS.

## n8n

Installed next to the CRM by `deploy/n8n-install.sh` (compose file in `deploy/n8n/`), into
`/opt/lumecav/n8n`, pinned to n8n 2.40.5. Re-run the script to apply a change or a new
version (edit `VERSION` in it; the runners image must match the n8n version).

- **Not on the internet.** The editor listens on 127.0.0.1:5678; open it through the SSH
  tunnel in `deploy/ACCESS.md`. The first visitor creates the owner account, so do that
  right after installing, then turn on two-factor authentication in the n8n settings.
- **Code runs isolated** in `n8n-runners` (external mode, distroless image, read-only
  filesystem, no capabilities, unprivileged user, n8n network only: it cannot reach the
  database or the CRM API).
- **Hardened:** workflows cannot read environment variables or files outside
  `/opt/lumecav/n8n/files`; public API, telemetry and personalisation are off; 1 GB memory
  cap. n8n itself reaches the CRM API internally at `http://kong:8000`.
- **Secrets** in `/opt/lumecav/n8n/.env` (root only). `N8N_ENCRYPTION_KEY` encrypts every
  saved credential: losing it means re-entering them all. It is in the nightly backup.

**When the domain exists:** add to the Caddyfile a site `n8n.<domain> { reverse_proxy
127.0.0.1:5678 }` (or expose only `/webhook/*` and keep the editor on the tunnel), then in
`deploy/n8n/docker-compose.yml` set `N8N_HOST=n8n.<domain>`, `N8N_PROTOCOL=https`,
`N8N_SECURE_COOKIE=true`, `N8N_PROXY_HOPS=1`, `WEBHOOK_URL=https://n8n.<domain>/`, and
re-run the install script. WooCommerce and CRM SAV webhooks need that public HTTPS address.

