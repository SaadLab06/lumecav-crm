-- 0007_transverse.sql
-- Cross-cutting: audit trail, task inbox, notification outbox, undo log.

create table public.journal (
  id           bigserial primary key,
  qui          public.acteur,
  quand        date,
  heure        time,
  objet        text,
  quoi         text,
  ancienne     text,
  nouvelle     text,
  col          text,
  cmd_id       text,
  reception_id text,
  ligne_id     uuid,
  created_at   timestamptz not null default now()
);

comment on table public.journal is
  'Append-only audit trail. No update policy and no delete policy, ever (migration 0009). Visible to Lukasz and Admin only.';
comment on column public.journal.qui is
  'The actor. Can be Automatique or Simulation, which is why this column is acteur and not role_app.';
comment on column public.journal.col is
  'Spec step number. This is how a row in the database traces back to a numbered step of phase-a-crm-horizontal-v2-58-2.html.';

create table public.tache (
  id           uuid primary key default gen_random_uuid(),
  pour         public.role_app not null,
  titre        text not null,
  type         text not null,
  cmd_id       text,
  ligne_id     uuid,
  reception_id text,
  ref          text,
  lien         jsonb,
  date         date,
  heure        time,
  ouverte      boolean not null default true,
  retiree_le   date,
  raison       text,
  created_at   timestamptz not null default now()
);

comment on table public.tache is
  'Mon poste inbox. A task exists only when the person must click in the CRM or decide: an informational notification carries no `pour` and therefore produces no task.';
comment on column public.tache.lien is
  'Where clicking the card lands: {screen, arg} in the mockup, {route, params, etape} here.';
comment on column public.tache.ouverte is
  'Tasks are never deleted. Closing sets ouverte=false with retiree_le and raison, and journals the closure as Automatique.';

create table public.notification (
  id           uuid primary key default gen_random_uuid(),
  col          text,
  canal        text,
  mention      text[],
  titre        text,
  lignes       text[],
  cmd_id       text,
  ligne_id     uuid,
  reception_id text,
  pour         public.role_app,
  pour2        public.role_app,
  tache_titre  text,
  tache_type   text,
  driver       text not null default 'log',
  sent_at      timestamptz,
  erreur       text,
  created_at   timestamptz not null default now()
);

comment on table public.notification is
  'Outbox. The mockup S.slack array becomes real rows: the insert happens inside the business transaction, delivery is separate, so a Slack outage can never roll back a business write.';
comment on column public.notification.pour is
  'Null for an informational message. Null here is exactly what makes "an informational Slack creates no task" structural rather than a flag somebody can forget.';

create table public.action_log (
  id            bigserial primary key,
  acteur        uuid references public.profil (id),
  acteur_role   public.role_app,
  action        text,
  scope_type    text,
  scope_id      text,
  scope_version integer,
  inverse       jsonb,
  externe       text,
  annule_le     timestamptz,
  annule_par    uuid references public.profil (id),
  created_at    timestamptz not null default now()
);

comment on table public.action_log is
  'Durable undo stack for the "Retour" button. One narrow inverse patch per mutating click, keyed on auth.uid() and surviving a reload.';
comment on column public.action_log.externe is
  'Set, in the same transaction, by anything that leaves the building (a notification queued, labels printed). Non-null makes the action irreversible by construction.';
comment on column public.action_log.scope_version is
  'Value of the aggregate version before the action. Retour refuses when the row has moved on since.';
