# LUMECAV CRM handover documentation

Written 2026-10-16 for the hand-over of this repository from Saad (the developer who built
it, leaving the company) to whoever takes it over. It describes the repository as copied into
the GitHub organisation `france-cbdoo` (`france-cbdoo/lumecav-crm`, branch `main`) and the
external systems it depends on. Every fact cites the file it comes from; "unverified" marks
what the sources could not confirm.

If you only read one thing, read [../../AGENTS.md](../../AGENTS.md) (rules and commands),
then the section for your role below.

## The documents

| File | What it answers |
|---|---|
| [overview.md](overview.md) | What the CRM is for, who uses it, what is live today, the history, what is in and out of scope |
| [architecture.md](architecture.md) | Components, server topology, data flows (diagrams), external services, data model, security model |
| [codebase.md](codebase.md) | Folder by folder and module by module, conventions, recipes for common changes, tests |
| [setup.md](setup.md) | A working local environment on Windows from zero |
| [configuration.md](configuration.md) | Every config file, env var, secret location and external account |
| [deploy.md](deploy.md) | How a change reaches production, checks, rollback, rebuilding the VPS |
| [operations.md](operations.md) | Numbered day-to-day procedures: accounts and passwords, backups, J0, switch-ons, printing |
| [troubleshooting.md](troubleshooting.md) | Symptom, likely cause, how to confirm, how to fix |
| [decisions.md](decisions.md) | Design decisions and why, known limitations, open work |

The pre-existing documents in the repo stay the detailed reference and are linked from these
pages: [../../HANDOVER.md](../../HANDOVER.md) (accounts and credentials by name, open
questions; its status lines say "last commit `1ff8e61`", "59 commits" and "J0 not done", the
state of 2026-09-29, and are superseded by this page),
[../../HANDOFF.md](../../HANDOFF.md) (live status by wave), [../../PLAN.md](../../PLAN.md)
(build contract), [../../CLAUDE.md](../../CLAUDE.md) (project rules),
[../../SECURITY_AUDIT.md](../../SECURITY_AUDIT.md), and the runbooks in `deploy/`.

## Reading order by role

### Manager (whoever owns the CBDOO side after Saad)

1. [overview.md](overview.md): what it is, what is live, what still waits on Lukasz.
2. [operations.md](operations.md), sections 1 to 3: giving a person access back (password
   reset, lost phone), the watchdog band, backups.
3. [configuration.md](configuration.md), section 10 "External accounts": which accounts the
   company must own (Hostinger, the VPS SSH key, the backup GPG key, n8n, Mistral, GitHub).
4. [../../HANDOVER.md](../../HANDOVER.md) section 13: the open questions for Saad.
5. Two things to tell the warehouse now (details in [operations.md](operations.md), sections
   6.4 and 6.5): the 47 bags at the local have labels S-1401 to S-1447 prepared for them, but they are
   not in the CRM yet; and until the server holder has run the file that adds them, nobody
   should print new bag labels from the CRM (**Imprimer les étiquettes**), because the CRM
   would hand out those same numbers again.

#### The two questions asked at hand-over time (tablet, Catherine's access)

The questions were "how do I plug the tablet to the computer?" and "how do I restart
Catherine's access?". **Neither is in this repository.** Both belong to the expedition bench
software ("Poste d'expédition") that runs the packing bench at the LUMECAV warehouse, a
separate program from this CRM:

- The **tablet** shows the bench page `/poste`, served on port 8000 by the bench laptop on the
  warehouse network (Fully Kiosk Browser start URL); Catherine, the remote parcel-photo
  checker, opens the `/controle` page through her own key-protected internet link (Tailscale
  Funnel, port 8001). Her key is rotated on the bench laptop.
- That software lives in the org repositories **`france-cbdoo/cbdoo-station`** (the published
  copy of the bench software) and **`france-cbdoo/cbdoo-pipeline`** (where it is developed).
  Read the docs of those repositories, starting with their `HANDOVER.md`: in
  `cbdoo-station`, section 3 "Where it lives" (tablet address, internet links) and section 7
  "Deploy" (how a key is rotated); in `cbdoo-pipeline`, sections 3 and 7.
- Source of the above: `_HANDOVER/_docs/cbdoo-station/HANDOVER.md` sections 1, 3 and 7, and
  `_HANDOVER/_docs/cbdoo-pipeline/HANDOVER.md` sections 1, 3 and 7 (the offline handover
  copies of those two `HANDOVER.md` files). Exact steps are not repeated here: follow those
  repositories' own docs.

What this CRM has instead: it is a website (`https://lume33.cloud`) opened in Chrome on a PC
or a phone, with no device pairing; the only hardware it documents is the Zebra label printer
and the QR scanner ([operations.md](operations.md), section 5). Giving a CRM user their
access back is [operations.md](operations.md), sections 1.3 (forgotten password) and 1.4
(lost phone). The CRM has exactly six accounts, one per role (Lukasz, Karol, LUMECAV,
Gauthier, Jay, Admin; `supabase/seed.sql`, `0002_identity.sql`).

### Operator (Lukasz, Karol, LUMECAV, Gauthier, Jay, Admin)

1. [operations.md](operations.md): numbered procedures with the exact French button labels.
2. The illustrated team guide `docs/guides/premiere-reception/Guide-premiere-reception.docx`
   (English text, French button names, 16 steps from order to stock, with screenshots). The
   other file in that folder, `First reception guide.docx`, is an older edition that still
   points at the retired `sslip.io` address: use `Guide-premiere-reception.docx`.
3. [troubleshooting.md](troubleshooting.md), section "For users".

### Developer taking over

0. Check whether this repo already holds the seven upstream commits of 2026-10-16 (section
   "Repo state at the time of writing" below). Quick test: `supabase/migrations/0745_retours_box.sql`
   and `docs/wave15/lukasz-retours.md` exist (a rebase would change the commit hashes, so do
   not rely on them alone). If not, get the commits merged first; then check what the VPS
   runs before any deploy.
1. [../../AGENTS.md](../../AGENTS.md), then [overview.md](overview.md) and
   [architecture.md](architecture.md).
2. [setup.md](setup.md) to get the local stack running, then [codebase.md](codebase.md).
3. [deploy.md](deploy.md) and [configuration.md](configuration.md) before the first deploy.
4. [decisions.md](decisions.md) before changing anything that looks strange.
5. Deeper: [../../HANDOFF.md](../../HANDOFF.md), [../../PLAN.md](../../PLAN.md), the per-wave
   reports in `docs/wave10/` to `docs/wave14/`, and `docs/gaps.md`.

### AI coding agent

Read, in this order: `AGENTS.md`, `docs/handover/architecture.md`,
`docs/handover/codebase.md`, `docs/handover/configuration.md`, then the file you are asked
to change and the wave report that introduced it (its header comment names it). Respect the
invariants in `AGENTS.md`, "Rules and gotchas". Never run anything against the VPS
(`ssh root@72.62.233.218 ...`) unless the human explicitly asks in this session.

## Repo state at the time of writing (important)

Snapshot of 2026-10-16 around 20:15 (UTC+1). Saad was still committing that evening, so
before relying on the lists below, compare with his personal repository: in a clone of
`SaadLab06/lumecav-crm`, `git log --oneline 5fe56d3..origin/main` lists everything this copy
lacks.

### Which branch is live

- **`main` is the live branch** of `france-cbdoo/lumecav-crm` and its default branch. It is at
  commit `4e7c608` ("Add HANDOVER.md for the 2026-10-16 handover"), one commit on top of
  `5fe56d3` (2026-10-14, label sizes). 62 commits, 2026-09-22 to 2026-10-16 (`git log`).
- Production is **not** deployed from git: `deploy/deploy.sh` packs the files on disk of
  whoever runs it ([deploy.md](deploy.md)). The code running on the VPS was built on
  2026-10-14 from `5fe56d3` (Saad's session transcript of 2026-10-14 shows "App answers HTTP
  200"; `dist/` on Saad's laptop is dated 2026-10-14 17:11 local time). The application
  files on `main` are that code. No later deploy is recorded in the sources.
- How to check what the VPS runs (read only, needs root SSH): the newest migration it applied.

  ```bash
  ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc 'select nom from lumecav_deploy.migrations order by nom desc limit 1'"
  ```

  `0744_2fa_facultative.sql` means the server matches this copy's application code;
  `0745_retours_box.sql` means wave 15 (below) has been deployed since.
- Branch `handover/uncommitted-2026-10-16` (commit `2296487`) holds two generated Zebra label
  PDFs that were untracked on Saad's machine (`docs/etiquettes/etiquettes-zebra-s-0001-a-s-0100.pdf`
  and `...-s-0101-a-s-0889.pdf`). It does not contain `HANDOVER.md`. It is not deployed.
- Saad worked on a local branch `master` tracking `main` of his personal repository
  `SaadLab06/lumecav-crm` (`git branch -vv` and `git remote -v` in `E:\Saad\Lumecav`,
  2026-10-16).

### Seven later commits are not in this repo copy

On 2026-10-16 between 15:22 and 20:14 (UTC+1), after this copy was made, Saad committed seven
commits to his local `master` and pushed them to `SaadLab06/lumecav-crm` `main`
(`git log 5fe56d3..master` and `git branch -vv` in `E:\Saad\Lumecav`: `master` level with
`origin/main` at `2cdf9ac`):

| Commit | Time (UTC+1) | What |
|---|---|---|
| `a092fed` | 15:22 | `deploy/stock-j0.py` reads Lukasz's label list v3 (`B2-stock-etiquettes-v3.xlsx`); runbook, changelog, `HANDOFF.md`, `docs/etiquettes/README.md` |
| `e3aa40f` | 15:52 | Records a VPS rehearsal of J0 (rolled back) |
| `3f2c18b` | 15:58 | Saad's seven J0 decisions, new `--sans PRODUIT` option, final file; `.gitignore` gains `deploy/stock-j0-*.out` |
| `cd93db3` | 16:28 | **"J0 done 2026-10-16"**: records the import on the VPS (885 bags, 46 references, COMMIT) in `HANDOFF.md`, `deploy/stock-j0.md`, `docs/changelog.md` |
| `d372291` | 19:45 | The 47 bags "Ramenés au local, hors liste" as **S-1401 to S-1447**: `stock-j0.py --ramenes-local` writes `deploy/stock-j0-local.sql`, `generer.py --ramenes` builds their 47 Zebra labels; `.gitignore` gains `deploy/stock-j0-*.sql`. File and labels ready; **not run on the VPS** when recorded (`HANDOFF.md` plan item 5 of that commit) |
| `355d542` | 20:08 | **Wave 15**, Lukasz's three requests of 2026-10-16: migration `0745_retours_box.sql`, Stock tab "Retours du box", Scan block "Derniers retours", **Annuler** behind a code, and the "à ramener du box" badge removed from the Stock table's Alertes column. Report `docs/wave15/lukasz-retours.md`; live dry run `deploy/rehearsal-0745.sql`. **Not deployed** when recorded (the report ends with "Rehearse on the VPS, then deploy" as the next step, and no rehearsal output exists on the laptop) |
| `2cdf9ac` | 20:14 | Wave 15 follow-up: the variety page (Stock, click a Réf. CBDOO) drops the "à ramener du box" badge too; the "À ramener" lists (Stock block, Scan, Plan du box) keep it. `Stock.tsx` and `tests/retours-box.test.ts` only. **Not deployed** when recorded |

The first five touch only the J0 tools and their records (`HANDOFF.md`, `deploy/stock-j0.py`,
`deploy/stock-j0.md`, `docs/changelog.md`, `docs/etiquettes/README.md`,
`docs/etiquettes/generer.py`, `.gitignore`). `355d542` is the first to change the application:
one migration, `src/domain/retoursBox.ts`, `src/hooks/stock.ts`, `src/lib/types.generated.ts`,
the new screen module `src/screens/stock/RetoursBox.tsx`, `Stock.tsx`, `Scan.tsx`, pgTAP
`supabase/tests/16_retours_box_test.sql` and Vitest `tests/retours-box.test.ts`.
`2cdf9ac` then changes `Stock.tsx` and `tests/retours-box.test.ts` again (`git show --stat`).

What this means for whoever works from this copy:

- In this copy `deploy/stock-j0.py` still reads the older v2-3 workbook layout, and
  `HANDOFF.md` / `docs/changelog.md` still say J0 is not done.
- **The next migration number is `0746`, not `0745`**, and the next pgTAP file is `17_`:
  `0745_retours_box.sql` and `16_retours_box_test.sql` already exist upstream. A different
  `0745_*.sql` written here would collide with wave 15 on merge.
- **Ask for the seven commits to be pushed to `france-cbdoo/lumecav-crm` `main`.** They do not
  fast-forward onto this `main`: both histories start from `5fe56d3`, this copy adds
  `4e7c608` (only `HANDOVER.md`, which none of the seven touches) and Saad's adds the seven, so one
  side needs a merge or a rebase (no conflict expected; unverified until done).

Still **uncommitted** on Saad's laptop at 20:15 (`git status` in `E:\Saad\Lumecav`): only the
untracked `.claude/` folder and three label PDFs in `docs/etiquettes/`:
`etiquettes-zebra-s-0001-a-s-0100.pdf` and `etiquettes-zebra-s-0101-a-s-0889.pdf` (already on
branch `handover/uncommitted-2026-10-16`) and `etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf`
(the 47 local labels, in no git branch; `python docs/etiquettes/generer.py --ramenes` from
`d372291` rebuilds it). The edit to `deploy/stock-j0.py` seen earlier that evening
(`DEFAULT_SQL_LOCAL`, the "Grammage (g)" column of "Par produit") is now part of `d372291`.
Gitignored files that exist only on that laptop: `deploy/stock-j0.sql`, the three
`deploy/stock-j0-*.out` and `deploy/stock-j0-local.sql`.

### The opening stock (J0) was imported on 2026-10-16

Per `cd93db3` (`deploy/stock-j0.md`, "Rehearsals and runs on record", newer copy): the
backup, the final rehearsal and the import ran on the VPS around 16:25 (UTC+1) on 2026-10-16,
no error: 885 bags and 46 references, Box 1 362 bags / 104,500 g, Box 2 523 bags /
160,500 g, `lignes_j0` = 46, COMMIT. The run output on Saad's laptop
(`deploy/stock-j0-import.out`, gitignored) ends with `lignes_j0` 46, `COMMIT` and "J0
imported and committed" (checked for this handover). J0 cannot run a second time. Open
follow-ups and a read-only check are in [operations.md](operations.md), section 6.

The 47 bags already at the local ("Ramenés au local, hors liste", 18 products, 16,250 g) were
left out of J0. Per `d372291` they go in as full bags S-1401 to S-1447 through a separate file,
`deploy/stock-j0-local.sql` (gitignored, on Saad's laptop); their 47 labels are generated
(whether they are already printed and stuck is unverified: `HANDOFF.md` plan item 5 of
`d372291` lists "labels printed and stuck" as part of that step).
It had **not been run** when recorded. Until it runs, almost every variety shows "à ramener"
(`docs/wave15/lukasz-retours.md` section 3), and the CRM's own label numbering must not move:
the file refuses unless the bag counter is still exactly 1400 ([operations.md](operations.md),
section 6.5).

### What the offline `_HANDOVER` package holds for this project

- `_HANDOVER/CBDOO-LUMECAV/Lumecav.zip` and `Lumecav-HANDOVER.md` were built on 2026-10-13
  10:59 (file dates). They are **older than this repo**: no label list v3 commits of
  2026-10-14, no J0 work. Prefer this GitHub copy for code.
- `_HANDOVER/_SECRETS/CBDOO-LUMECAV-SECRETS.zip` holds, for this project, only
  `Lumecav/.env.local` (local demo values). No production secret is in either zip
  (`HANDOVER.md` section 8).
- The generated J0 file `deploy/stock-j0.sql` and the run outputs `deploy/stock-j0-*.out`
  (gitignored) are in neither zip (zip listings checked 2026-10-16). They exist only on
  Saad's laptop under `E:\Saad\Lumecav\deploy\`. The same holds for the later
  `deploy/stock-j0-local.sql` (47 local bags, generated 19:38) and the untracked label PDF
  `docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf`, both made after the zips
  were built.

## Merged files

None: every file of the requested set exists. `operations.md` is long because the system is
live and has several operator procedures; `decisions.md` also carries known limitations and
open work.
