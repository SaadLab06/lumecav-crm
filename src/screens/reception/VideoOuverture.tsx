import { useState } from 'react';
import { Block, ChoixMedia, toast } from '@/components';
import { storage } from '@/adapters/storage';
import { useVideoFichier } from '@/hooks/video';
import { estCheminStocke } from '@/lib/medias';
import type { Reception } from '@/hooks/reception';

/**
 * Step 33, the opening video, for real (wave 11, docs/wave11/medias.md). One block that F's
 * fiche colis (before linking) and G (after linking, and screen U through `BlocVideo`)
 * render alike, as the mockup's `renderGVideo` (renders 372-380) is one block.
 *
 * "Enregistrer la Vidéo" opens the back camera in the page and starts recording at once,
 * "Arrêter la Vidéo" stops it; "Importer une vidéo" takes a clip filmed with the phone's
 * camera app. Either way the video is played back, then "Confirmer" uploads it to
 * reception/{id}/video/ and records it through f_video_fichier (0722), or "Reprendre"
 * drops it. Before this wave the step was simulated by f_video (0300), which wrote a bare
 * name with no file behind it.
 *
 * No "Corriger cette étape" here, as before: the spec gives step 33 none. Retour undoes it.
 */
export function VideoOuverture({ r, modifiable, raison }: { r: Reception; modifiable: boolean; raison?: string }) {
  const video = useVideoFichier();
  return (
    <Block ro={!modifiable || !!r.video} titre="Vidéo d'ouverture">
      {r.video ? (
        <VideoFichier video={r.video} />
      ) : (
        <ChoixMedia
          cadre={false}
          accept="video/*"
          principal="video"
          libelleFilmer="Enregistrer la Vidéo"
          libelleArreter="Arrêter la Vidéo"
          libelleImporter="Importer une vidéo"
          demarrageAuto
          col={33}
          qui={['LUMECAV']}
          disabled={!modifiable}
          raison={raison}
          aide={<AideVideo />}
          onConfirmer={async (fichier) => {
            await video.mutateAsync({ receptionId: r.id, fichier });
            toast("Vidéo d'ouverture enregistrée");
          }}
        />
      )}
    </Block>
  );
}

/**
 * The stored video. A storage path gets a "lire" that plays it in the page from a short
 * lived signed link; the bare name the simulated step wrote before wave 11
 * (`video_REC-2026-001.mp4`) has no file behind it and says so instead of offering a link
 * that cannot work.
 */
export function VideoFichier({ video }: { video: string }) {
  const [lien, setLien] = useState<string | null>(null);
  const [ouverture, setOuverture] = useState(false);

  if (!estCheminStocke(video)) {
    return (
      <span className="file">
        {video} <span className="muted">(simulation, aucun fichier)</span>
      </span>
    );
  }

  async function lire() {
    if (lien) {
      setLien(null);
      return;
    }
    setOuverture(true);
    try {
      setLien(await storage.url(video));
    } catch {
      toast('Lecture impossible : lien de la vidéo indisponible');
    } finally {
      setOuverture(false);
    }
  }

  return (
    <>
      <span className="file">
        {video.split('/').pop()}{' '}
        <button type="button" className="op" disabled={ouverture} onClick={() => void lire()}>
          {lien ? 'fermer' : 'lire'}
        </button>
      </span>
      {lien ? <video className="video-lecteur" src={lien} controls playsInline autoPlay /> : null}
    </>
  );
}

/** The paragraph under "Enregistrer la Vidéo". */
export function AideVideo() {
  return (
    <p className="small muted" style={{ margin: '8px 0 0' }}>
      Ouvre le colis en filmant, avant de le relier à une commande : c&apos;est le contenu qui dit de quelle commande
      il s&apos;agit.
    </p>
  );
}
