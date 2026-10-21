import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Hdr, Table, Tr, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useLigneControle, useNomsProposes, useOAjouterNom, useOChoisir, useOProposer, useORetirerNom } from '@/hooks/reception';

/**
 * O. Noms proposés. Port of `renderO`, mockup-v31-renders.js lines 528 to 543.
 *
 * `?ligne=<id>` is the mockup's `S.ui.oPour`: H's "Choisir le nom" button (step 61) links
 * here with it, and this screen shows the reduced, per-line view instead of the full
 * registry, matching the visibility rule that LUMECAV only sees a restricted view of
 * others' steps.
 *
 * Decision C1 (PLAN.md section 9): "Choisir ce nom" and "Proposer ce nom" stay LUMECAV
 * only, even though Gauthier and Lukasz also see and maintain this screen. The `o_choisir`
 * and `o_proposer` RPCs assert that server side; `Btn`'s `qui` here is the client mirror,
 * not the enforcement.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function NomsProposes({ embedded }: ScreenProps) {
  const navigate = useNavigate();
  const { peutVoir } = useAcces();
  const [params, setParams] = useSearchParams();
  const ligneId = params.get('ligne');
  const { data: noms } = useNomsProposes();
  const { data: ligneData } = useLigneControle(ligneId ?? undefined);
  const ajouterNom = useOAjouterNom();
  const retirerNom = useORetirerNom();
  const choisir = useOChoisir();
  const proposer = useOProposer();

  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  const [nomInput, setNomInput] = useState('');
  const [origineInput, setOrigineInput] = useState('nouveau nom');
  const [autreInput, setAutreInput] = useState('');

  if (!peutVoir('O')) {
    return (
      <>
        <EcranNonVisible nom="Noms proposés" />
      </>
    );
  }

  const l = ligneData?.ligne ?? null;

  async function ajouter() {
    if (!nomInput.trim()) {
      toast('Nom obligatoire');
      return;
    }
    try {
      await ajouterNom.mutateAsync({ nom: nomInput, origine: origineInput });
      setNomInput('');
      setAjoutOuvert(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ajout impossible');
    }
  }

  async function choisirCeNom(nomId: string) {
    if (!l) return;
    try {
      await choisir.mutateAsync({ ligneId: l.id, nomId });
      // Lukasz, 2026-10-21: inside the Parcours the control continues on the same page.
      if (!embedded) navigate(`/controle/${l.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Choix impossible');
    }
  }

  async function proposerCeNom() {
    if (!l || !autreInput.trim()) {
      toast('Nom obligatoire');
      return;
    }
    try {
      await proposer.mutateAsync({ ligneId: l.id, nom: autreInput });
      if (!embedded) navigate(`/controle/${l.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Proposition impossible');
    }
  }

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">O &middot; </span>Noms proposés
              {l ? (
                <span className="muted small">
                  {' '}
                  pour {l.ref_fournisseur} &middot; Batch {l.batch ?? ''}
                </span>
              ) : null}
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            {l ? (
              <Btn kind="sec" onClick={() => setParams({}, { replace: true })}>
                Retour au contrôle
              </Btn>
            ) : (
              <Btn col={60} qui={['Gauthier', 'Lukasz']} onClick={() => setAjoutOuvert(true)}>
                Ajouter un nom
              </Btn>
            )}
          </div>
        </Hdr>
      ) : !l ? (
        <Actions>
          <Btn col={60} qui={['Gauthier', 'Lukasz']} onClick={() => setAjoutOuvert(true)}>
            Ajouter un nom
          </Btn>
        </Actions>
      ) : null}

      {ajoutOuvert && !l ? (
        <Block titre="Nouveau nom">
          <div className="form">
            <label htmlFor="oNom">Nom</label>
            <input id="oNom" type="text" value={nomInput} onChange={(e) => setNomInput(e.target.value)} />
            <label htmlFor="oOrigine">Origine</label>
            <select id="oOrigine" value={origineInput} onChange={(e) => setOrigineInput(e.target.value)}>
              <option>nouveau nom</option>
              <option>nom recyclé d&apos;un produit en rupture</option>
            </select>
          </div>
          <Actions>
            <Btn col={60} qui={['Gauthier', 'Lukasz']} onClick={() => void ajouter()}>
              Ajouter
            </Btn>
            <Btn kind="sec" onClick={() => setAjoutOuvert(false)}>
              Annuler
            </Btn>
          </Actions>
        </Block>
      ) : null}

      <Block>
        <Table>
          <Tr>
            <th>Nom</th>
            {l ? null : (
              <>
                <th>Origine</th>
                <th>Ajouté par</th>
                <th>Date</th>
              </>
            )}
            <th />
          </Tr>
          {(noms ?? []).map((n) => {
            const pris = !!n.batch;
            return (
              <Tr key={n.id} etat={pris ? undefined : undefined}>
                <td style={pris ? { color: '#9aa295' } : undefined}>
                  <b>{n.nom}</b>
                  {pris ? <span className="small"> choisi &middot; Batch {n.batch}</span> : null}
                </td>
                {l ? null : (
                  <>
                    <td>{n.origine}</td>
                    <td>{n.ajoute_par}</td>
                    <td>{fmtDate(n.date)}</td>
                  </>
                )}
                <td>
                  {l
                    ? !pris
                      ? (
                          <Btn col={61} qui={['LUMECAV']} onClick={() => void choisirCeNom(n.id)}>
                            Choisir ce nom
                          </Btn>
                        )
                      : null
                    : !pris
                      ? (
                          <Btn
                            kind="sec"
                            col={60}
                            qui={['Gauthier', 'Lukasz']}
                            onClick={() =>
                              void retirerNom
                                .mutateAsync({ nomId: n.id })
                                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                            }
                          >
                            Retirer
                          </Btn>
                        )
                      : null}
                </td>
              </Tr>
            );
          })}
        </Table>
      </Block>

      {l ? (
        <Block titre="Autre nom">
          <div className="form">
            <label htmlFor="oAutre">Nom</label>
            <input id="oAutre" type="text" value={autreInput} onChange={(e) => setAutreInput(e.target.value)} />
          </div>
          <Actions>
            <Btn col={61} qui={['LUMECAV']} onClick={() => void proposerCeNom()}>
              Proposer ce nom
            </Btn>
          </Actions>
        </Block>
      ) : null}
    </>
  );
}
