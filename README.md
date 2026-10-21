# LUMECAV CRM

Internal CRM for LUMECAV, a CBD/hemp wholesale operation. It follows each order from
the supplier quote to the shelf: quote, payment, parcel reception, quality control,
product naming, the WordPress product page, stock split between the local warehouse
and the storage box, sales and restock alerts.

Live at **https://lume33.cloud**.

## Stack

- React 18, TypeScript, Vite, Tailwind, TanStack Query
- Self-hosted Supabase (Postgres, auth, storage, edge functions): business rules live
  in SQL functions under `supabase/migrations/`
- n8n for Slack, document reading (OCR) and WooCommerce workflows
- One VPS, deployed with the scripts in `deploy/`

## Run it locally

Needs Node, Docker Desktop and Windows (the setup is tuned for it).

```bash
npm install
export DOCKER_API_VERSION=1.45   # Supabase CLI v1 cannot talk to newer Docker APIs
npm run db:start                 # local Supabase, applies every migration
npm run dev                      # http://localhost:5173
```

`npm run verify` runs typecheck, tests, lint and the build. Full setup from zero, with
the known workarounds: [docs/handover/setup.md](docs/handover/setup.md).

## Where to read next

| Document | For |
|---|---|
| [AGENTS.md](AGENTS.md) | Rules and commands, read this first |
| [docs/handover/](docs/handover/README.md) | Hand-over set: overview, architecture, codebase, deploy, operations, troubleshooting |
| [HANDOFF.md](HANDOFF.md) | Live status, wave by wave |
| [PLAN.md](PLAN.md) | The build contract |
| [CLAUDE.md](CLAUDE.md) | Project rules, roles, status flows |
| [SECURITY_AUDIT.md](SECURITY_AUDIT.md) | Security review and fixes |
| `docs/reference/sources/` | The owner's spec and mockups (French), the source of truth |
