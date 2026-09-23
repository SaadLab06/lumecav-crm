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
