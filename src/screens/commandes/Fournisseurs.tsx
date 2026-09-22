import { useState } from 'react';
import {
  Actions,
  Block,
  Btn,
  Field,
  Form,
  Hdr,
  Kv,
  KvLigne,
  Texte,
  TitreEcran,
} from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import {
  useCreerFournisseur,
  useFournisseurs,
  useModifierFournisseur,
} from '@/hooks/commandes';
import type { Fournisseur } from '@/hooks/commandes';

/**
 * D. Fournisseurs. Port of `renderD`, mockup-v31-renders.js lines 265-286: the list,
 * "+ Créer un fournisseur" and per-card "Modifier" / "Valider". Nom and IBAN de référence
 * are mandatory; everything else is optional, matching `A.dCreer`.
 */

interface Brouillon {
  nom: string;
  iban: string;
  tel: string;
  commentaire: string;
}

const VIDE: Brouillon = { nom: '', iban: '', tel: '', commentaire: '' };

export default function Fournisseurs({ embedded }: ScreenProps) {
  const { peutModifier } = useAcces();
  const fournisseurs = useFournisseurs();
  const creer = useCreerFournisseur();
  const modifier = useModifierFournisseur();

  const [creation, setCreation] = useState(false);
  const [brouillon, setBrouillon] = useState<Brouillon>(VIDE);
  const [editionId, setEditionId] = useState<string | null>(null);
  const [editionBrouillon, setEditionBrouillon] = useState<Brouillon>(VIDE);

  const admin = peutModifier('D');

  async function creerFiche() {
    if (!brouillon.nom.trim() || !brouillon.iban.trim()) {
      toast('Nom et IBAN de référence obligatoires');
      return;
    }
    try {
      await creer.mutateAsync(brouillon);
      toast('Fiche fournisseur créée : ' + brouillon.nom);
      setCreation(false);
      setBrouillon(VIDE);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Création impossible');
    }
  }

  function ouvrirEdition(f: Fournisseur) {
    setEditionId(f.id);
    setEditionBrouillon({
      nom: f.nom,
      iban: f.iban ?? '',
      tel: f.tel ?? '',
      commentaire: f.commentaire ?? '',
    });
  }

  async function validerEdition(id: string) {
    try {
      await modifier.mutateAsync({ id, ...editionBrouillon });
      toast('Fiche ' + editionBrouillon.nom + ' mise à jour');
      setEditionId(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Modification impossible');
    }
  }

  return (
    <>
      <Hdr>
        <TitreEcran lettre="D" nom="Fournisseurs" embedded={embedded} />
        <Actions>
          <Btn
            kind="big"
            qui={['Lukasz']}
            col={5}
            onClick={() => {
              setCreation(true);
              setBrouillon(VIDE);
            }}
          >
            Créer un fournisseur
          </Btn>
        </Actions>
      </Hdr>

      {creation ? (
        <Block titre="Nouveau fournisseur">
          <Form>
            <Field label="Nom">
              <Texte
                next
                value={brouillon.nom}
                onChange={(e) => setBrouillon({ ...brouillon, nom: e.target.value })}
              />
            </Field>
            <Field label="IBAN de référence">
              <Texte
                next
                value={brouillon.iban}
                onChange={(e) => setBrouillon({ ...brouillon, iban: e.target.value })}
              />
            </Field>
            <Field label="Téléphone WhatsApp">
              <Texte
                value={brouillon.tel}
                onChange={(e) => setBrouillon({ ...brouillon, tel: e.target.value })}
              />
            </Field>
            <Field label="Commentaire">
              <Texte
                value={brouillon.commentaire}
                onChange={(e) => setBrouillon({ ...brouillon, commentaire: e.target.value })}
              />
            </Field>
          </Form>
          <Actions>
            <Btn qui={['Lukasz']} col={5} onClick={() => void creerFiche()} disabled={creer.isPending}>
              Créer la fiche
            </Btn>
            <Btn kind="sec" onClick={() => setCreation(false)}>
              Annuler
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {fournisseurs.isPending ? <p className="empty">Chargement...</p> : null}

      {(fournisseurs.data ?? []).map((f) => {
        const enEdition = editionId === f.id;
        return (
          <Block key={f.id} titre={f.nom}>
            {enEdition ? (
              <Form>
                <Field label="Nom">
                  <Texte
                    value={editionBrouillon.nom}
                    onChange={(e) => setEditionBrouillon({ ...editionBrouillon, nom: e.target.value })}
                  />
                </Field>
                <Field label="IBAN de référence">
                  <Texte
                    value={editionBrouillon.iban}
                    onChange={(e) => setEditionBrouillon({ ...editionBrouillon, iban: e.target.value })}
                  />
                </Field>
                <Field label="Téléphone WhatsApp">
                  <Texte
                    value={editionBrouillon.tel}
                    onChange={(e) => setEditionBrouillon({ ...editionBrouillon, tel: e.target.value })}
                  />
                </Field>
                <Field label="Commentaire">
                  <Texte
                    value={editionBrouillon.commentaire}
                    onChange={(e) =>
                      setEditionBrouillon({ ...editionBrouillon, commentaire: e.target.value })
                    }
                  />
                </Field>
              </Form>
            ) : (
              <Kv>
                <KvLigne k="Nom">{f.nom}</KvLigne>
                <KvLigne k="IBAN de référence">{f.iban}</KvLigne>
                <KvLigne k="Téléphone WhatsApp">{f.tel}</KvLigne>
                <KvLigne k="Commentaire">{f.commentaire}</KvLigne>
                <KvLigne k="Expéditeurs">
                  {f.expediteurs.length ? f.expediteurs.join(', ') : <span className="muted">aucun</span>}
                </KvLigne>
              </Kv>
            )}
            {admin ? (
              <Actions>
                {enEdition ? (
                  <>
                    <Btn qui={['Lukasz']} col={10} onClick={() => void validerEdition(f.id)} disabled={modifier.isPending}>
                      Valider
                    </Btn>
                    <Btn kind="sec" onClick={() => setEditionId(null)}>
                      Annuler
                    </Btn>
                  </>
                ) : (
                  <Btn kind="sec" qui={['Lukasz']} col={10} onClick={() => ouvrirEdition(f)}>
                    Modifier
                  </Btn>
                )}
              </Actions>
            ) : null}
          </Block>
        );
      })}
    </>
  );
}
