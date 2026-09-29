# Wave 14, docs pass

Applies the documentation snippets of the eight lane reports and of `integration.md`
("Doc snippets left for the docs pass"), then brings HANDOFF, gaps and CLAUDE.md to the
state after wave 14. Docs only: no code, SQL, test, deploy script, package file or
`src/lib/types.generated.ts` was touched, and no test, database command or install was run
(the full suite was running in the background). `docs/reference/sources/` was not touched.
Where a snippet's anchor had moved or its wording was stale, its intent was applied; each
such case is named below.

## Per file

**`HANDOFF.md`**
- Header: last updated 2026-09-29 after wave 14 (built, full gates pending, not yet deployed).
  The "Current state" heading says wave 14 is built and not deployed, wave 13 is live, and
  the test data was removed on 2026-09-28.
- Waves table: row 14, status `built 2026-09-29; full gates pending; **not yet deployed**`
  (for the orchestrator to flip).
- New section "Wave 14, 2026-09-29: the gap list", shaped like the wave 13 one: pointers to
  the reports; what each gap id now does (P0-1, P0-3 and P3-2 with impression's exact status
  line, P0-6 and P1-1, P1-2 and P0-7, P1-3, P1-4, P1-5, P1-6, P1-7, P1-8, P1-9, P1-10, P1-11,
  P1-12, P3-3, P3-4 with F8 and the dates, P3-5, P3-7, phone details, the 0743 Retour wording,
  the J0 tooling); a table of migrations 0730 to 0743 by lane; the new edge functions and
  workflows; the scheduled jobs (slack's `lumecav_purge_historique, Sunday 04:30 UTC (0731)`
  line lives there, since HANDOFF had no cron list); the owner defaults of every lane's
  "Defaults" section; the live facts (2026-09-28 cleanup with its backups and counter reset,
  no verified TOTP factor on the VPS that day); the deploy steps in order (including the
  `slack-install.sh` step with the pointer to slack.md, and comptes' "Admin enrols at once,
  Lukasz at next sign-in"); what is left and who it waits on, with L-4 listed as pending for
  the orchestrator.
- Wave 12 bullet on simulations: woo's LU-13 text replaces the stale `vente_webhook`
  "Known:" sentence. Intent applied rather than the whole bullet: the 0724 record of wave 12
  is kept, only the stale sentence goes.
- Wave 12 phone bullet, wave 10 "Known gap" and the wave 8 leftovers: one sentence each
  saying wave 14 closed them.
- Wave 13 J0 paragraph: the tool and runbook were rewritten in wave 14, to run after 0738
  and 0739 are deployed.
- Environment gotchas: item 7, comptes' local-dev 2FA note (`VITE_MFA_DEV_OFF=1`).
- "The plan: what is left, in order": new row 1 (finish wave 14: gates, L-4, types, deploy);
  the redeploy row also checks `lumecav_purge_historique`; the go-live row updated (test data
  removed, TOTP mandatory, laptop task to re-register, passphrase still open, the n8n non-200
  fix no longer open); new rows for switching on what wave 14 left off, and for J0; the wave
  8 leftovers row removed (closed by P3-3).
- Deferred blockers table: LU-06 (the plan prints a blank box slot column), LU-13 (CRM side
  and the n8n workflow done, at rest; what Lukasz still owes), LU-18 (CRM side done; the
  external SAV and its webhook, which would need a public address), LU-20 (files stay in
  Supabase Storage on the VPS unless Lukasz decides Drive).
- "Where everything lives": `docs/wave14/`, `docs/gaps.md`, the new deploy scripts, and
  migrations 0725 to 0743.

**`docs/gaps.md`**
- A dated note at the top ("Status after wave 14 (2026-09-29)"): statuses added, analysis
  unchanged, the REC-2026-001 and cleanup sections are history, the "simulated or fake"
  table is the state before wave 14.
- A bold status appended to the "What" cell of every P0, P1 and P3 row, plus P2-1, P2-2 and
  P2-5 (which wave 14 changed): slack's exact P0-1, P1-4, P3-5 texts; woo's P1-1, P0-6, P0-7,
  P1-2; impression's P0-3 and P3-2 plus the open sac entamé numbering item; scan's P1-12 and
  the open hardware; flow's P1-3, P1-10, P1-11, P3-3, P3-7 and F8 in P3-4; comptes' P1-5 and
  P1-6; ops' P1-7, P1-8, P1-9 with their open items; P0-2 done 2026-09-28; P0-4, P0-5 and
  P1-13 done in earlier waves; P3-1 and P3-6 still open with the reason; L-4 pending.

**`CLAUDE.md`**
- Deferred table, LU-13 row only (woo's snippet). Wording adjusted so it stays true: the CRM
  side dates from wave 13, `vente_export_lot` and the workflow from wave 14. Nothing else.

**`PLAN.md`**
- R9 replaced by slack's text (Realtime not used, tasks poll every 30 s and on focus).
- R7 (fixed carrier list): one added sentence for the wave 14 owner default (seven carriers,
  0732). Not asked by a lane; added because R7 now contradicted the code.

**`SECURITY_AUDIT.md`**
- Section 6: F8 row now fixed, pointing at section 7.
- Section 7: heading dated 2026-09-29 with the list of source reports. Dates row closed end to
  end (the Parcours payload fix and the avoir `id` tie-break landed in the integration pass);
  Parcours payload row fixed; W12-tel row fixed (TopBar landed, `telephone.test.ts` 24 of
  24); new rows for F8 (flow), the role `lumecav_notif` with its revoke line (slack), the role
  `webhook_ventes`, the two edge functions, the rotation floor `iat_min`, secrets never on a
  command line and the browser-supplied `p_id_verifie` (woo); L-4 stays open, run by the
  orchestrator after this pass.
- Two rows no lane asked for, added because they change the security posture: the M-4
  follow-up (mandatory TOTP, the `comptes` function's service-key path, the 2026-09-28 fact
  that no factor was enrolled) and the watchdog band (`veille_alertes()` at S and aal2,
  secrets never in argv).

**`deploy/README.md`**
- Section 1: every edge function folder is installed (was "the two edge functions"), and the
  deploy ends with a verbose watchdog run. Intent of ops' generic install loop.
- Section 3 (MFA): enrolment mandatory at sign-in since 0740, the password rule, "Mot de
  passe" and the Comptes block. Intent of comptes' snippets; the old "first sensitive action"
  text was stale.
- Section 4: ops' three paragraphs (mirror and manifest, drill and watchdog, laptop pull). The
  watchdog's list of checks also names the laptop pull, the Slack drain and the sales export,
  which the integration pass added after ops wrote its snippet.
- Section 5, Adapters: slack's clause for Slack, woo's wording for WordPress and the page
  checks.
- n8n section: slack's gateway sentence (`supabase-envoy`, not `kong`); ops' importer text and
  Mistral outage sentence (plus the seven carriers of the label schema); slack's "Envoi Slack"
  paragraph and woo's three-workflow paragraph after "Wired to the CRM", with the woo-install.sh
  gateway detection and `--renouveler-jeton` that integration.md lists; the domain paragraph no
  longer says WooCommerce needs a public webhook (sales are pulled).
- Runbook: step 3 wording (every function, the three scripts and their crons), step 3b
  replaced by comptes' text (the curl check under it kept), steps 5 and 6 expected output
  from ops.

**`deploy/ACCESS.md`**
- Comptes' "Two-factor" paragraph; ops' three "Technical logs" rows and the `--verbeux` line.
- Not asked: the `supabase-edge-functions` row names the three new functions, and one sentence
  in "Backups" points at the mirror, the drill and the watchdog.

**`docs/integrations.md`**
- Section 3.3: slack's four bullets replace the first three. The "Side effect on Retour"
  bullet gains the 0743 wording (integration's option A).
- Section 2.1: woo's row 100 (pull at the export, cancellations are Jay's SAV only).
- Section 2.2: a dated wave 14 update above the 2026-09-26 bullets: woo's step 84 text, plus
  steps 85, 92 and 100 (same report), the old bullets kept for the record.
- A dated note under "The short answer" (Slack and WooCommerce built and off, Drive
  unchanged).

**`docs/wave12/telephone.md`**
- Second known limit flipped to "Fixed in wave 14" for the top bar too (secu's follow-up,
  same state as the SECURITY_AUDIT.md flip).

**`docs/test-e2e/parts/02-steps-71-116.md`, `GUIDE.md`, `guide.html`**
- Impression's 11-replacement script (S- bag IDs), run as written after a dry run on a copy:
  11 replacements, no `QR-N+1` or `N+1-<k>` bag ID left, the special-bag lines kept. Then
  `python docs/test-e2e/build.py`: "wrote GUIDE.md and guide.html, 3 sections, 125
  checkboxes, 3 diagrams" (also picks up woo's earlier edit of part 2).

## Not applied, and why

- `docs/reference/sources/README.md` (scan): only at J0 time, with the returned workbook and
  its checksum; that folder is off limits for this pass.
- `docs/changelog.md`: no lane asked for a change.
- Code, SQL, deploy and n8n snippets: the integration pass owns them (all applied there).
- The e2e guide's step 96 still expects 20 `entrée box` ledger rows at printing, which v10
  (0726) no longer writes, and its steps 100 and 103 still walk through the v58 simulation
  buttons (both flagged by the lanes, neither a snippet). They need a walk-through rewrite
  against stock v10, not a docs-pass edit.
- The OCR outage wording: `lire-document` does not echo n8n's `detail`, so the CRM shows
  "Service de lecture indisponible (service de lecture HTTP 502)", not the Mistral status
  (integration.md, "Observation"). The docs say "(...)" and do not promise the Mistral code.

## Checks

- No em dash (U+2014) in any file touched by this pass (scanned: HANDOFF.md, PLAN.md,
  CLAUDE.md, SECURITY_AUDIT.md, deploy/README.md, deploy/ACCESS.md, docs/gaps.md,
  docs/integrations.md, docs/wave12/telephone.md, the three e2e guide files, this file).
- Every markdown table in HANDOFF.md, SECURITY_AUDIT.md, docs/gaps.md, deploy/ACCESS.md,
  docs/integrations.md and CLAUDE.md keeps one cell count per table (scripted check).
