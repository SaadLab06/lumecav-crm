import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Actions,
  Badge,
  Block,
  Btn,
  Empty,
  Hdr,
  Kanban,
  KanbanCard,
  KanbanCol,
  Pill,
  Row,
  Table,
  Tr,
  TitreEcran,
} from '@/components';
import type { ScreenProps } from '@/components';
import { STATUTS } from '@/domain/constants';
import { useAcces } from '@/lib/acces';
import { useCommandes, useFournisseurs, useLignesBlocages, aujourdhui } from '@/hooks/commandes';
import type { Commande } from '@/hooks/commandes';
import { enRetard, estArchivee, joursRetard } from './regles';

/**
 * A. Commandes. Port of `renderA`, mockup-v31-renders.js lines 16-44: the kanban over
 * `STATUTS`, the archived toggle, the "+ Nouvelle commande" button and the "Blocages" tab.
 *
 * The mockup gates the tabs on `S.role==='Lukasz'||S.role==='Karol'||S.role==='Admin'`.
 * Decision C2 forbids that: only people with `peutModifier('A')` ever reach this screen in
 * the first place (LUMECAV never sees Commandes, per the seeded matrix), so the tabs are
 * gated on the permission itself.
 */

function eur(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
}

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function Commandes({ embedded }: ScreenProps) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const commandes = useCommandes();
  const fournisseurs = useFournisseurs();
  const lignesBlocages = useLignesBlocages();

  const [archivees, setArchivees] = useState(false);
  const [onglet, setOnglet] = useState<'kanban' | 'blocages'>('kanban');

  const admin = peutModifier('A');
  const fournNom = useMemo(() => {
    const map = new Map((fournisseurs.data ?? []).map((f) => [f.id, f.nom]));
    return (c: Commande) => (c.fournisseur_id ? (map.get(c.fournisseur_id) ?? c.fournisseur_lu ?? '') : (c.fournisseur_lu ?? ''));
  }, [fournisseurs.data]);

  const blocageParCmd = useMemo(() => {
    const m = new Map<string, { litiges: number; problemesFournisseur: number }>();
    for (const l of lignesBlocages.data ?? []) {
      const entree = m.get(l.cmd_id) ?? { litiges: 0, problemesFournisseur: 0 };
      if (l.pret_a_produire === 'Litige' && !l.litige_tranche_le) entree.litiges += 1;
      if (l.pret_a_produire === 'Problème fournisseur') entree.problemesFournisseur += 1;
      m.set(l.cmd_id, entree);
    }
    return m;
  }, [lignesBlocages.data]);

  const toutes = commandes.data ?? [];

  if (archivees) {
    const arch = toutes
      .filter((c) => estArchivee(c.statut, c.date_cloture, aujourdhui))
      .sort((a, b) => (a.date_creation < b.date_creation ? 1 : -1));

    return (
      <>
        <Hdr>
          <TitreEcran lettre="A" nom="Commandes" embedded={embedded} />
          <Actions>
            <Btn kind="sec" qui={['Lukasz', 'Karol']} col={2} onClick={() => setArchivees(false)}>
              Retour au kanban
            </Btn>
          </Actions>
        </Hdr>
        <Block ro titre="Archivées">
          {arch.length === 0 ? (
            <Empty>Aucune commande archivée.</Empty>
          ) : (
            <Table>
              <Tr>
                <th>N&deg; commande</th>
                <th>Fournisseur</th>
                <th>Montant</th>
                <th>Statut commande</th>
                <th>Cr&eacute;&eacute;e le</th>
                <th>Annul&eacute;e / cl&ocirc;tur&eacute;e le</th>
              </Tr>
              {arch.map((c) => (
                <Tr key={c.id} onClick={() => navigate('/commandes/' + c.id)}>
                  <td>{c.id}</td>
                  <td>{fournNom(c)}</td>
                  <td>{eur(c.montant)}</td>
                  <td>{c.statut}</td>
                  <td>{fmtDate(c.date_creation)}</td>
                  <td>{fmtDate(c.annulee_le ?? c.date_cloture)}</td>
                </Tr>
              ))}
            </Table>
          )}
        </Block>
      </>
    );
  }

  const visibles = toutes.filter((c) => !estArchivee(c.statut, c.date_cloture, aujourdhui) && (STATUTS as readonly string[]).includes(c.statut));

  return (
    <>
      <Hdr>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <TitreEcran lettre="A" nom="Commandes" embedded={embedded} />
          <Btn kind="big" qui={['Lukasz']} col={2} onClick={() => navigate('/parcours/nouvelle')}>
            + Nouvelle commande
          </Btn>
        </div>
        <Actions>
          <Btn kind="sec" qui={['Lukasz', 'Karol']} col={2} onClick={() => setArchivees(true)}>
            Archiv&eacute;es
          </Btn>
        </Actions>
      </Hdr>

      {admin ? (
        <div className="tabs">
          <button className={onglet === 'kanban' ? 'cur' : undefined} onClick={() => setOnglet('kanban')}>
            Kanban
          </button>
          <button className={onglet === 'blocages' ? 'cur' : undefined} onClick={() => setOnglet('blocages')}>
            Blocages
          </button>
        </div>
      ) : null}

      {onglet === 'blocages' && admin ? (
        <Block titre="Blocages">
          {(() => {
            const bloquees = visibles.filter((c) => {
              const b = blocageParCmd.get(c.id);
              return (
                (c.probleme as { enCours?: boolean } | null)?.enCours ||
                enRetard(c.statut, c.livraison_attendue, aujourdhui) ||
                (b?.litiges ?? 0) > 0 ||
                (b?.problemesFournisseur ?? 0) > 0
              );
            });
            if (!bloquees.length) return <Empty>Aucun blocage.</Empty>;
            return bloquees.map((c) => {
              const b = blocageParCmd.get(c.id);
              return (
                <Row key={c.id} onClick={() => navigate('/commandes/' + c.id)}>
                  <div className="rid">{c.id}</div>
                  <div>{fournNom(c)}</div>
                  <div>
                    {(c.probleme as { enCours?: boolean } | null)?.enCours ? <Badge>Probl&egrave;me</Badge> : null}
                    {enRetard(c.statut, c.livraison_attendue, aujourdhui) ? (
                      <Badge>Retard {joursRetard(c.livraison_attendue!, aujourdhui)} j</Badge>
                    ) : null}
                    {(b?.litiges ?? 0) > 0 ? <Badge>Litige{(b?.litiges ?? 0) > 1 ? ' ×' + b?.litiges : ''}</Badge> : null}
                    {(b?.problemesFournisseur ?? 0) > 0 ? <Badge>Probl&egrave;me fournisseur</Badge> : null}
                  </div>
                </Row>
              );
            });
          })()}
        </Block>
      ) : (
        <Kanban>
          {STATUTS.map((st) => {
            const cartes = visibles
              .filter((c) => c.statut === st)
              .sort((a, b) => (a.date_creation < b.date_creation ? -1 : a.date_creation > b.date_creation ? 1 : a.id < b.id ? -1 : 1));
            return (
              <KanbanCol key={st} titre={st} compte={cartes.length}>
                {cartes.map((c) => {
                  const b = blocageParCmd.get(c.id);
                  const probleme = (c.probleme as { enCours?: boolean } | null)?.enCours;
                  const retard = enRetard(c.statut, c.livraison_attendue, aujourdhui);
                  const factureManquante = c.statut === 'Clôturée' && c.mode !== 'Facture' && !c.facture_fichier;
                  return (
                    <KanbanCard key={c.id} onClick={() => navigate('/commandes/' + c.id)}>
                      <div className="cid" style={{ fontSize: 14.5 }}>
                        {fournNom(c)}
                      </div>
                      <div>{c.id}</div>
                      <div>{c.montant === null ? <span className="ecart">Montant non lu</span> : eur(c.montant)}</div>
                      <div className="cd">cr&eacute;&eacute;e le {fmtDate(c.date_creation)}</div>
                      {factureManquante ? (
                        <div>
                          <Pill>facture manquante</Pill>
                        </div>
                      ) : null}
                      {(st === 'Payé' || st === 'Expédié') && c.livraison_attendue ? (
                        <div className={'cd' + (retard ? ' orange' : '')}>
                          Livraison attendue : {fmtDate(c.livraison_attendue)}
                          {retard ? ' (' + joursRetard(c.livraison_attendue, aujourdhui) + ' j de retard)' : ''}
                        </div>
                      ) : null}
                      {probleme || retard || (b?.litiges ?? 0) > 0 || (b?.problemesFournisseur ?? 0) > 0 ? (
                        <div style={{ marginTop: 4 }}>
                          {probleme ? <Badge>Probl&egrave;me</Badge> : null}
                          {retard ? <Badge>Retard {joursRetard(c.livraison_attendue!, aujourdhui)} j</Badge> : null}
                          {(b?.litiges ?? 0) > 0 ? (
                            <Badge>Litige{(b?.litiges ?? 0) > 1 ? ' ×' + b?.litiges : ''}</Badge>
                          ) : null}
                          {(b?.problemesFournisseur ?? 0) > 0 ? <Badge>Probl&egrave;me fournisseur</Badge> : null}
                        </div>
                      ) : null}
                    </KanbanCard>
                  );
                })}
              </KanbanCol>
            );
          })}
        </Kanban>
      )}
    </>
  );
}
