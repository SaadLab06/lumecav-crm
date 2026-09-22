
/* ---------- actions ---------- */
const A={};
A.setRole=r=>{S.role=r;S.ui.cRO=false;S.ui.uStep={};if(S.role==='Lukasz'||S.role==='Admin')S.ui.qTab=(S.ui.qTab&&PERSONNES.includes(S.ui.qTab))?S.ui.qTab:'Lukasz';else S.ui.qTab=S.role;S.screen=ecranParDefaut();S.arg=null;};
A.setDevice=d=>{S.device=d;};
A.go=(screen,arg,opt)=>{
  if(!peutVoir(screen)){toast('Écran '+screen+' pas visible pour '+S.role);return;}
  S.screen=screen;S.arg=arg||null;S.ui.cRO=!!(opt&&opt.ro);
  if(screen==='B'){S.ui.b={etape:'B1',mode:'Devis',fichier:null,lecture:false,refuse:false,cmdId:null,fournChoisi:null};}
  if(screen==='D'&&!(opt&&opt.creation))S.ui.d=null;
  if(screen==='A')S.ui.archivees=false;
  if(screen==='E')S.ui.relier=null;
  if(screen==='O')S.ui.oPour=null;
  if(screen==='H')S.arg=null;
  if(screen==='J')S.ui.jRetourG=null;
  if(screen==='K'||screen==='L'||screen==='T'||screen==='U')S.arg=arg||null;
  if(screen!=='U'&&screen!=='O'&&screen!=='E'&&screen!=='F')S.ui.parcours=null;
  if(screen==='U')S.ui.parcours=arg||null;
  if(screen==='M')S.ui.mMode=S.ui.mMode||'local';
  if(screen==='L')S.ui.lOnglet=S.ui.lOnglet||'stock';
  if(screen==='F')S.arg=arg||null;
};
A.pickOpen=k=>{S.ui.pick=S.ui.pick===k?null:k;};
A.qTab=p=>{S.ui.qTab=p;};
A.acces=(screen,role,val)=>{
  if(!peutModifier('S'))return;if(screen==='S'&&role==='Admin')return;
  const avant=S.acces[screen][role];if(avant===val)return;S.acces[screen][role]=val;
  jl('Accès','Accès '+(ECRANS_ACCES.find(e=>e[0]===screen)||[screen,screen])[1]+' pour '+role,avant,val,'');
};
A.rFiltre=(k,v)=>{S.ui.rFiltres[k]=v;};
A.aOnglet=k=>{S.ui.aOnglet=k;};
A.kOnglet=k=>{S.ui.kOnglet=k;};
A.archivees=v=>{S.ui.archivees=!!v;};
A.resetDemo=()=>{if(!confirm('Réinitialiser la démo ? Toutes les données locales seront remplacées.'))return;seed();toast('Démo réinitialisée');};

/* +1 jour : contrôle quotidien. Relance 12 h des fiches produit, rupture estimée, listes du stock : lots 3 et 4 */
A.nextDay=()=>{
  S.date=addDays(S.date,1);
  let relances=0,rappels=0;
  S.commandes.forEach(c=>{
    if(enRetard(c)){
      const seuil=addDays(c.livraisonAttendue,1);
      const d=diffDays(S.date,seuil);
      if(d>=0&&d%2===0){
        relances++;
        slack({col:'24',canal:'#achats',mention:'@Karol @Lukasz',titre:'Livraison en retard',pour2:'Lukasz',lignes:[
          `Fournisseur : ${fournNom(c)}`,`Payée le : ${fmtDate(c.datePaiement)}, Livraison attendue : ${fmtDate(c.livraisonAttendue)}`,`Tracking : ${c.tracking||(c.trackingCapture?'capture jointe':'')}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
        ],pour:'Karol',tacheTitre:`Livraison en retard ${c.id}`,tacheType:'retard',cmdId:c.id,lien:{screen:'C',arg:c.id}});
        jl('Commande '+c.id,'Relance livraison en retard','',`${joursRetard(c)} j de retard`,'24','Automatique');
      }
    }
    if(c.dateReception&&c.statut!=='Annulée'&&!c.factureFichier&&lignesDe(c.id).some(l=>l.facturePresente==='Non')){
      const seuil=addDays(c.dateReception,1);
      const d=diffDays(S.date,seuil);
      if(d>=0&&d%2===0){
        rappels++;
        slack({col:'25',canal:'#achats',mention:'@Karol @Lukasz',titre:'Facture manquante',pour2:'Lukasz',lignes:[
          `Fournisseur : ${fournNom(c)}`,`Montant : ${eur(c.montant)}`,`Date réception : ${fmtDate(c.dateReception)}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
        ],pour:'Karol',tacheTitre:`Facture manquante ${c.id}`,tacheType:'facture_manquante',cmdId:c.id,lien:{screen:'C',arg:c.id}});
        jl('Commande '+c.id,'Rappel facture manquante','','','25','Automatique');
      }
    }
  });
  /* colonne 93 : relance 12 h des fiches produit */
  let rf=0;
  fiches().forEach(l=>{const f=l.ficheProduit;if(f.statut==='Terminé'||!f.statutDepuis)return;const d=diffDays(S.date,f.statutDepuis);if(d>=1&&(d-1)%2===0){rf++;const qui=responsableFiche(f.statut);threadMsg(l,`Relance : statut ${f.statut} depuis ${d} jour${d>1?'s':''}, ${qui} à toi`,qui,`Relance fiche ${l.nomPropose?l.nomPropose.nom:l.refFournisseur} : ${f.statut}`,'relance_fiche','93');}});
  /* colonnes 106 à 108, 110 : ruptures estimées et listes */
  let alertes=0;
  const ram=aRamener();
  if(ram.length&&JOURS_BOX.includes(new Date(S.date+'T00:00:00Z').getUTCDay())){alertes++;slack({col:'107',canal:'#stock',mention:'@Lukasz',titre:'À ramener du box',lignes:ram.map(x=>`${x.ref} : local ${x.local} g, box ${x.box} g, rupture estimée ${fmtDate(x.rupture)}, ${x.nb} sachet(s) au box, emplacement ${x.emplacement}`),pour:'Lukasz',tacheTitre:`À ramener du box : ${ram.map(x=>x.ref).join(', ')}`,tacheType:'ramener',lien:{screen:'L'}});}
  aRecommanderListe().forEach(x=>{if(S.aRecommander[x.ref])return;S.aRecommander[x.ref]=S.date;alertes++;slack({col:'108',canal:'#achats',mention:'@Lukasz',titre:'À recommander',lignes:[`Réf. CBDOO : ${x.ref}`,`Stock total : ${x.total} g, rupture estimée : ${fmtDate(x.rupture)}`,`Dernier achat : ${x.fournisseur}, ${x.refFournisseur}, ${prixG(x.prix)}`],pour:'Lukasz',tacheTitre:`À recommander ${x.ref}`,tacheType:'recommander',lien:{screen:'L'}});});
  refsStock().forEach(ref=>{const ru=rupture(ref);const rupt=enRupture(ref)||stockTotal(ref)<=0;if(!ru.risque&&!rupt)return;const boxes=boxAvec(ref);if(!boxes.length)return;const key=ref+'|'+(rupt?'rupture':'risque');if(S.alertesBox[key])return;S.alertesBox[key]=S.date;alertes++;const sit=rupt?`en rupture depuis le ${fmtDate((S.ruptures[ref]||{}).date||S.date)}`:`à risque, rupture estimée le ${fmtDate(ru.date)}`;slack({col:'110',canal:'#stock',mention:'@Lukasz @Karol',titre:'Box produit touché',lignes:[`Réf. CBDOO : ${ref}`,`Situation : ${sit}`,`Box produit concernés : ${boxes.map(b=>b.nom).join(', ')}`,`Stock total : ${stockTotal(ref)} g`],pour:'Lukasz',tacheTitre:`Box produit touché ${ref}`,tacheType:'box_alerte',lien:{screen:'P'}});pushTache({id:uid(),pour:'Karol',titre:`Box produit touché ${ref}`,type:'box_alerte',ref,lien:{screen:'P'},date:S.date,heure:hhmm(),ouverte:true});});
  toast(`Contrôle quotidien du ${fmtDate(S.date)} : ${relances} relance(s) livraison, ${rappels} rappel(s) facture, ${rf} relance(s) fiche, ${alertes} alerte(s) stock`);
};

/* B1 */
A.b1Mode=m=>{S.ui.b.mode=m;S.ui.b.fichier=null;S.ui.b.refuse=false;};
A.b1Fichier=k=>{const f=FICHIERS[k];S.ui.b.refuse=false;S.ui.pick=null;if(S.ui.b.mode==='Devis'&&f.nonPdf){S.ui.b.fichier=null;S.ui.b.refuse=true;return;}S.ui.b.fichier=k;};
A.b1Creer=()=>{
  const u=S.ui.b;if(!u.fichier)return;
  u.lecture=true;render();
  setTimeout(()=>{creerCommande();u.lecture=false;render();save();},DELAI_LECTURE);
};
function creerCommande(){
  const u=S.ui.b;const f=FICHIERS[u.fichier];const id=nextCmdId();
  const modeFacture=u.mode==='Facture';
  const found=f.illisible?null:(S.fournisseurs.find(x=>x.nom===f.fournisseurLu)||null);
  const c={id,dateCreation:S.date,creePar:S.role,statut:'Devis reçu',mode:u.mode,illisible:!!f.illisible,
    devisFichier:modeFacture?null:f.nom,factureFichier:modeFacture?f.nom:null,dateFacture:modeFacture?f.dateFacture:null,
    fournisseurLu:f.illisible?'':f.fournisseurLu,fournisseurId:found?found.id:null,fournisseurValide:false,lignesValidees:false,
    montant:f.illisible?null:f.montant,ibanLu:f.illisible?'':f.iban,cases:{},comparaisons:null,probleme:null,
    datePaiement:null,payePar:null,preuveVirement:null,livraisonAttendue:null,tracking:'',trackingCapture:null,expedieLe:null,expediePar:null,
    verifieLe:null,verifiePar:null,dateReception:null,doubleCheck:modeFacture?'sans devis':null,dateCloture:null,annuleeLe:null};
  S.commandes.push(c);
  const lignesSrc=f.illisible?[{ref:'',q:'',p:''}]:f.lignes;
  lignesSrc.forEach(src=>{
    const l={id:uid(),cmdId:id,refFournisseur:src.ref,quantite:src.q,prix:src.p,categorie:'Cher',type:'Fleur',nouveau:'oui',batch:null,refCbdoo:null,dateCreationLigne:null,facturePresente:modeFacture?'Oui':null,doubleCheck:null,trouve:null};
    S.lignes.push(l);qualifierLigne(l,c);
  });
  jl('Commande '+id,`Commande créée${modeFacture?' avec la facture, sans devis':''}`,'','Statut commande = Devis reçu',modeFacture?'4':'3',S.role);
  if(f.illisible)jl('Commande '+id,'Lecture IA : lecture impossible','','','3','Automatique');
  else jl('Commande '+id,`Lecture IA du ${modeFacture?'fichier facture':'devis'} : fournisseur ${found?'trouvé ('+found.nom+')':'pas trouvé ('+f.fournisseurLu+')'}, ${f.lignes.length} ligne(s), Montant = ${eur(f.montant)}`,'','',modeFacture?'4':'3','Automatique');
  u.cmdId=id;u.etape='B2';u.fournChoisi=found?found.id:null;
  toast(`Commande ${id} créée, Statut commande = Devis reçu`);
}
/* B2 */
A.b2Choisir=id=>{S.ui.b.fournChoisi=id||null;};
A.b2Valider=()=>{
  const u=S.ui.b;const c=cmd(u.cmdId);if(!u.fournChoisi||!c)return;
  const avant=c.fournisseurId;c.fournisseurId=u.fournChoisi;c.fournisseurValide=true;
  jl('Commande '+c.id,'Fournisseur validé',avant?fournisseur(avant).nom:'(aucun)',fournisseur(c.fournisseurId).nom,'5');
  if(avant!==c.fournisseurId)requalifier(c);
  u.etape='B3';
};
A.b2CreerFourn=()=>{S.ui.d={creation:true,retour:'B',cmdId:S.ui.b.cmdId};S.screen='D';};
/* D */
A.dOuvrirCreation=()=>{S.ui.d={creation:true,retour:null,cmdId:null};};
A.dAnnulerCreation=()=>{const d=S.ui.d;S.ui.d=null;if(d&&d.retour==='B'){S.screen='B';}};
A.dCreer=()=>{
  const g=id=>document.getElementById(id).value.trim();
  const nom=g('dNom'),iban=g('dIban'),tel=g('dTel'),com=g('dCom');
  if(!nom||!iban){toast('Nom et IBAN de référence obligatoires');return;}
  const f={id:'f'+uid(),nom,iban,tel,commentaire:com,expediteurs:[]};S.fournisseurs.push(f);
  jl('Fournisseur '+nom,'Fiche fournisseur créée','',`${nom}, IBAN ${iban}`,'5');
  const d=S.ui.d;S.ui.d=null;
  if(d&&d.cmdId){const c=cmd(d.cmdId);const avant=c.fournisseurId;c.fournisseurId=f.id;c.fournisseurValide=true;jl('Commande '+c.id,'Fournisseur rattaché (fiche créée)',avant?fournisseur(avant).nom:'(aucun)',nom,'5');requalifier(c);}
  if(d&&d.retour==='B'){S.screen='B';S.ui.b.fournChoisi=f.id;S.ui.b.etape='B3';}
  toast('Fiche fournisseur créée : '+nom);
};
A.dEdit=id=>{S.ui.dEdit=id;};
A.dEditFermer=()=>{S.ui.dEdit=null;};
A.dValider=id=>{
  const f=fournisseur(id);if(!f)return;
  [['nom','Nom'],['iban','IBAN de référence'],['tel','Téléphone WhatsApp'],['commentaire','Commentaire']].forEach(([k,l])=>{
    const el=document.getElementById(`d_${k}_${id}`);if(!el)return;const v=el.value.trim();
    if(v!==f[k]){const avant=f[k];f[k]=v;jl('Fournisseur '+f.nom,l+' modifié',avant,v,'10');}
  });
  S.ui.dEdit=null;toast('Fiche '+f.nom+' mise à jour');
};
/* B3 */
A.ligneSet=(ligneId,champ,val)=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;const c=cmd(l.cmdId);
  const avant=l[champ];if(String(avant)===String(val))return;
  l[champ]=(champ==='quantite'||champ==='prix')?(val===''?'':Number(val)):val;
  const noms={refFournisseur:'Réf. Fournisseur',quantite:'Quantité commandée (kg)',prix:"Prix d'achat / g",categorie:'Catégorie de prix',type:'Type produit',nouveau:'Nouveau produit'};
  jl('Commande '+c.id+' · ligne '+(l.refFournisseur||'?'),noms[champ]+' modifié',avant,l[champ],'6');
  if(champ==='refFournisseur'){const cat=l.categorie;qualifierLigne(l,c);l.categorie=cat;}
  if(champ==='prix'&&c.comparaisons)calcComparaisons(c);
};
A.b3Ajouter=()=>{const c=cmd(S.ui.b.cmdId);const l={id:uid(),cmdId:c.id,refFournisseur:'',quantite:'',prix:'',categorie:'Cher',type:'Fleur',nouveau:'oui',batch:null,refCbdoo:null,dateCreationLigne:null,facturePresente:null,doubleCheck:null,trouve:null};S.lignes.push(l);jl('Commande '+c.id,'Ligne ajoutée','','','6');};
A.b3Supprimer=id=>{const l=S.lignes.find(x=>x.id===id);if(!l)return;S.lignes=S.lignes.filter(x=>x.id!==id);jl('Commande '+l.cmdId,'Ligne supprimée',l.refFournisseur,'','6');};
A.b3Valider=()=>{
  const u=S.ui.b;const c=cmd(u.cmdId);if(!c)return;
  const ls=lignesDe(c.id);
  c.lignesValidees=true;
  jl('Commande '+c.id,'Lignes produits validées','',ls.map(l=>`${l.refFournisseur} : ${l.categorie} / ${l.type} / nouveau ${l.nouveau}`).join(' ; '),'6');
  calcComparaisons(c);
  const cp=c.comparaisons;
  slack({col:'7',canal:'#achats',mention:'@Karol',titre:'Nouvelle commande à vérifier',lignes:[
    `Fournisseur : ${fournNom(c)}`,`Montant : ${c.montant==null?'(non lu)':eur(c.montant)}`,'Produits, une ligne par produit :',
    ...ls.map(l=>{const p=cp.prix.find(x=>x.ligneId===l.id);return `  ${l.refFournisseur} · ${kg(l.quantite)} · ${prixG(l.prix)} · dernier prix connu : ${p&&p.dernier!=null?prixG(p.dernier):'jamais acheté'}`;}),
    `Devis (fichier) : ${c.devisFichier?'PDF joint au message':'(pas de devis)'}`,
    `Vérifications automatiques : prix ${cp.prix.map(p=>p.res).join(' / ')} · fournisseur ${cp.fournisseur.res} · IBAN ${cp.iban.res}`,
    'À faire : vérifier prix, TVA, nom fournisseur, IBAN, puis Passer en Vérifié.',`N° commande : ${c.id}`,'Fiche commande : [lien]'
  ],pour:'Karol',tacheTitre:`Commande ${c.id} à vérifier`,tacheType:'a_verifier',cmdId:c.id,lien:{screen:'C',arg:c.id}});
  S.ui.b=null;S.screen='C';S.arg=c.id;S.ui.cRO=false;
  toast('Lignes validées, tâche créée dans le Mon poste de Karol');
};
/* C1 */
A.cCocher=(cmdId,k,val)=>{
  const c=cmd(cmdId);if(!c)return;
  const coche=!!val;c.cases[k]={coche,qui:S.role,quand:S.date};
  jl('Commande '+c.id,`Case ${CASES.find(x=>x[0]===k)[1]} ${coche?'cochée':'décochée'}`,coche?'non':'oui',coche?'oui':'non','8');
};
A.cVerifie=cmdId=>{
  const c=cmd(cmdId);if(!c||!casesToutesCochees(c)||c.statut!=='Devis reçu')return;
  c.statut='Vérifié';c.verifieLe=S.date;c.verifiePar=S.role;
  jl('Commande '+c.id,'Statut commande','Devis reçu','Vérifié','9');
  fermerTaches(c.id,['a_verifier','a_reverifier'],'Passer en Vérifié');
  toast(c.id+' : Vérifié');
};
A.cSignalerOuvrir=cmdId=>{S.ui.signal={cmdId,caseEnCause:'prix'};};
A.cSignalerFermer=()=>{S.ui.signal=null;};
A.cSignalerEnvoyer=cmdId=>{
  const c=cmd(cmdId);if(!c)return;
  const caseEnCause=document.getElementById('sigCase').value;const com=document.getElementById('sigCom').value.trim();
  if(!com){S.ui.signal.caseEnCause=caseEnCause;S.ui.signal.commentaire='';S.ui.signal.erreur=true;toast('Commentaire obligatoire');return;}
  c.probleme={enCours:true,caseEnCause,commentaire:com,date:S.date,par:S.role,resolu:null,corrige:''};
  jl('Commande '+c.id,'Problème signalé','',`case ${caseEnCause} : ${com}`,'9');
  slack({col:'10',canal:'#achats',mention:'@Lukasz',titre:'Problème sur une commande',lignes:[
    `Fournisseur : ${fournNom(c)}`,`Montant : ${eur(c.montant)}`,`Case en cause : ${caseEnCause}`,`Commentaire de ${S.role} : ${com}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
  ],pour:'Lukasz',tacheTitre:`Problème sur ${c.id}`,tacheType:'probleme',cmdId:c.id,lien:{screen:'C',arg:c.id}});
  S.ui.signal=null;
  toast('Problème signalé, badge Problème, tâche dans le Mon poste de Lukasz');
};
A.cCorrige=(cmdId,val)=>{const c=cmd(cmdId);if(c&&c.probleme)c.probleme.corrige=val;};
A.cDebloquer=cmdId=>{
  const c=cmd(cmdId);if(!c||!problemeEnCours(c))return;
  const corrige=(document.getElementById('corrige')||{value:c.probleme.corrige||''}).value.trim();
  c.probleme.enCours=false;c.probleme.resolu=S.date;c.probleme.corrige=corrige;
  jl('Commande '+c.id,'Problème résolu (Débloquer)','en cours','résolu le '+fmtDate(S.date),'10');
  c.cases={};jl('Commande '+c.id,'4 cases décochées','','','10','Automatique');
  calcComparaisons(c);
  fermerTaches(c.id,['probleme'],'Débloquer');
  slack({col:'10',canal:'#achats',mention:'@Karol',titre:'Commande à re-vérifier',lignes:[
    `Fournisseur : ${fournNom(c)}`,`Ce qui a été corrigé : ${corrige||'(vide)'}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
  ],pour:'Karol',tacheTitre:`Commande ${c.id} à re-vérifier`,tacheType:'a_reverifier',cmdId:c.id,lien:{screen:'C',arg:c.id}});
  toast('Débloquée : comparaisons recalculées, cases décochées, tâche dans le Mon poste de Karol');
};
A.cAnnuler=cmdId=>{
  const c=cmd(cmdId);if(!c||!(c.statut==='Devis reçu'||c.statut==='Vérifié'))return;
  if(!confirm(`Annuler la commande ${c.id} ? Elle sera archivée.`))return;
  const avant=c.statut;c.statut='Annulée';c.annuleeLe=S.date;
  jl('Commande '+c.id,'Statut commande',avant,'Annulée','10');
  S.taches.forEach(t=>{if(t.ouverte&&t.cmdId===c.id){t.ouverte=false;t.retireeLe=S.date;t.raison='Commande annulée';jl('Mon poste de '+t.pour,'Tâche retirée',t.titre,'commande annulée','10','Automatique');}});
  slack({col:'10',canal:'#achats',mention:'@Karol',titre:'Commande annulée',lignes:[
    `Fournisseur : ${fournNom(c)}`,`Montant : ${eur(c.montant)}`,`Annulée par ${S.role} le ${fmtDate(S.date)}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
  ],pour:'Karol',tacheTitre:`Commande annulée ${c.id}`,tacheType:'annulee',cmdId:c.id,lien:{screen:'C',arg:c.id}});
  S.screen='A';S.arg=null;
  toast(c.id+' annulée et archivée, tâche dans le Mon poste de Karol');
};
/* C2 et lignes */
A.cPreuveChoisir=cmdId=>{const c=cmd(cmdId);if(!c)return;S.ui.preuve[cmdId]=`virement_${c.id.slice(-3)}.pdf`;S.ui.pick=null;};
A.cPayer=cmdId=>{
  const c=cmd(cmdId);if(!c||c.statut!=='Vérifié'||!S.ui.preuve[cmdId])return;
  const dp=(document.getElementById('datePaiement')||{value:S.date}).value||S.date;
  c.datePaiement=dp;c.payePar=S.role;c.preuveVirement=S.ui.preuve[cmdId];delete S.ui.preuve[cmdId];
  c.statut='Payé';
  jl('Commande '+c.id,'Marquer comme payé : Date paiement, Preuve de virement','',`${fmtDate(dp)}, ${c.preuveVirement}`,'13');
  jl('Commande '+c.id,'Statut commande','Vérifié','Payé','13');
  c.livraisonAttendue=addDays(dp,7);
  jl('Commande '+c.id,'Livraison attendue = Date paiement + 7 jours','',fmtDate(c.livraisonAttendue),'14','Automatique');
  lignesDe(c.id).forEach(l=>{
    l.dateCreationLigne=S.date;
    if(c.mode!=='Facture')l.facturePresente='Non';
    if(l.nouveau==='oui'){S.seqBatch+=1;l.batch=String(S.seqBatch);l.refCbdoo='Nom à proposer';}
    else{
      const d=dernierAchat(c.fournisseurId,l.refFournisseur,c.id);
      if(d){const m=String(d.batch).match(/^(\d+)([A-Z]*)$/);const base=m?m[1]:String(d.batch);const let_=m&&m[2]?m[2]:'';const next=let_?String.fromCharCode(let_.charCodeAt(let_.length-1)+1):'A';l.batch=base+next;l.refCbdoo=d.refCbdoo;}
      else{S.seqBatch+=1;l.batch=String(S.seqBatch);l.refCbdoo='Nom à proposer';l.batchNote='déjà en ligne mais aucun Batch trouvé';}
    }
    jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Batch et Réf. CBDOO générés','',`${l.batch} / ${l.refCbdoo}`,'16','Automatique');
    jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Date création ligne, Facture présente','',`${fmtDate(l.dateCreationLigne)}, ${l.facturePresente}`,'14','Automatique');
  });
  toast(c.id+' : Payé. Livraison attendue '+fmtDate(c.livraisonAttendue));
};
A.cLaEdit=(cmdId,v)=>{S.ui.laEdit[cmdId]=v;};
A.cModifierLA=cmdId=>{
  const c=cmd(cmdId);if(!c||!['Payé','Expédié'].includes(c.statut))return;
  const v=(document.getElementById('laNew')||{value:''}).value;if(!v||v===c.livraisonAttendue)return;
  const avant=c.livraisonAttendue;c.livraisonAttendue=v;c.laModifiePar=S.role;c.laModifieLe=S.date;
  jl('Commande '+c.id,'Livraison attendue modifiée',fmtDate(avant),fmtDate(v),'14');
  delete S.ui.laEdit[cmdId];
  toast('Livraison attendue : '+fmtDate(v));
};
A.cCorriger=(ligneId,champ,val)=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;const c=cmd(l.cmdId);
  if(!['Payé','Expédié'].includes(c.statut))return;
  const avant=l[champ];if(avant===val)return;l[champ]=val;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,(champ==='batch'?'Batch':'Réf. CBDOO')+' corrigé',avant,val,'16');
};
/* C3 */
A.cTrackingSim=cmdId=>{const c=cmd(cmdId);if(!c)return;const f=fournisseur(c.fournisseurId);const pre=f?f.nom.split(' ').map(w=>w[0]).join('').toUpperCase():'TR';const v=`${pre}-2026-${88000+Number(c.id.slice(-3))}`;const avant=c.tracking;c.tracking=v;jl('Commande '+c.id,'Tracking reçu du fournisseur (WhatsApp, colonne 17)',avant,v,'17','Simulation');};
A.cTracking=(cmdId,val)=>{const c=cmd(cmdId);if(!c)return;const avant=c.tracking;if(avant===val)return;c.tracking=val;jl('Commande '+c.id,'Tracking (texte)',avant,val,'18');};
A.cTrackingCapture=cmdId=>{const c=cmd(cmdId);if(!c)return;S.ui.pick=null;c.trackingCapture=`capture_tracking.png`;jl('Commande '+c.id,'Tracking (capture) chargée','',c.trackingCapture,'18');};
/* Corriger un choix fait par erreur, tant que l'étape suivante n'est pas commencée (règle du 20/09). Tout est journalisé. */
function retirerTaches(filtre,raison){S.taches.forEach(t=>{if(t.ouverte&&filtre(t)){t.ouverte=false;t.retireeLe=S.date;t.raison=raison;jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',raison,'','Automatique');}});}
A.cCorrigerPaiement=cmdId=>{const c=cmd(cmdId);if(!c||c.statut!=='Payé'||S.receptions.some(r=>r.cmdId===c.id))return;const avant=`${fmtDate(c.datePaiement)}, ${c.preuveVirement}`;S.ui.preuve[cmdId]=c.preuveVirement;c.datePaiement=null;c.payePar=null;c.preuveVirement=null;c.livraisonAttendue=null;c.statut='Vérifié';lignesDe(c.id).forEach(l=>{l.dateCreationLigne=null;l.facturePresente=null;});retirerTaches(t=>t.cmdId===c.id&&['colis','retard'].includes(t.type),'Paiement corrigé');jl('Commande '+c.id,'Paiement corrigé (Marquer comme payé annulé)',avant,'Vérifié, preuve gardée à déposer de nouveau','13');toast('Paiement annulé, la commande repasse en Vérifié');};
A.cCorrigerExpedition=cmdId=>{const c=cmd(cmdId);if(!c||c.statut!=='Expédié'||S.receptions.some(r=>r.cmdId===c.id))return;c.statut='Payé';const q=c.expedieLe;c.expedieLe=null;c.expediePar=null;retirerTaches(t=>t.cmdId===c.id&&t.type==='colis','Expédition corrigée');jl('Commande '+c.id,'Expédition corrigée (Marquer comme expédié annulé)','Expédié le '+fmtDate(q),'Payé','18');toast('Expédition annulée, la commande repasse en Payé');};
A.relierCorriger=recId=>{const r=rec(recId);if(!r||!r.cmdId||r.echColis)return;const c=cmd(r.cmdId);const autres=S.receptions.filter(x=>x.cmdId===c.id&&x.id!==r.id);r.cmdId=null;if(!autres.length){const avant=c.statut;c.statut=c.expedieLe?'Expédié':'Payé';c.dateReception=null;jl('Commande '+c.id,'Statut commande',avant,c.statut,'31','Automatique');lignesDe(c.id).forEach(l=>{if(l.presence===null&&!l.pretAProduire){}});}jl('Réception '+r.id,'Relier corrigé (réception détachée de la commande)',c.id,'',31);retirerTaches(t=>t.cmdId===c.id&&t.type==='nouveau_recu','Relier corrigé');S.screen='U';S.arg=r.id;S.ui.parcours=r.id;toast('Réception détachée, à relier de nouveau');};
A.fAucuneCorriger=recId=>{const r=rec(recId);if(!r||!r.echantillons||r.photosEchantillons)return;r.echantillons=false;jl('Réception '+r.id,'Aucune commande corrigé','Échantillons','à relier','32');};
A.iCorriger=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.litigeTrancheLe||l.etiquettesImprimees)return;const c=cmd(l.cmdId);if(c.statut==='Clôturée')return;const avant=l.pretAProduire;l.pretAProduire='Litige';l.litigeTrancheLe=null;l.commentaireLukasz='';retirerTaches(t=>t.ligneId===l.id&&t.type==='litige_tranche','Décision corrigée');if(!S.taches.some(t=>t.ouverte&&t.type==='litige'&&t.ligneId===l.id))pushTache({id:uid(),pour:'Lukasz',titre:`Litige ${l.refFournisseur} · ${c.id}`,type:'litige',cmdId:c.id,ligneId:l.id,lien:{screen:'I'},date:S.date,heure:hhmm(),ouverte:true});jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Décision de litige corrigée',avant,'Litige à trancher de nouveau','48');toast('Décision annulée, le litige est à trancher de nouveau');};
A.mCorrigerFin=sachetId=>{const f=S.fins.filter(x=>x.sachetId===sachetId).pop();const sa=S.sachets.find(x=>x.id===sachetId);if(!f||!sa)return;const dern=S.ui.mDernier;if(!dern||dern.sachetId!==sachetId)return;
  if(f.reponse==='Oui'){const ref=f.ref;S.mouvements=S.mouvements.filter(m=>!(m.sachetId===sa.id&&m.date===f.date&&(m.type==='sortie vide'||m.type==='entrée small bud'||m.type==='entrée trim')));S.mouvements=S.mouvements.filter(m=>!(m.special&&m.batch===f.batch&&m.date===f.date&&(m.type==='entrée small bud'||m.type==='entrée trim')));[['smallbud',f.small],['trim',f.trim]].forEach(([type,g])=>{const sp=sachetSpecial(ref,type);if(sp&&g){sp.poids=Math.round((sp.poids-g)*10)/10;}});S.sachets.filter(x=>x.refCbdoo===ref&&x.fermeOui===f.date&&!x.special).forEach(x=>{delete x.fermeOui;});if(f.dernierOuiAvant!==undefined)S.dernierOui[ref]=f.dernierOuiAvant;else delete S.dernierOui[ref];}
  S.fins=S.fins.filter(x=>x!==f);S.ui.mQuestion={sachetId:sa.id,ref:sa.refCbdoo,force:sa.refCbdoo?videsDepuisOui(sa.refCbdoo).length>=4:false,reponse:null};jl('Sachet '+sa.id,'Fin de sachet corrigée',f.reponse,'question posée de nouveau','102');toast('Réponse annulée, réponds de nouveau');};
A.kCorrigerNom=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Nom validé')return;const avant=l.refCbdoo;l.refCbdoo='Nom à proposer';l.ficheProduit.statut='Caractéristiques remplies';l.ficheProduit.statutDepuis=S.date;retirerTaches(t=>t.ligneId===l.id&&t.type==='fiche','Nom corrigé');jl('Fiche produit '+avant,'Nom validé corrigé',avant,'Nom à proposer','74');toast('Nom annulé, à valider de nouveau');};
A.kCorrigerPrixValides=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.prixEtat!=='validé'||['En ligne','Terminé'].includes(l.ficheProduit.statut))return;l.ficheProduit.prixEtat='proposé';l.ficheProduit.prixValidePar=null;l.ficheProduit.prixDate=null;retirerTaches(t=>t.ligneId===l.id&&t.type==='prix_valides','Validation des prix corrigée');if(!S.taches.some(t=>t.ouverte&&t.type==='prix_valider'&&t.ligneId===l.id))pushTache({id:uid(),pour:'Lukasz',titre:`Prix à valider ${l.refCbdoo}`,type:'prix_valider',cmdId:l.cmdId,ligneId:l.id,lien:{screen:'K',arg:l.id},date:S.date,heure:hhmm(),ouverte:true});jl('Fiche produit '+l.refCbdoo,'Validation des prix corrigée','validés','en attente','88');toast('Validation annulée, prix à valider de nouveau');};
A.echEvalChamp=_echEvalChamp;A.echEvaluer=_echEvaluer;
A.cCorrigerFournisseur=cmdId=>{const c=cmd(cmdId);if(!c||c.statut!=='Devis reçu'||!c.fournisseurValide)return;c.fournisseurValide=false;jl('Commande '+c.id,'Fournisseur validé corrigé',fournNom(c),'à choisir de nouveau','5');toast('Fournisseur à valider de nouveau');};
A.cCorrigerLignes=cmdId=>{const c=cmd(cmdId);if(!c||c.statut!=='Devis reçu'||!c.lignesValidees)return;c.lignesValidees=false;jl('Commande '+c.id,'Lignes validées corrigé','validées','à valider de nouveau','6');toast('Lignes à valider de nouveau');};
A.cCorrigerVerif=cmdId=>{const c=cmd(cmdId);if(!c||c.statut!=='Vérifié')return;c.statut='Devis reçu';c.verifieLe=null;c.verifiePar=null;jl('Commande '+c.id,'Statut commande (Passer en Vérifié corrigé)','Vérifié','Devis reçu','9');toast('Vérification annulée, la commande repasse en Devis reçu');};
A.hCorrigerControle=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.controleLe||l.etiquettesImprimees||l.litigeTrancheLe||l.ficheProduit)return;const avant=l.pretAProduire;l.pretAProduire=null;l.controleLe=null;l.motifs=[];retirerTaches(t=>t.ligneId===l.id&&['litige','pret'].includes(t.type),'Contrôle corrigé');jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Contrôle qualité corrigé (verdict annulé)',avant||'','à valider de nouveau, réponses gardées','46');toast('Verdict annulé, revalide le contrôle');};
A.kCorrigerFiche=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Fiche rédigée')return;l.ficheProduit.statut='Nom validé';l.ficheProduit.statutDepuis=S.date;retirerTaches(t=>t.ligneId===l.id&&t.type==='photos','Fiche rédigée corrigé');jl('Fiche produit '+l.refCbdoo,'Fiche rédigée corrigé','Fiche rédigée','Nom validé','84');toast('Retour à Nom validé');};
A.kCorrigerPhotos=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Photos OK'||l.ficheProduit.prixEtat!=='à proposer')return;l.ficheProduit.statut='Fiche rédigée';l.ficheProduit.statutDepuis=S.date;delete l.ficheProduit.prix;delete l.ficheProduit.prixEtat;retirerTaches(t=>t.ligneId===l.id&&t.type==='prix','Photos OK corrigé');jl('Fiche produit '+l.refCbdoo,'Photos OK corrigé','Photos OK','Fiche rédigée','86');toast('Retour à Fiche rédigée');};
A.kCorrigerPrixProposes=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.prixEtat!=='proposé')return;l.ficheProduit.prixEtat='à proposer';retirerTaches(t=>t.ligneId===l.id&&t.type==='prix_valider','Prix corrigés');jl('Fiche produit '+l.refCbdoo,'Prix proposés corrigé','en attente','à saisir de nouveau','87');toast('Prix à saisir de nouveau');};
/* quelle correction pour une étape faite du Parcours */
function correctionU(x,c){
  if(!x||!x.fait||x.sautee||!c||c.statut==='Annulée')return null;
  const recu=S.receptions.some(r=>r.cmdId===c.id);
  switch(x.kind){
    case 'fournisseur':return c.statut==='Devis reçu'?{act:'cCorrigerFournisseur',args:[c.id],qui:['Lukasz']}:null;
    case 'lignes':return c.statut==='Devis reçu'?{act:'cCorrigerLignes',args:[c.id],qui:['Lukasz']}:null;
    case 'verif':return c.statut==='Vérifié'?{act:'cCorrigerVerif',args:[c.id],qui:['Karol','Lukasz']}:null;
    case 'paiement':return c.statut==='Payé'&&!recu?{act:'cCorrigerPaiement',args:[c.id],qui:['Karol','Lukasz']}:null;
    case 'expedition':return c.statut==='Expédié'&&!recu?{act:'cCorrigerExpedition',args:[c.id],qui:['Karol','Lukasz']}:null;
    case 'colis':return x.r&&x.r.cmdId&&!x.r.echColis&&!lignesDe(c.id).some(l=>l.presence||l.pretAProduire)?{act:'relierCorriger',args:[x.r.id],qui:['LUMECAV']}:null;
    case 'controle':return x.l&&x.l.controleLe&&!x.l.etiquettesImprimees&&!x.l.litigeTrancheLe&&!x.l.ficheProduit?{act:'hCorrigerControle',args:[x.l.id],qui:['LUMECAV']}:null;
    case 'litige':return x.l&&x.l.litigeTrancheLe&&!x.l.etiquettesImprimees&&c.statut!=='Clôturée'?{act:'iCorriger',args:[x.l.id],qui:['Lukasz']}:null;
    case 'fiche':{const f=x.l&&x.l.ficheProduit;if(!f)return null;
      if(x.etape.endsWith('Nom validé')&&f.statut==='Nom validé')return {act:'kCorrigerNom',args:[x.l.id],qui:['Gauthier','Lukasz']};
      if(x.etape.endsWith('Fiche rédigée')&&f.statut==='Fiche rédigée')return {act:'kCorrigerFiche',args:[x.l.id],qui:['Gauthier','Lukasz']};
      if(x.etape.endsWith('Photos OK')&&f.statut==='Photos OK'&&f.prixEtat==='à proposer')return {act:'kCorrigerPhotos',args:[x.l.id],qui:['Karol','Lukasz']};
      if(x.etape.endsWith('Prix proposés')&&f.prixEtat==='proposé')return {act:'kCorrigerPrixProposes',args:[x.l.id],qui:['Karol','Lukasz']};
      if(x.etape.endsWith('Prix validés')&&f.prixEtat==='validé'&&!['En ligne','Terminé'].includes(f.statut))return {act:'kCorrigerPrixValides',args:[x.l.id],qui:['Lukasz']};
      return null;}
    default:return null;
  }
}
A.cExpedier=cmdId=>{
  const c=cmd(cmdId);if(!c||c.statut!=='Payé')return;
  c.statut='Expédié';c.expedieLe=S.date;c.expediePar=S.role;
  jl('Commande '+c.id,'Statut commande','Payé','Expédié','18');
  slack({col:'18',canal:'#reception',mention:'@LUMECAV',titre:'Colis en route',lignes:[
    `Fournisseur : ${fournNom(c)}`,`Livraison attendue : ${fmtDate(c.livraisonAttendue)}`,`Tracking : ${c.tracking||(c.trackingCapture?'capture jointe':'(aucun)')}`,'Produits, une ligne par produit :',
    ...lignesDe(c.id).map(l=>`  ${l.refFournisseur} · ${kg(l.quantite)}`),`N° commande : ${c.id}`,'E · Commandes attendues : [lien]'
  ],cmdId:c.id}); /* info seule : LUMECAV le voit sur Colis, pas de tâche (règle du 21/09) */
  toast(c.id+' : Expédié, tâche dans le Mon poste de LUMECAV');
};
/* C4 */
A.cFactureSim=(cmdId,variant)=>{S.ui.factureSim[cmdId]=variant;S.ui.pick=null;};
A.cUploaderFacture=cmdId=>{
  const c=cmd(cmdId);const v=S.ui.factureSim[cmdId];
  if(!c||!v||!['Payé','Expédié','Réception en cours','Clôturée'].includes(c.statut))return;
  const ancien=c.factureFichier;
  const fn=fournNom(c).replace(/\s+/g,'');const nom=v==='conforme'?`Facture_${fn}.pdf`:(v==='ecart'?`Facture_${fn}_ecart.pdf`:'facture_floue.jpg');
  c.factureFichier=nom;if(ancien){c.facturesPrecedentes=(c.facturesPrecedentes||[]).concat(ancien);}
  lignesDe(c.id).forEach(l=>l.facturePresente='Oui');
  jl('Commande '+c.id,ancien?'Facture (fichier) remplacée':'Facture (fichier) uploadée, Facture présente = Oui',ancien||'',nom,'20');
  fermerTaches(c.id,['facture_manquante'],'Facture uploadée');
  delete S.ui.factureSim[cmdId];
  /* colonne 21 : lecture IA */
  const ls=lignesDe(c.id);
  if(v==='illisible'){
    c.doubleCheck='illisible';c.dateFacture=null;ls.forEach(l=>l.doubleCheck=null);
    jl('Commande '+c.id,'Lecture IA de la facture : lecture impossible','','','21','Automatique');
    toast('Facture uploadée. Lecture impossible : saisir Date facture à la main');
    return;
  }
  c.dateFacture=S.date;
  let ecarts=[];
  ls.forEach((l,i)=>{
    if(v==='ecart'&&i===0){l.doubleCheck={champ:'Quantité commandée (kg)',devis:l.quantite,facture:Number(l.quantite)-0.5,devisAff:kg(l.quantite),factureAff:kg(Number(l.quantite)-0.5)};ecarts.push(l);}
    else if(v==='ecart'&&i===1){l.doubleCheck={champ:"Prix d'achat / g",devis:l.prix,facture:Number(l.prix)+0.02,devisAff:prixG(l.prix),factureAff:prixG(Number(l.prix)+0.02)};ecarts.push(l);}
    else l.doubleCheck='OK';
  });
  c.doubleCheck=ecarts.length?'écart':'OK';
  jl('Commande '+c.id,'Lecture IA : Date facture, double check facture / devis','',`${fmtDate(c.dateFacture)} · ${ls.map(l=>l.refFournisseur+' : '+(l.doubleCheck==='OK'?'OK':'écart')).join(', ')}`,'21','Automatique');
  if(ecarts.length){
    ecarts.forEach(l=>{
      const d=l.doubleCheck;const q=d.champ.startsWith('Quantité');
      slack({col:'22',canal:'#achats',mention:'@Karol @Lukasz',titre:'Écart facture / devis',pour2:'Lukasz',lignes:[
        `Fournisseur : ${fournNom(c)}`,`Ligne : ${l.refFournisseur}`,`Devis : ${kg(l.quantite)} · ${prixG(l.prix)}`,`Facture : ${q?d.factureAff:kg(l.quantite)} · ${q?prixG(l.prix):d.factureAff}`,`N° commande : ${c.id}`,'Fiche commande : [lien]'
      ],pour:'Karol',tacheTitre:`Écart facture ${fournNom(c)}`,tacheType:'ecart',cmdId:c.id,lien:{screen:'C',arg:c.id}});
    });
    toast(`Facture lue : ${ecarts.length} écart(s), tâche dans le Mon poste de Karol`);
  }else{
    fermerTaches(c.id,['ecart'],'Facture sans écart re-uploadée');
    toast('Facture lue : tout OK');
  }
};
A.cDateFactureManuelle=(cmdId,val)=>{const c=cmd(cmdId);if(!c||!val)return;const avant=c.dateFacture;c.dateFacture=val;jl('Commande '+c.id,'Date facture saisie à la main',avant?fmtDate(avant):'',fmtDate(val),'21');};
A.cAvoirOuvrir=cmdId=>{S.ui.avoir={cmdId,fichier:null};};
A.cAvoirFermer=()=>{S.ui.avoir=null;};
A.cAvoirFichier=()=>{if(S.ui.avoir){const c=cmd(S.ui.avoir.cmdId);S.ui.avoir.fichier=`avoir_${fournNom(c).replace(/\s+/g,'')}.pdf`;}S.ui.pick=null;};
A.cAvoirAjouter=cmdId=>{
  const c=cmd(cmdId);const u=S.ui.avoir;if(!c||!u||u.cmdId!==cmdId)return;
  const montant=Number(document.getElementById('avMontant').value);const motif=document.getElementById('avMotif').value;const date=document.getElementById('avDate').value||S.date;
  if(!u.fichier||!montant){u.montant=document.getElementById('avMontant').value;u.motif=motif;u.date=date;u.erreur=true;toast('Fichier et montant obligatoires');return;}
  S.avoirs.push({id:uid(),cmdId,fichier:u.fichier,montant,motif,date,par:S.role});
  jl('Commande '+c.id,'Avoir (fichier) ajouté','',`${u.fichier}, ${eur(montant)}, ${motif}, ${fmtDate(date)}`,'23');
  jl('Commande '+c.id,'Montant net recalculé',eur(montantNet(c)+montant),eur(montantNet(c)),'23','Automatique');
  slack({col:'23',canal:'#achats',mention:'',titre:'Avoir reçu',lignes:[
    `N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Avoir : ${eur(montant)}, motif : ${motif}`,`Montant net : ${eur(montantNet(c))}`,'Fiche commande : [lien]'
  ],cmdId:c.id});
  S.ui.avoir=null;
  toast('Avoir ajouté, montant net recalculé');
};
/* F · Réceptions */
function camera(o){
  const open=S.ui.pick===o.key;
  let h='<div class="up">';
  if(o.chosen)h+=`<span class="file">${esc(o.chosen)}</span>${o.reprendre?' '+B({label:o.reprendre,col:o.col,act:'pickOpen',args:[o.key],qui:o.qui,kind:'sec',actif:o.actif}):''}`;
  else h+=B({label:o.label,col:o.col,act:'pickOpen',args:[o.key],qui:o.qui,actif:o.actif,raison:o.raison});
  if(open)h+=`<div class="picker">${o.files.map(([id,name])=>`<button class="pf" data-act="${esc(o.act)}" data-args="${args([...(o.args||[]),id])}">${esc(name)}</button>`).join('')}</div>`;
  return h+'</div>';
}
A.fNouvelle=()=>{
  const id=nextRecId();
  S.receptions.push({id,date:S.date,creePar:S.role,photoEtiquette:null,expediteur:null,transporteur:null,fournisseurId:null,lecture:null,colisAbime:false,photoCarton:null,cmdId:null,echantillons:false,photosEchantillons:null,video:null,enregistrement:false,echColis:null});
  jl('Réception '+id,'Réception créée','','Date réception '+fmtDate(S.date),'26');
  S.screen='F';S.arg=id;toast(id+' créée');
};
A.fOuvrir=id=>{const r=rec(id);if(!r)return;if(!peutVoir(r.cmdId?'G':'F')){toast('Écran pas visible pour '+S.role);return;}S.screen=r.cmdId?'G':'F';S.arg=id;};
A.fListe=()=>{S.screen='F';S.arg=null;};
A.fPhotoEtiquette=(id,k)=>{
  const r=rec(id);if(!r||r.cmdId||r.echantillons)return;const ph=PHOTOS_ETIQ[k];S.ui.pick=null;
  const avant=r.photoEtiquette;r.photoEtiquette=ph.nom;
  jl('Réception '+id,avant?'Photo étiquette d\'expédition reprise':'Photo étiquette d\'expédition prise',avant||'',ph.nom,'27');
  if(ph.illisible){r.lecture='illisible';r.expediteur='';r.transporteur='';r.fournisseurId=null;jl('Réception '+id,'Lecture IA de l\'étiquette : illisible','','fournisseur inconnu','29','Automatique');return;}
  r.lecture='ok';r.expediteur=ph.exp;r.transporteur=ph.transp;
  const f=S.fournisseurs.find(x=>(x.expediteurs||[]).includes(ph.exp));r.fournisseurId=f?f.id:null;
  jl('Réception '+id,'Lecture IA de l\'étiquette : Expéditeur, Transporteur','',`${ph.exp} · ${ph.transp} · ${f?f.nom:'fournisseur inconnu'}`,'29','Automatique');
};
A.fAbime=(id,val)=>{const r=rec(id);if(!r||r.cmdId||r.echantillons)return;r.colisAbime=!!val;if(!r.colisAbime)r.photoCarton=null;jl('Réception '+id,'Colis abîmé',r.colisAbime?'non':'oui',r.colisAbime?'oui':'non','28');};
A.fPhotoCarton=id=>{const r=rec(id);if(!r)return;S.ui.pick=null;r.photoCarton=`carton_${id}.jpg`;jl('Réception '+id,'Photo du carton prise','',r.photoCarton,'28');};
A.fRelierOuvrir=id=>{const r=rec(id);if(!r)return;S.ui.relier={recId:id,fournId:r.fournisseurId,cmdChoisie:null};S.screen='E';S.arg=null;};
A.relierFourn=fid=>{if(S.ui.relier){S.ui.relier.fournId=fid||null;S.ui.relier.cmdChoisie=null;}};
A.relierChoisir=cmdId=>{if(S.ui.relier)S.ui.relier.cmdChoisie=cmdId;};
A.relierRetour=()=>{const id=S.ui.relier?S.ui.relier.recId:null;S.ui.relier=null;S.screen='F';S.arg=id;};
A.relier=()=>{
  const u=S.ui.relier;if(!u||!u.cmdChoisie)return;const r=rec(u.recId);const c=cmd(u.cmdChoisie);if(!r||!c)return;if(!r.video){toast('Vidéo d\'ouverture d\'abord');return;}
  r.cmdId=c.id;r.fournisseurId=c.fournisseurId;
  jl('Réception '+r.id,'Reliée à la commande','',c.id+(r.transporteur?' · Transporteur '+r.transporteur:''),'31');
  const f=fournisseur(c.fournisseurId);
  if(f&&r.expediteur&&!(f.expediteurs||[]).includes(r.expediteur)){f.expediteurs=(f.expediteurs||[]).concat(r.expediteur);jl('Fournisseur '+f.nom,'Expéditeur ajouté à la fiche','',r.expediteur,'29','Automatique');}
  const avant=c.statut;
  if(avant!=='Réception en cours'){c.statut='Réception en cours';jl('Commande '+c.id,'Statut commande',avant,'Réception en cours','31','Automatique');}
  if(!c.dateReception)c.dateReception=r.date;
  lignesDe(c.id).forEach(l=>{if(colisAttendu(l)){l.presence=null;jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Ligne colis attendu : à cocher de nouveau','colis attendu','','31','Automatique');}});
  fermerTaches(c.id,['colis'],'Réception reliée');
  const nv=lignesDe(c.id).filter(l=>l.nouveau==='oui'&&!l.pretAProduire);
  if(nv.length&&avant!=='Réception en cours'){
    slack({col:'31',canal:'#reception',mention:'@Lukasz',titre:'Nouveau produit reçu',lignes:[`N° commande : ${c.id}`,`N° réception : ${r.id}`,`Fournisseur : ${fournNom(c)}`,'Lignes, une par produit :',...nv.map(l=>`  ${l.refFournisseur} · ${l.batch||''}`),'Fiche commande : [lien]'],cmdId:c.id}); /* info seule, pas de tâche (règle du 21/09) */
  }
  S.ui.relier=null;S.screen='G';S.arg=r.id;
  toast(r.id+' reliée à '+c.id+' : Réception en cours');
};
A.fAucune=id=>{const r=rec(id);if(!r||r.cmdId||r.echantillons||!r.video)return;r.echantillons=true;jl('Réception '+id,'Aucune commande : réception marquée Échantillons','','Échantillons','32');S.ui.relier=null;S.screen='F';S.arg=id;};
A.fEchNombre=(id,val)=>{const r=rec(id);if(!r||r.photosEchantillons)return;const avant=r.echNombre;r.echNombre=val;jl('Réception '+id,'Nombre d\'échantillons',avant||'',val,'32');};
A.fPhotosEch=id=>{
  const r=rec(id);if(!r||!r.echantillons)return;S.ui.pick=null;r.photosEchantillons=`echantillons_${id}.jpg`;
  jl('Réception '+id,'Photos échantillons prises','',r.photosEchantillons,'32');
  pushTache({id:uid(),pour:'LUMECAV',titre:`Évaluer les échantillons · ${id}`,type:'ech_eval',cmdId:null,lien:{screen:'U',arg:id},date:S.date,heure:hhmm(),ouverte:true});
  const f=r.fournisseurId?fournisseur(r.fournisseurId):null;
  slack({col:'32',canal:'#reception',mention:'@Lukasz',titre:'Colis sans commande (échantillons)',lignes:[`N° réception : ${id}`,`Expéditeur : ${r.expediteur||'(non lu)'}, Fournisseur : ${f?f.nom:'inconnu'}`,`Date réception : ${fmtDate(r.date)}`,`Photos échantillons : ${r.photosEchantillons}`],pour:'Lukasz',tacheTitre:`Colis sans commande (échantillons) ${f?f.nom+' · ':''}${id}`,tacheType:'ech_sans_cmd',cmdId:null,lien:{screen:'F',arg:id}});
  toast('Échantillons : tâche dans le Mon poste de Lukasz');
};
/* G · Réception de commande */
A.gVideoStart=id=>{const r=rec(id);if(!r||r.video)return;if(r.cmdId){const c=cmd(r.cmdId);if(c.statut!=='Réception en cours')return;}r.enregistrement=true;};
A.gVideoStop=id=>{const r=rec(id);if(!r||!r.enregistrement)return;r.enregistrement=false;r.video=`video_${id}.mp4`;jl('Réception '+id,'Vidéo d\'ouverture enregistrée','',r.video,'33');if(r.cmdId)jl('Commande '+r.cmdId,'Vidéo d\'ouverture enregistrée ('+id+')','',r.video,'33','Automatique');};
A.gPresence=(ligneId,val)=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire)return;const c=cmd(l.cmdId);const rr=S.screen==='G'?rec(S.arg):null;if(rr&&!echOK(rr))return;
  if(l.presence===val)return;const avant=l.presence;l.presence=val;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Présent / absent',avant||'',val,'35');
  if(val==='absent'){
    const r=S.receptions.filter(x=>x.cmdId===c.id).pop();
    slack({col:'36',canal:'#reception',mention:'@Lukasz',titre:'Produit absent, un autre colis est attendu',lignes:[`N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,`Colis abîmé : ${r&&r.colisAbime?'oui':'non'}`,'Fiche commande : [lien]'],pour:'Lukasz',tacheTitre:`Produit absent ${l.refFournisseur} · ${c.id}`,tacheType:'absent',cmdId:c.id,lien:{screen:'C',arg:c.id},ligneId:l.id});
    toast(l.refFournisseur+' : colis attendu, tâche dans le Mon poste de Lukasz');
  }else{
    S.taches.forEach(t=>{if(t.ouverte&&t.type==='absent'&&t.ligneId===l.id){t.ouverte=false;t.retireeLe=S.date;t.raison='Produit présent dans un colis suivant';jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',t.raison,'','Automatique');}});
  }
};
function analyseFaite(l){return l.analyse==='Manquante'||(l.analyse==='Reçue OK'&&!!l.analyseFichier);}
A.gControler=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.presence!=='présent'||l.pretAProduire||!analyseFaite(l))return;const rr=S.screen==='G'?rec(S.arg):recDeH();if(rr&&!echOK(rr))return;if(S.screen==='G')S.ui.hRec=S.arg;S.screen='H';S.arg=ligneId;};
/* H · Contrôle qualité */
function recDeH(){return S.ui.hRec?rec(S.ui.hRec):null;}
A.hRetour=()=>{const r=recDeH();if(r){S.screen='G';S.arg=r.id;}else{S.screen='G';S.arg=null;}};
A.hCommentaire=(ligneId,val)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;const avant=l.commentaire||'';if(avant===val)return;l.commentaire=val;jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Commentaire',avant,val,'17');};
function hEnEdition(ligneId,n){return !!(S.ui.hEdit&&S.ui.hEdit.ligneId===ligneId&&S.ui.hEdit.n===n);}
A.hEdit=(ligneId,n)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire)return;S.ui.hEdit={ligneId,n};if(n===2&&l.checklist){S.ui.hRep=S.ui.hRep||{};S.ui.hRep[ligneId]=Object.assign({},l.checklist);}if(n===3&&l.sachetsDiff){S.ui.hSach=S.ui.hSach||{};S.ui.hSach[ligneId]=l.sachetsDiff;}};
A.hEditAnnuler=ligneId=>{S.ui.hEdit=null;if(S.ui.hRep)delete S.ui.hRep[ligneId];if(S.ui.hSach)delete S.ui.hSach[ligneId];};
A.hPesee=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire)return;const c=cmd(l.cmdId);const r=recDeH();
  const v=Number((document.getElementById('hQte')||{value:''}).value);if(!v)return;
  const avant=l.quantiteRecue;const corr=hEnEdition(ligneId,1);S.ui.hEdit=null;
  if(corr){l.quantiteRecue=v;jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Quantité reçue (kg) corrigée',kg(avant),kg(v),l.nouveau==='oui'?'53':'40');}
  else if(avant!=null&&r&&l.peseeRecId&&l.peseeRecId!==r.id){l.quantiteRecue=Math.round((Number(avant)+v)*1000)/1000;jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Quantité reçue (kg), pesée additionnée (2e colis)',kg(avant),kg(l.quantiteRecue),'40');}
  else{l.quantiteRecue=v;jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Quantité reçue (kg)',avant==null?'':kg(avant),kg(v),l.nouveau==='oui'?'53':'40');}
  l.peseeRecId=r?r.id:null;l.dateReception=r?r.date:S.date;
  l.quantiteManquante=Math.round((Number(l.quantite)-Number(l.quantiteRecue))*1000)/1000;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Quantité manquante (kg)','',kg(l.quantiteManquante),l.nouveau==='oui'?'54':'41','Automatique');
  S.ui.scrollTo='etape2';
  if(l.quantiteManquante<0){
    slack({col:l.nouveau==='oui'?'55':'42',canal:'#reception',mention:'@Lukasz',titre:'Quantité en plus',lignes:[`N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,`Commandé : ${kg(l.quantite)}`,`Reçu : ${kg(l.quantiteRecue)}`,`En plus : ${kg(-l.quantiteManquante)}`,`Colis abîmé : ${r&&r.colisAbime?'oui':'non'}`,'Fiche commande : [lien]'],pour:'Lukasz',tacheTitre:`Quantité en plus ${l.refFournisseur} · ${c.id}`,tacheType:'qte_plus',cmdId:c.id,lien:{screen:'C',arg:c.id},ligneId:l.id});
    toast('Pesée enregistrée, quantité en plus : tâche dans le Mon poste de Lukasz');
  }else toast('Pesée enregistrée');
};
A.hRep=(ligneId,k,val)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||(l.checklist&&!hEnEdition(ligneId,2))||l.pretAProduire)return;S.ui.hRep=S.ui.hRep||{};S.ui.hRep[ligneId]=S.ui.hRep[ligneId]||{};S.ui.hRep[ligneId][k]=val;};
A.hChecklist=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||(l.checklist&&!hEnEdition(ligneId,2))||l.pretAProduire)return;const rep=(S.ui.hRep||{})[ligneId]||{};
  if(!questions(l).every(q=>rep[q[0]]))return;
  const corr=!!l.checklist;S.ui.hEdit=null;
  l.checklist=Object.assign({},rep);delete S.ui.hRep[ligneId];
  if(corr){const mauvaises=questions(l).filter(q=>l.checklist[q[0]]!==q[3]).map(q=>q[1]);jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Checklist qualité corrigée','',mauvaises.length?'à revoir : '+mauvaises.join(', '):'tout OK',l.nouveau==='oui'?'56':'43');toast('Checklist corrigée');return;}
  S.ui.scrollTo='etape3';
  const mauvaises=questions(l).filter(q=>l.checklist[q[0]]!==q[3]).map(q=>q[1]);
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Checklist qualité enregistrée ('+questions(l).length+' questions)','',mauvaises.length?'à revoir : '+mauvaises.join(', '):'tout OK',l.nouveau==='oui'?'56':'43');
  toast('Checklist enregistrée');
};
A.hSachetsChoix=(ligneId,val)=>{S.ui.hSach=S.ui.hSach||{};S.ui.hSach[ligneId]=val;};
A.hSachets=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||(l.sachetsDiff&&!hEnEdition(ligneId,3))||l.pretAProduire)return;const v=(S.ui.hSach||{})[ligneId];if(!v)return;
  const com=(document.getElementById('hSachCom')||{value:''}).value.trim();
  if(v==='oui'&&!com){toast('Commentaire obligatoire');return;}
  const corr=!!l.sachetsDiff;const avant=l.sachetsDiff?l.sachetsDiff+(l.sachetsCom?' · '+l.sachetsCom:''):'';S.ui.hEdit=null;
  l.sachetsDiff=v;l.sachetsCom=com;delete S.ui.hSach[ligneId];
  if(corr){jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Différence entre sachets fournisseur corrigée',avant,v+(com?' · '+com:''),l.nouveau==='oui'?'57':'44');toast('Corrigé');return;}
  S.ui.scrollTo='etape4';
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Différence entre sachets fournisseur','',v+(com?' · '+com:''),l.nouveau==='oui'?'57':'44');
  toast('Enregistré');
};
A.hPhoto=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire)return;S.ui.pick=null;l.photoProduit=`produit_${l.batch||l.refFournisseur}.jpg`;S.ui.scrollTo=l.nouveau==='oui'?'etape5':'etape4';jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Photo produit ouvert prise','',l.photoProduit,l.nouveau==='oui'?'58':'45');};
function echOK(r){return !!(r&&r.echColis&&(!r.echColis.oui||(r.echColis.photo&&Number(r.echColis.nombre)>0)));}
A.hTerminer=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.nouveau==='oui'||etapeH(l)!==4||!l.photoProduit)return;
  l.controleLe=S.date;verdict(l,recDeH());
  S.screen='H';S.arg=l.id;S.ui.scrollTo='suite';
  toast(l.refFournisseur+' : '+l.pretAProduire);
};
A.hCaracs=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.caracteristiques||l.pretAProduire)return;
  const v={};let ok=true;CARACS.forEach(([k])=>{const el=document.getElementById('hc_'+k);v[k]=el?el.value.trim():'';if(!v[k])ok=false;});
  if(!ok){toast('Les 5 champs sont obligatoires');return;}
  l.caracteristiques=v;l.ficheProduit={statut:'Caractéristiques saisies'};
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Caractéristiques enregistrées, fiche produit créée','',CARACS.map(([k,lab])=>lab+' : '+v[k]).join(' · '),'59');
  S.ui.oPour=l.id;S.screen='O';S.arg=null;
};
/* O · Noms proposés */
A.oAjouterOuvrir=()=>{S.ui.oAjout=true;};
A.oAjouterFermer=()=>{S.ui.oAjout=false;};
A.oAjouter=()=>{
  const nom=(document.getElementById('oNom')||{value:''}).value.trim();const origine=(document.getElementById('oOrigine')||{value:''}).value;
  if(!nom){toast('Nom obligatoire');return;}
  S.noms.push({id:'n'+uid(),nom,origine,ajoutePar:S.role,date:S.date,batch:null});S.ui.oAjout=false;
  jl('Noms proposés','Nom ajouté','',nom+' ('+origine+')','60');
};
A.oRetirer=id=>{const n=S.noms.find(x=>x.id===id);if(!n||n.batch)return;S.noms=S.noms.filter(x=>x.id!==id);jl('Noms proposés','Nom retiré',n.nom,'','60');};
A.oChoisir=(ligneId,nomId)=>{
  const l=S.lignes.find(x=>x.id===ligneId);const n=S.noms.find(x=>x.id===nomId);if(!l||!n||n.batch||l.nomPropose)return;
  n.batch=l.batch;l.nomPropose={nom:n.nom,origine:n.origine};
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Nom proposé','',n.nom+' ('+n.origine+')','61');
  S.ui.oPour=null;S.screen='H';S.arg=l.id;S.ui.scrollTo='etape6';
};
A.oProposer=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.nomPropose)return;
  const nom=(document.getElementById('oAutre')||{value:''}).value.trim();if(!nom){toast('Nom obligatoire');return;}
  S.noms.push({id:'n'+uid(),nom,origine:'proposé par LUMECAV',ajoutePar:S.role,date:S.date,batch:l.batch});
  l.nomPropose={nom,origine:'proposé par LUMECAV'};
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Nom proposé (saisi par LUMECAV)','',nom,'61');
  S.ui.oPour=null;S.screen='H';S.arg=l.id;S.ui.scrollTo='etape6';
};
A.hProposerNom=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||etapeH(l)!==6)return;const c=cmd(l.cmdId);
  l.nomProposeDate=S.date;l.controleLe=S.date;l.ficheProduit={statut:'Caractéristiques remplies',thread:`#produits · ${l.nomPropose.nom}`};
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Nom proposé à Lukasz','',l.nomPropose.nom+' · '+fmtDate(S.date),'62');
  jl('Fiche produit '+(l.batch||''),'Statut fiche produit','','Caractéristiques remplies, thread Slack produit créé','63','Automatique');
  const carac=CARACS.map(([k,lab])=>lab.toLowerCase()+' : '+l.caracteristiques[k]).join(', ');
  slack({col:'63',canal:'#produits',mention:'@Lukasz @Gauthier',titre:'Nouveau produit',lignes:[`N° commande : ${c.id}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,`Caractéristiques : ${carac}`,`Nom proposé : ${l.nomPropose.nom} (${l.nomPropose.origine})`,`Photo produit ouvert : ${l.photoProduit}`,'Gauthier : choisir le nom. Lukasz en copie'],cmdId:c.id,ligneId:l.id}); /* tâche pour Gauthier seul, poussée ci-dessous (règle du 21/09) */
  pushTache({id:uid(),pour:'Gauthier',titre:`Nouveau produit, choisir le nom ${l.refFournisseur} · ${c.id}`,type:'nom',cmdId:c.id,ligneId:l.id,lien:{screen:'O'},date:S.date,heure:hhmm(),ouverte:true});
  verdict(l,recDeH());
  S.screen='H';S.arg=l.id;S.ui.scrollTo='suite';
  toast(l.refFournisseur+' : '+l.pretAProduire+', nom proposé, tâches dans le Mon poste de Lukasz et Gauthier');
};
A.hGrammageEdit=ligneId=>{S.ui.gramEdit=ligneId;};
A.hGrammage=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire!=='Prêt à produire'||l.etiquettesImprimees)return;
  const v=Number((document.getElementById('hGram')||{value:''}).value);if(!v)return;
  const avant=l.grammage;l.grammage=v;S.ui.gramEdit=null;
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Grammage sachet modifié',grammageTxt(avant),grammageTxt(v)+' · '+sachetsTxt(l),l.nouveau==='oui'?'68':'49');
};
A.gEch=(recId,val)=>{const r=rec(recId);if(!r)return;const oui=val==='oui';if(r.echColis&&r.echColis.oui===oui)return;r.echColis={oui,nombre:'',photo:null};jl('Commande '+r.cmdId,'Échantillons dans le colis ('+recId+')','',oui?'oui':'non','37');};
A.gEchNombre=(recId,val)=>{const r=rec(recId);if(!r||!r.echColis)return;const avant=r.echColis.nombre;r.echColis.nombre=val;jl('Commande '+r.cmdId,'Nombre d\'échantillons ('+recId+')',avant,val,'37');};
A.gEchPhoto=recId=>{
  const r=rec(recId);if(!r||!r.echColis||!r.echColis.oui||!(Number(r.echColis.nombre)>0)||r.echColis.photo)return;S.ui.pick=null;const c=cmd(r.cmdId);
  r.echColis.photo=`echantillons_${recId}.jpg`;
  pushTache({id:uid(),pour:'LUMECAV',titre:`Évaluer les échantillons ${fournNom(c)} · ${recId}`,type:'ech_eval',cmdId:c.id,lien:{screen:'U',arg:c.id},date:S.date,heure:hhmm(),ouverte:true});jl('Commande '+c.id,'Photos échantillons prises ('+recId+')','',r.echColis.photo,'37');
  slack({col:'37',canal:'#reception',mention:'@Lukasz',titre:'Échantillons dans le colis',lignes:[`N° commande : ${c.id}`,`N° réception : ${recId}`,`Fournisseur : ${fournNom(c)}`,`Nombre d'échantillons : ${r.echColis.nombre||'(à saisir)'}`,`Photos échantillons : ${r.echColis.photo}`,'Fiche commande : [lien]'],pour:'Lukasz',tacheTitre:`Échantillons dans le colis ${fournNom(c)} · ${c.id}`,tacheType:'ech_colis',cmdId:c.id,lien:{screen:'C',arg:c.id}});
  toast('Échantillons : tâche dans le Mon poste de Lukasz');
};
A.gAnalyse=(ligneId,val)=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;const c=cmd(l.cmdId);
  if(l.analyse===val)return;const avant=l.analyse;l.analyse=val;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Analyse Fournisseur OK ?',avant||'',val,'38');
  if(val==='Manquante'){
    slack({col:'38',canal:'#achats',mention:'@Karol',titre:'Analyse manquante',lignes:[`N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,'À demander au fournisseur','Fiche commande : [lien]'],pour:'Karol',tacheTitre:`Analyse manquante ${l.refFournisseur} · ${c.id}`,tacheType:'analyse',cmdId:c.id,lien:{screen:'C',arg:c.id},ligneId:l.id});
    toast('Analyse manquante : tâche dans le Mon poste de Karol');
  }else{
    S.taches.forEach(t=>{if(t.ouverte&&t.type==='analyse'&&t.ligneId===l.id){t.ouverte=false;t.retireeLe=S.date;t.raison='Analyse reçue';jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',t.raison,'','Automatique');}});
  }
};
A.gAnalyseFichier=(ligneId,k)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.analyse!=='Reçue OK')return;S.ui.pick=null;const avant=l.analyseFichier;l.analyseFichier=`analyse_${l.refFournisseur.replace(/\s+/g,'')}.${k==='p'?'jpg':'pdf'}`;jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,avant?'Analyse fournisseur (fichier) remplacée':'Analyse fournisseur (fichier) chargée',avant||'',l.analyseFichier,'39');};
A.cPasRecu=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!colisAttendu(l))return;const c=cmd(l.cmdId);
  l.pretAProduire='Pas reçu';jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Prêt à produire ?','','Pas reçu','35');
  S.taches.forEach(t=>{if(t.ouverte&&t.type==='absent'&&t.ligneId===l.id){t.ouverte=false;t.retireeLe=S.date;t.raison='Pas reçu';jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',t.raison,'','Automatique');}});
  verifierCloture(c);
  toast(l.refFournisseur+' : Pas reçu'+(c.statut==='Clôturée'?'. Commande Clôturée':''));
};
/* I · Litiges */
A.iCom=(ligneId,val)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;S.ui.iCom=S.ui.iCom||{};S.ui.iCom[ligneId]=val;};
A.iTrancher=(ligneId,decision)=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!['Litige','Problème fournisseur'].includes(l.pretAProduire))return;const c=cmd(l.cmdId);
  const com=(document.getElementById('iCom_'+ligneId)||{value:(S.ui.iCom||{})[ligneId]||''}).value.trim();
  if(decision!=='Prêt à produire'&&!com){toast('Commentaire obligatoire');return;}
  const avant=l.pretAProduire;l.pretAProduire=decision;l.commentaireLukasz=com;l.litigeTrancheLe=S.date;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Litige tranché',avant,decision+(com?' · '+com:''),l.nouveau==='oui'?'67':'48');
  if(decision==='Prêt à produire'){l.grammage=l.grammage||GRAMMAGE[l.categorie]||250;jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Grammage sachet','',grammageTxt(l.grammage)+' · '+sachetsTxt(l),l.nouveau==='oui'?'68':'49','Automatique');}
  S.taches.forEach(t=>{if(t.ouverte&&t.type==='litige'&&t.ligneId===l.id){t.ouverte=false;t.retireeLe=S.date;t.raison='Litige tranché';jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',t.raison,'','Automatique');}});
  const lignes=[`N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,`Décision : ${decision}`,`Commentaire : ${com||'(vide)'}`,'Fiche commande : [lien]'];
  const retour=decision==='Retour fournisseur';
  slack({col:l.nouveau==='oui'?'67':'48',canal:'#reception',mention:retour?'@LUMECAV @Karol':'@LUMECAV',titre:'Litige tranché',lignes,pour:'LUMECAV',tacheTitre:`Litige tranché ${decision} ${l.refFournisseur} · ${c.id}`,tacheType:'litige_tranche',cmdId:c.id,lien:{screen:'G'},ligneId:l.id,pour2:retour?'Karol':null});
  if(S.ui.iCom)delete S.ui.iCom[ligneId];
  verifierCloture(c);
  toast(l.refFournisseur+' : '+decision+', tâches dans le Mon poste de LUMECAV et Karol');
};
/* J · Étiquettes */
A.jOuvrir=ligneId=>{if(!peutVoir('J')){toast('Écran pas visible pour '+S.role);return;}S.ui.jRetourG=S.screen==='G'?S.arg:(S.screen==='H'?S.ui.hRec:null);S.screen='J';S.arg=ligneId;};
A.jImprimer=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.pretAProduire!=='Prêt à produire'||l.etiquettesImprimees)return;const c=cmd(l.cmdId);
  const sc=sachets(l);if(!sc)return;const N=sc.n+(sc.reste?1:0);
  const sansRef=l.nouveau==='oui'&&(!l.refCbdoo||l.refCbdoo==='Nom à proposer');
  for(let i=1;i<=N;i++){const poids=i<=sc.n?l.grammage:sc.reste;const sa={id:`${l.batch}-${i}`,ligneId:l.id,batch:l.batch,n:i,N,poids,refCbdoo:sansRef?null:l.refCbdoo,qr:`QR-${l.batch}-${i}`,imprimeLe:S.date,reimpressions:0,lieu:'Au box',emplacement:null,planId:null};S.sachets.push(sa);mvt({refCbdoo:sansRef?('Batch '+l.batch):l.refCbdoo,batch:l.batch,sachetId:sa.id,type:'entrée box',lieu:'box',grammes:poids,qui:'Automatique',col:'96'});}
  if(!l.repartition){const nl=Math.min(2,N);l.repartition={local:nl,box:N-nl,par:'Automatique',quand:S.date};}
  l.etiquettesImprimees=S.date;l.etiquettesSansRef=sansRef;if(sansRef)l.cartonDeCote=true;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,`Étiquettes imprimées, ${N} Sachet créés (Au box)`,'',sansRef?'sans Réf. CBDOO, Batch mis de côté dans un carton':`avec Réf. CBDOO ${l.refCbdoo}`,sansRef?'69':'50');
  if(sansRef)jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Batch mis de côté, en attente de la Réf. CBDOO','','carton de côté','72');
  toast(`${N} étiquettes imprimées`+(sansRef?', sans Réf. CBDOO':''));
  if(S.ui.jRetourG){S.screen='G';S.arg=S.ui.jRetourG;S.ui.jRetourG=null;}
};
A.jSachetsEtiquetes=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.etiquettesImprimees||l.sachetsEtiquetes)return;l.sachetsEtiquetes=S.date;jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Tous les sachets étiquetés','',sachetsTxt(l),l.nouveau==='oui'?'69':'51');toast('Étiquetage confirmé');};
A.jAttendreNom=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||l.etiquettesImprimees||l.attendNom||l.nouveau!=='oui')return;const c=cmd(l.cmdId);l.attendNom=S.date;
  jl('Commande '+c.id+' · ligne '+l.refFournisseur,'LUMECAV attend le nom pour imprimer les étiquettes','','en attente du nom','69');
  slack({col:'69',canal:'#produits',mention:'@Gauthier @Lukasz',titre:'LUMECAV attend le nom pour imprimer',lignes:[`N° commande : ${c.id}`,`Réf. Fournisseur : ${l.refFournisseur} · Batch ${l.batch||''}`,`Nom proposé : ${l.nomPropose?l.nomPropose.nom:'(aucun)'}`,'Valider le nom sur la fiche produit : LUMECAV imprime avec la Réf. CBDOO, rien à recoller','Fiche produit : [lien]'],cmdId:c.id,ligneId:l.id});
  toast('CBDOO prévenu, les étiquettes attendent le nom');};
A.jReimprimer=sachetId=>{const sa=S.sachets.find(x=>x.id===sachetId);if(!sa)return;sa.reimpressions=(sa.reimpressions||0)+1;const l=S.lignes.find(x=>x.id===sa.ligneId);jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Étiquette réimprimée (abîmée)','',`Sachet ${sa.n}/${sa.N}, même QR code`,'50');toast('Étiquette '+sa.n+'/'+sa.N+' réimprimée');};
A.jReimprimerRef=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.etiquettesSansRef||!l.refCbdoo||l.refCbdoo==='Nom à proposer'||l.etiquettesRecoller)return;
  S.sachets.filter(x=>x.ligneId===l.id).forEach(x=>{x.refCbdoo=l.refCbdoo;x.reimprimeLe=S.date;});
  S.mouvements.filter(m=>m.batch===l.batch&&m.refCbdoo==='Batch '+l.batch).forEach(m=>{m.refCbdoo=l.refCbdoo;});
  l.etiquettesRecoller=true;
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Étiquettes réimprimées avec la Réf. CBDOO, mêmes Sachet, même QR code','',l.refCbdoo+' · étiquettes à recoller','75');
  pushTache({id:uid(),pour:'LUMECAV',titre:`Recoller les étiquettes ${l.refCbdoo} · Batch ${l.batch}`,type:'recoller',cmdId:l.cmdId,ligneId:l.id,lien:{screen:'J',arg:l.id},date:S.date,heure:hhmm(),ouverte:true});
  toast('Étiquettes réimprimées avec la Réf. CBDOO, à recoller');
};
/* K · Fiches produit */
A.kOuvrir=ligneId=>{if(!peutVoir('K')){toast('Écran pas visible pour '+S.role);return;}S.screen='K';S.arg=ligneId;};
A.kRef=(ligneId,val)=>{S.ui.kRef=S.ui.kRef||{};S.ui.kRef[ligneId]=val;};
A.kNomValide=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Caractéristiques remplies')return;
  const ref=((document.getElementById('kRef')||{value:(S.ui.kRef||{})[ligneId]||''}).value||'').trim().toUpperCase();
  if(!ref){toast('Réf. CBDOO obligatoire');return;}
  const recycle=(l.nomPropose&&/recycl/i.test(l.nomPropose.origine));
  const existe=S.lignes.some(x=>x.id!==l.id&&x.refCbdoo===ref)||refsStock().includes(ref);
  if(existe&&!recycle){S.ui.kErreur='Nouveau nom déjà utilisé comme Réf. CBDOO : refusé';toast(S.ui.kErreur);return;}
  S.ui.kErreur=null;const avant=l.refCbdoo;l.refCbdoo=ref;
  jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Réf. CBDOO écrite sur le Batch',avant||'',ref,'74');
  statutFiche(l,'Nom validé','74');
  fermerTachesLigne(l.id,['nom'],'Nom validé');
  threadMsg(l,'Nom validé : '+ref+'. Gauthier, fiche à rédiger','Gauthier',`Fiche à rédiger ${ref}`,'fiche','74');
  verifierCloture(cmd(l.cmdId));
  toast(ref+' : Nom validé, tâche dans le Mon poste de Gauthier');
};
A.kLien=(ligneId,val)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit)return;S.ui.kLien=S.ui.kLien||{};S.ui.kLien[ligneId]=val;};
A.kLienEdit=ligneId=>{S.ui.kLienEdit=ligneId;};
A.kLienCorriger=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||!l.ficheProduit.lienWP)return;const lien=((document.getElementById('kLienCorr')||{value:''}).value||'').trim();const id=idWooDepuisLien(lien);if(!lien||!id){toast('Aucun produit WooCommerce trouvé pour ce lien');return;}const avant=l.ficheProduit.lienWP+' · '+l.ficheProduit.idWoo;l.ficheProduit.lienWP=lien;l.ficheProduit.idWoo=id;S.ui.kLienEdit=null;jl('Fiche produit '+l.refCbdoo,'Lien fiche WordPress corrigé',avant,lien+' · '+id,'84');};
A.kFicheRedigee=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Nom validé')return;
  const lien=((document.getElementById('kLien')||{value:(S.ui.kLien||{})[ligneId]||''}).value||'').trim();const id=idWooDepuisLien(lien);
  if(!lien||!id){toast('Aucun produit WooCommerce trouvé pour ce lien');return;}
  l.ficheProduit.lienWP=lien;l.ficheProduit.idWoo=id;
  jl('Fiche produit '+l.refCbdoo,'Lien fiche WordPress et ID produit WooCommerce','',lien+' · '+id,'84');
  statutFiche(l,'Fiche rédigée','84');
  fermerTachesLigne(l.id,['fiche','relance_fiche'],'Fiche rédigée');
  threadMsg(l,'Fiche rédigée. Karol, photos à mettre','Karol',`Photos à mettre ${l.refCbdoo}`,'photos','84');
  const points=/brouillon/i.test(lien)?['orthographe : 2 fautes','allégation santé : « apaise »']:[];
  l.ficheProduit.verifIA={points,date:S.date};
  jl('Fiche produit '+l.refCbdoo,'Vérification IA de la description','',points.length?points.join(', '):'OK','85','Automatique');
  if(points.length)threadMsg(l,'Vérification IA : '+points.join(', ')+'. Gauthier, à corriger','Gauthier',`Description à corriger ${l.refCbdoo}`,'verif','85');
  toast('Fiche rédigée, tâche dans le Mon poste de Karol'+(points.length?', points signalés par l\'IA':''));
};
A.kRelancerVerif=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||!l.ficheProduit.verifIA||!l.ficheProduit.verifIA.points.length)return;l.ficheProduit.verifIA={points:[],date:S.date,relance:true};jl('Fiche produit '+l.refCbdoo,'Vérification IA relancée','points signalés','OK','85','Automatique');fermerTachesLigne(l.id,['verif'],'Vérification relancée OK');toast('Vérification OK');};
A.kPhotosOK=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Fiche rédigée')return;
  statutFiche(l,'Photos OK','86');fermerTachesLigne(l.id,['photos','relance_fiche'],'Photos OK');
  l.ficheProduit.prix=prixDefaut(l);l.ficheProduit.prixEtat='à proposer';
  threadMsg(l,'Photos OK. Karol, prix et mise en ligne','Karol',`Prix et mise en ligne ${l.refCbdoo}`,'prix','86');
  toast('Photos OK, tâche dans le Mon poste de Karol');
};
A.kPrix=(ligneId,v,val)=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||!l.ficheProduit.prix)return;S.ui.kPrix=S.ui.kPrix||{};S.ui.kPrix[ligneId]=S.ui.kPrix[ligneId]||{};S.ui.kPrix[ligneId][v]=val;};
function prixSaisis(l){const o=Object.assign({},l.ficheProduit.prix);const e=(S.ui.kPrix||{})[l.id]||{};VARIATIONS.forEach(v=>{const el=document.getElementById('kp_'+v);const val=el?el.value:e[v];if(val!==undefined&&val!=='')o[v]=Number(val);});return o;}
A.kProposerPrix=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.prixEtat!=='à proposer')return;
  const o=prixSaisis(l);if(!VARIATIONS.every(v=>o[v]>0)){toast('Un prix par variation');return;}
  l.ficheProduit.prix=o;l.ficheProduit.prixEtat='proposé';l.ficheProduit.prixProposePar=S.role;if(S.ui.kPrix)delete S.ui.kPrix[ligneId];
  jl('Fiche produit '+l.refCbdoo,'Prix de vente proposés','',VARIATIONS.map(v=>v+' g : '+eur(o[v])).join(', '),'87');
  slack({col:'87',canal:'#achats',mention:'@Lukasz',titre:'Prix à valider',lignes:[`Réf. CBDOO : ${l.refCbdoo}`,`Batch : ${l.batch}, Catégorie de prix : ${l.categorie}, Prix d'achat / g : ${prixG(l.prix)}`,`Prix de vente proposés : ${VARIATIONS.map(v=>v+' g '+eur(o[v])).join(', ')}`,'Fiche produit : [lien]'],pour:'Lukasz',tacheTitre:`Prix à valider ${l.refCbdoo}`,tacheType:'prix_valider',cmdId:l.cmdId,lien:{screen:'K',arg:l.id},ligneId:l.id});
  toast('Prix proposés, tâche dans le Mon poste de Lukasz');
};
A.kValiderPrix=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.prixEtat!=='proposé')return;
  const o=prixSaisis(l);const avant=l.ficheProduit.prix;
  VARIATIONS.forEach(v=>{if(o[v]!==avant[v])jl('Fiche produit '+l.refCbdoo,'Prix de vente '+v+' g modifié par Lukasz',eur(avant[v]),eur(o[v]),'88');});
  l.ficheProduit.prix=o;l.ficheProduit.prixEtat='validé';l.ficheProduit.prixValidePar=S.role;l.ficheProduit.prixDate=S.date;if(S.ui.kPrix)delete S.ui.kPrix[ligneId];
  jl('Fiche produit '+l.refCbdoo,'Prix de vente validés','',VARIATIONS.map(v=>v+' g : '+eur(o[v])).join(', '),'88');
  fermerTachesLigne(l.id,['prix_valider'],'Prix validés');
  slack({col:'88',canal:'#achats',mention:'@Karol',titre:'Prix validés',lignes:[`Réf. CBDOO : ${l.refCbdoo}`,`Prix de vente validés : ${VARIATIONS.map(v=>v+' g '+eur(o[v])).join(', ')}`,'Karol, mets-les sur WordPress et mets le produit en ligne','Fiche produit : [lien]'],pour:'Karol',tacheTitre:`Prix validés, mise en ligne ${l.refCbdoo}`,tacheType:'prix_valides',cmdId:l.cmdId,lien:{screen:'K',arg:l.id},ligneId:l.id});
  toast('Prix validés, tâche dans le Mon poste de Karol');
};
A.kEnLigne=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='Photos OK'||l.ficheProduit.prixEtat!=='validé')return;
  statutFiche(l,'En ligne','89');fermerTachesLigne(l.id,['prix','prix_valides','relance_fiche'],'En ligne');verifierCloture(cmd(l.cmdId));
  threadMsg(l,'En ligne : '+l.ficheProduit.lienWP+'. Karol, carrousel','Karol',`Carrousel ${l.refCbdoo}`,'carrousel','89');
  toast('En ligne, tâche carrousel dans le Mon poste de Karol');
};
A.kTermine=ligneId=>{
  const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||l.ficheProduit.statut!=='En ligne')return;
  statutFiche(l,'Terminé','91');fermerTachesLigne(l.id,['carrousel','relance_fiche'],'Terminé');
  threadMsg(l,'Fiche close',null,null,null,'91');
  const points=/brouillon/i.test(l.ficheProduit.lienWP||'')?['prix 10 g différent des prix validés','produit absent du carrousel']:[];
  l.ficheProduit.controle2={points,date:S.date};
  jl('Fiche produit '+l.refCbdoo,'Second contrôle IA de la fiche','',points.length?points.join(', '):'OK','92','Automatique');
  if(points.length)threadMsg(l,'Second contrôle : '+points.join(', ')+'. Karol, à corriger','Karol',`Fiche à corriger ${l.refCbdoo}`,'controle2','92');
  toast('Terminé'+(points.length?', points signalés par le second contrôle':', second contrôle OK'));
};
A.kRelancerControle=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.ficheProduit||!l.ficheProduit.controle2||!l.ficheProduit.controle2.points.length)return;l.ficheProduit.controle2={points:[],date:S.date,relance:true};jl('Fiche produit '+l.refCbdoo,'Second contrôle relancé','points signalés','OK','92','Automatique');fermerTachesLigne(l.id,['controle2'],'Contrôle relancé OK');toast('Contrôle OK');};

/* L · Stock */
A.lOnglet=t=>{S.ui.lOnglet=t;S.arg=null;};
A.lRef=ref=>{S.arg='ref:'+ref;};
A.lBatch=ligneId=>{S.arg=ligneId;};
A.jOuvrirStock=ligneId=>{S.ui.jRetourG=null;S.ui.jRetourL=ligneId;S.screen='J';S.arg=ligneId;};
A.lEmplacement=(ref,val)=>{S.ui.lEmpl=S.ui.lEmpl||{};S.ui.lEmpl[ref]=val;};
A.lEmplacementEnregistrer=ref=>{const v=((document.getElementById('empl_'+ref)||{value:(S.ui.lEmpl||{})[ref]||''}).value||'').trim();if(!v)return;const avant=S.emplacements[ref]||'';S.emplacements[ref]=v;S.sachets.filter(x=>x.refCbdoo===ref&&x.lieu==='En stock local').forEach(x=>x.emplacement=v);jl('Stock '+ref,'Emplacement au local',avant,v,'94');};
A.lRepartitionEdit=ligneId=>{S.ui.repEdit=ligneId;};
A.lRepartition=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l||!l.repartition)return;const N=S.sachets.filter(x=>x.ligneId===l.id).length;const v=Number((document.getElementById('repLocal')||{value:''}).value);if(isNaN(v)||v<0||v>N)return;const avant=l.repartition.local;l.repartition={local:v,box:N-v,par:S.role,quand:S.date};S.ui.repEdit=null;jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Répartition local / box modifiée',avant+' au local',v+' au local, '+(N-v)+' au box','94');};
A.lScanner=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);S.ui.mMode='local';S.ui.mBatch=l?l.batch:null;S.screen='M';S.arg=null;};
A.lOptionCreee=ref=>{S.optionsSmallBud=S.optionsSmallBud||{};S.optionsSmallBud[ref]='créée';fermerTachesRef(ref,['option_sb'],'Option small bud créée');jl('Stock '+ref,'Option small bud créée sur la fiche produit','','','105');};
A.lSmallBudAjouter=ref=>{if(!S.listeSmallBud.includes(ref)){S.listeSmallBud.push(ref);jl('Stock '+ref,'Ajouté à la liste small bud','','','105');}};
A.lSmallBudPesee=ref=>{const v=Number((document.getElementById('sb_'+ref)||{value:''}).value);if(!v)return;const avant=S.smallBud[ref];S.smallBud[ref]={poids:v,date:S.date,qui:S.role};jl('Stock '+ref,'Small bud (g), pesée',avant?avant.poids+' g ('+fmtDate(avant.date)+')':'',v+' g','105');fermerTachesRef(ref,['smallbud'],'Pesée small bud enregistrée');toast('Pesée enregistrée');};
function fermerTachesRef(ref,types,raison){S.taches.forEach(t=>{if(t.ouverte&&t.ref===ref&&types.includes(t.type)){t.ouverte=false;t.retireeLe=S.date;t.raison=raison;jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',raison,'','Automatique');}});}
A.lPlanImprimer=()=>{const dep=aDeposer();const ram=aRamener();if(!dep.length&&!ram.length)return;const plan={id:'plan'+uid(),date:S.date,aDeposer:dep.map(x=>x.id),aRamener:ram.map(x=>x.ref)};S.plansBox.push(plan);dep.forEach(x=>x.planId=plan.id);jl('Stock','Plan du box imprimé','',`${dep.length} sachet(s) à déposer, ${ram.length} référence(s) à ramener`,'111');toast('Plan du box imprimé');};
A.lVenteSim=()=>{
  const prod=(document.getElementById('vProd')||{value:''}).value;const v=Number((document.getElementById('vVar')||{value:''}).value)||1;if(!prod)return;
  const num=String(31000+S.ventes.length+1);
  if(prod.startsWith('box:')){const b=S.boxProduits.find(x=>x.id===prod.slice(4));if(!b)return;compo(b).lignes.forEach(x=>{S.ventes.push({id:'v'+uid(),date:S.date,numSite:num,refCbdoo:x.refCbdoo,grammes:x.grammes,etat:'enregistrée',box:b.nom,seq:S.ventes.length+1});jl('Stock '+x.refCbdoo,'Vente site enregistrée (Box produit '+b.nom+')','',x.grammes+' g · commande '+num,'100','Automatique');apresVente(x.refCbdoo);});}
  else{const opt=(document.getElementById('vOpt')||{value:''}).value||null;S.ventes.push({id:'v'+uid(),date:S.date,numSite:num,refCbdoo:prod,grammes:v,etat:'enregistrée',option:opt||undefined,seq:S.ventes.length+1});jl('Stock '+prod,'Vente site enregistrée','',v+' g'+(opt?' (option small bud)':'')+' · commande '+num,'100','Automatique');if(!opt)apresVente(prod);}
};
A.lVenteAnnuler=id=>{const v=S.ventes.find(x=>x.id===id);if(!v||v.etat!=='enregistrée')return;v.etat='annulée';jl('Stock '+v.refCbdoo,'Vente annulée (site)',v.grammes+' g · commande '+v.numSite,'annulée','100','Automatique');};
function apresVente(ref){const lot=quantiteLot(ref);if(lot>0&&vendables(ref)<=lot*0.1&&!S.alertes10[ref]&&nonVides(ref).length>0){S.alertes10[ref]=S.date;jl('Stock '+ref,'Alerte 10 % du lot','',vendables(ref)+' g vendables sur '+lot+' g achetés','113','Automatique');slack({col:'113',canal:'#stock',mention:'@Karol @Lukasz',titre:'Fin de variété proche (10 %)',lignes:[`Réf. CBDOO : ${ref}`,`Vendables : ${vendables(ref)} g sur ${lot} g achetés`],pour:'Karol',pour2:'Lukasz',tacheTitre:`Réassort à prévoir ${ref}`,tacheType:'recommander',ref,lien:{screen:'L',arg:'ref:'+ref}});S.taches[S.taches.length-1].ref=ref;S.taches[S.taches.length-2].ref=ref;}
  if(vendables(ref)<=0&&nonVides(ref).length>0&&!enRupture(ref)&&S.ventes.some(v=>v.refCbdoo===ref))declencherRupture(ref,'grammes vendables à 0');}
function declencherRupture(ref,motif){
  if(enRupture(ref))return;S.ruptures[ref]={date:S.date,motif,coupee:null,retour:null};
  const l=dernierBatchRef(ref);const boxes=boxAvec(ref);
  jl('Stock '+ref,'Rupture de la variété','',motif,'114','Automatique');
  slack({col:'114',canal:'#stock',mention:'@Karol @Lukasz',titre:'Rupture de la variété',lignes:[`Réf. CBDOO : ${ref}`,`Dernier lot : Batch ${l?l.batch:''}`,`Box produit concernés : ${boxes.length?boxes.map(b=>b.nom).join(', '):'aucun'}`,'Karol, coupe la variété sur le site'],pour:'Karol',tacheTitre:`Couper ${ref} sur le site`,tacheType:'couper',ref,lien:{screen:'L',arg:'ref:'+ref}});
  S.taches[S.taches.length-1].ref=ref;
}

/* M · Scan */
A.mMode=m=>{S.ui.mMode=m;S.ui.mDernier=null;S.ui.mResultat=null;S.ui.mBatch=null;};
A.mScan=sachetId=>{
  const sa=S.sachets.find(x=>x.id===sachetId);if(!sa)return;S.ui.pick=null;const ref=sa.refCbdoo||('Batch '+sa.batch);
  if(S.ui.mMode==='local'){
    if(sa.lieu==='Vide'){S.ui.mResultat={sa,msg:'Sachet vide : refusé',refus:true};return;}
    if(sa.lieu==='En stock local'){S.ui.mResultat={sa,msg:'déjà au local',refus:true};return;}
    sa.lieu='En stock local';sa.emplacement=S.emplacements[ref]||null;
    mvt({refCbdoo:ref,batch:sa.batch,sachetId:sa.id,type:'sortie box',lieu:'box',grammes:sa.poids,col:'95'});mvt({refCbdoo:ref,batch:sa.batch,sachetId:sa.id,type:'entrée local',lieu:'local',grammes:sa.poids,col:'95'});
    jl('Sachet '+sa.id,'Scan au local : Au box vers En stock local','Au box','En stock local'+(sa.emplacement?' · '+sa.emplacement:''),'95');
    const max=MAX_LOCAL[categorieRef(ref)]||500;const avert=stockLocal(ref)>max;
    S.ui.mResultat={sa,msg:'passé En stock local',avert:avert?'plus de sachets au local que le maximum ('+max+' g)':null};
    if(S.aRecommander[ref]){delete S.aRecommander[ref];jl('Stock '+ref,'Retirée de la liste à recommander','','nouveau Batch scanné au local','108','Automatique');fermerTachesRef(ref,['recommander'],'Nouveau Batch scanné');}
    if(S.derniersSachets[ref]&&S.derniersSachets[ref].batch!==sa.batch){delete S.derniersSachets[ref];fermerTachesRef(ref,['reste'],'Nouveau lot scanné au local');jl('Stock '+ref,'Bandeau derniers sachets retiré','','nouveau lot','113','Automatique');}
    const ru=S.ruptures[ref];
    if(ru&&ru.coupee&&!ru.retour&&!ru.tacheRemise){ru.tacheRemise=S.date;slack({col:'116',canal:'#stock',mention:'@Karol',titre:'Retour en stock',lignes:[`Réf. CBDOO : ${ref}`,`Nouveau lot : Batch ${sa.batch}, ${stockLocal(ref)} g au local, ${stockBox(ref)} g au box`,'Karol, remets la variété en ligne'],pour:'Karol',tacheTitre:`Remettre ${ref} en ligne`,tacheType:'remettre',ref,lien:{screen:'L',arg:'ref:'+ref}});S.taches[S.taches.length-1].ref=ref;}
  }else{
    if(sa.lieu==='Au box'){S.ui.mResultat={sa,msg:'ce sachet est au box, passe par le retour du box',refus:true};return;}
    if(sa.lieu==='Vide'){S.ui.mResultat={sa,msg:'déjà vide',refus:true};return;}
    sa.lieu='Vide';sa.videLe=S.date;
    S.ui.mDernier={sachetId:sa.id};
    jl('Sachet '+sa.id,'Scan sachet vide','En stock local','Vide','102');
    const force=sa.refCbdoo?videsDepuisOui(ref).length>=4:false;
    S.ui.mResultat={sa,msg:'passé en Vide'};
    if(sa.refCbdoo&&!sa.special)S.ui.mQuestion={sachetId:sa.id,ref,force,reponse:null};
    else finDeSachet(sa,'Non');
  }
};
/* fin de sachet : Non = tout le fond passe dans le sachet neuf, Oui = small et trim pesées */
function finDeSachet(sa,reponse,small,trim){
  const ref=sa.refCbdoo||('Batch '+sa.batch);
  const groupe=videsDepuisOui(ref);
  if(reponse==='Non'){
    S.fins.push({id:uid(),sachetId:sa.id,ref,batch:sa.batch,date:S.date,qui:S.role,reponse:'Non'});
    jl('Sachet '+sa.id,'Fin de sachet : Non','','le fond passe dans le sachet suivant','102');
  }else{
    small=Number(small)||0;trim=Number(trim)||0;
    const poidsGroupe=groupe.reduce((t,x)=>t+x.poids,0);
    const attendu=Math.max(0,poidsGroupe-ventesDepuisOui(ref));
    const ecart=Math.round((attendu-(small+trim))*10)/10;
    const dernierOuiAvant=S.dernierOui[ref];
    groupe.forEach(x=>{x.fermeOui=S.date;});
    S.dernierOui[ref]={date:S.date,seq:S.ventes.length};
    mvt({refCbdoo:ref,batch:sa.batch,sachetId:sa.id,type:'sortie vide',lieu:'local',grammes:Math.max(0,poidsGroupe-small-trim),col:'102',commentaire:'fin de groupe, '+groupe.length+' sachet(s), Oui'});
    [['smallbud',small,'SB'],['trim',trim,'TRIM']].forEach(([type,g,suf])=>{
      if(!g)return;
      let sp=sachetSpecial(ref,type);
      if(!sp){sp={id:ref+'-'+suf,refCbdoo:ref,batch:null,n:1,N:1,poids:0,lieu:'En stock local',qr:'QR-'+ref+'-'+suf,special:type,creeLe:S.date};S.sachets.push(sp);jl('Sachet '+sp.id,'Sachet '+(type==='smallbud'?'small bud':'trim')+' créé pour '+ref,'','QR '+sp.qr,'105');}
      sp.poids=Math.round((sp.poids+g)*10)/10;
      mvt({refCbdoo:ref,batch:sa.batch,sachetId:sp.id,type:'entrée '+(type==='smallbud'?'small bud':'trim'),lieu:'local',grammes:g,col:'105',special:true});
    });
    S.fins.push({id:uid(),sachetId:sa.id,ref,batch:sa.batch,date:S.date,qui:S.role,reponse:'Oui',small,trim,attendu,ecart,sachets:groupe.length,dernierOuiAvant});
    jl('Sachet '+sa.id,'Fin de sachet : Oui','',`small ${small} g, trim ${trim} g, attendu ${attendu} g, écart ${ecart} g`,'105');
    if(small>0&&!optionSmallBud(ref)){slack({col:'105',canal:'#stock',mention:'@Lukasz',titre:'Option small bud à créer',lignes:[`Réf. CBDOO : ${ref}`,'Première small bud de fond de sachet pesée, la fiche produit n\'a pas encore l\'option small bud'],pour:'Lukasz',tacheTitre:`Créer l'option small bud sur ${ref}`,tacheType:'option_sb',ref,lien:{screen:'L',arg:'ref:'+ref}});S.taches[S.taches.length-1].ref=ref;S.optionsSmallBud=S.optionsSmallBud||{};S.optionsSmallBud[ref]='demandée';}
  }
  S.ui.mQuestion=null;
  alertesFinVariete(ref,sa);
}
function optionSmallBud(ref){return !!(S.optionsSmallBud&&S.optionsSmallBud[ref]);}
/* colonnes 113 à 114 : alerte à 10 % du lot, alerte à 2 sachets, rupture à zéro */
function alertesFinVariete(ref,sa){
  if(!sa.refCbdoo)return;
  const nv=nonVides(ref).length;
  const lot=quantiteLot(ref);
  if(lot>0&&vendables(ref)<=lot*0.1&&!S.alertes10[ref]){S.alertes10[ref]=S.date;jl('Stock '+ref,'Alerte 10 % du lot','',vendables(ref)+' g vendables sur '+lot+' g achetés','113','Automatique');slack({col:'113',canal:'#stock',mention:'@Karol @Lukasz',titre:'Fin de variété proche (10 %)',lignes:[`Réf. CBDOO : ${ref}`,`Vendables : ${vendables(ref)} g sur ${lot} g achetés`,`Sachets non vides : ${nv}`],pour:'Karol',pour2:'Lukasz',tacheTitre:`Réassort à prévoir ${ref}`,tacheType:'recommander',ref,lien:{screen:'L',arg:'ref:'+ref}});S.taches[S.taches.length-1].ref=ref;S.taches[S.taches.length-2].ref=ref;}
  if(nv<=2&&nv>0&&!S.derniersSachets[ref]){S.derniersSachets[ref]={date:S.date,batch:sa.batch};jl('Stock '+ref,'Derniers sachets','',nv+' sachet(s) non vide(s)','113','Automatique');if(!S.alertes10[ref]){S.alertes10[ref]=S.date;slack({col:'113',canal:'#stock',mention:'@Karol @Lukasz',titre:'Fin de variété proche (2 sachets)',lignes:[`Réf. CBDOO : ${ref}`,`Sachets non vides : ${nv}`,`Vendables : ${vendables(ref)} g`],pour:'Karol',pour2:'Lukasz',tacheTitre:`Réassort à prévoir ${ref}`,tacheType:'recommander',ref,lien:{screen:'L',arg:'ref:'+ref}});S.taches[S.taches.length-1].ref=ref;S.taches[S.taches.length-2].ref=ref;}}
  if(nv===0)declencherRupture(ref,'dernier sachet scanné vide');
  else if(vendables(ref)<=0)declencherRupture(ref,'grammes vendables à 0');
}
A.mReponse=(sachetId,rep)=>{const q=S.ui.mQuestion;if(!q||q.sachetId!==sachetId)return;const sa=S.sachets.find(x=>x.id===sachetId);if(!sa)return;if(rep==='Non'){if(q.force)return;finDeSachet(sa,'Non');}else{q.reponse='Oui';}};
A.mOuiValider=sachetId=>{const q=S.ui.mQuestion;if(!q||q.sachetId!==sachetId)return;const sa=S.sachets.find(x=>x.id===sachetId);if(!sa)return;const small=Number((document.getElementById('mSmall')||{value:''}).value)||0;const trim=Number((document.getElementById('mTrim')||{value:''}).value)||0;finDeSachet(sa,'Oui',small,trim);};
A.mAnnulerDernier=()=>{const d=S.ui.mDernier;if(!d)return;const sa=S.sachets.find(x=>x.id===d.sachetId);if(!sa||sa.fermeOui)return;sa.lieu='En stock local';delete sa.videLe;S.fins=S.fins.filter(f=>f.sachetId!==sa.id||f.reponse!=='Non');jl('Sachet '+sa.id,'Dernier scan vide annulé','Vide','En stock local','102');S.ui.mDernier=null;S.ui.mResultat=null;S.ui.mQuestion=null;toast('Scan annulé');};
A.mPeserReste=sachetId=>{const sa=S.sachets.find(x=>x.id===sachetId);if(!sa||sa.lieu!=='En stock local')return;const ref=sa.refCbdoo;const nv=nonVides(ref);if(!S.derniersSachets[ref]||nv.length!==1)return;const v=Number((document.getElementById('mReste')||{value:''}).value);if(isNaN(v)||v<0)return;const avant=sa.poids;sa.poids=v;sa.restePese=S.date;jl('Sachet '+sa.id,'Reste pesé (g)',avant+' g',v+' g','115');if(avant>v)mvt({refCbdoo:ref,batch:sa.batch,sachetId:sa.id,type:'sortie vide',lieu:'local',grammes:avant-v,commentaire:'pesée du reste : vendu',col:'115'});fermerTachesRef(ref,['reste'],'Reste pesé');if(vendables(ref)<=0)declencherRupture(ref,'reste pesé, grammes vendables à 0');toast('Reste pesé : '+v+' g, vendables '+vendables(ref)+' g');};

/* N · Mouvements */
A.nFiltre=(k,v)=>{S.ui.nF=S.ui.nF||{};S.ui.nF[k]=v;};
A.nAjouterOuvrir=()=>{S.ui.nAjout=true;};
A.nAjouterFermer=()=>{S.ui.nAjout=false;};
A.nAjouter=()=>{
  const type=(document.getElementById('nType')||{value:''}).value;const ref=(document.getElementById('nRef')||{value:''}).value;const g=Number((document.getElementById('nG')||{value:''}).value);const com=((document.getElementById('nCom')||{value:''}).value||'').trim();
  if(!type||!ref||(!g&&type!=='reconditionnement small bud / trim')||!com){S.ui.nForm={type,ref,g:(document.getElementById('nG')||{value:''}).value,com,erreur:true};toast('Type, Réf. CBDOO, grammes et commentaire obligatoires');return;}
  S.ui.nForm=null;
  mvt({refCbdoo:ref,type,lieu:'local',grammes:type==='reconditionnement small bud / trim'?0:g,commentaire:com,col:'104'});
  if(type==='reconditionnement small bud / trim'){S.promos[ref]=S.date;}
  jl('Stock '+ref,'Mouvement ajouté : '+type,'',(g?g+' g · ':'')+com,'104');S.ui.nAjout=false;toast('Mouvement ajouté');
};
A.nSav=()=>{
  const type=(document.getElementById('savType')||{value:''}).value;const ref=(document.getElementById('savRef')||{value:''}).value;const g=Number((document.getElementById('savG')||{value:''}).value);const cli=((document.getElementById('savCli')||{value:''}).value||'').trim();
  if(!type||!ref||(!g&&type!=='reconditionnement small bud / trim'))return;
  mvt({refCbdoo:ref,type,lieu:'local',grammes:type==='reconditionnement small bud / trim'?0:g,qui:'Jay (CRM SAV)',commentaire:cli?'client '+cli:'',col:type==='sortie échantillon'?'103':'104'});
  if(type==='reconditionnement small bud / trim')S.promos[ref]=S.date;
  jl('Stock '+ref,'Mouvement CRM SAV : '+type,'',(g?g+' g':'')+(cli?' · client '+cli:''),type==='sortie échantillon'?'103':'104','Automatique');
};

/* P · Box produit */
A.pAjouterOuvrir=()=>{S.ui.pAjout=true;};
A.pAjouterFermer=()=>{S.ui.pAjout=false;};
A.pAjouter=()=>{
  const idWoo=((document.getElementById('pId')||{value:''}).value||'').trim();const nom=((document.getElementById('pNom')||{value:''}).value||'').trim();const type=(document.getElementById('pType')||{value:'simple'}).value;
  if(!idWoo||!nom){toast('ID produit WooCommerce et nom obligatoires');return;}
  const lignes=[];
  const b={id:'bp'+uid(),nom,idWoo,type:'simple',compositions:[{date:S.date,par:S.role,lignes,lue:false}]};S.boxProduits.push(b);S.ui.pAjout=false;S.ui.pEdit=b.id;S.ui.pLignes=[];
  jl('Box produit '+nom,'Box produit ajouté','',idWoo+' · produit simple, composition saisie à la main','109');
};
A.pRetirer=id=>{const b=S.boxProduits.find(x=>x.id===id);if(!b)return;if(!confirm('Retirer '+b.nom+' ?'))return;S.boxProduits=S.boxProduits.filter(x=>x.id!==id);jl('Box produit '+b.nom,'Box produit retiré','','','109');};
A.pEdit=id=>{S.ui.pEdit=id;const b=S.boxProduits.find(x=>x.id===id);S.ui.pLignes=b?compo(b).lignes.map(x=>Object.assign({},x)):[];};
A.pEditFermer=()=>{S.ui.pEdit=null;S.ui.pLignes=null;};
A.pLigneAjouter=()=>{S.ui.pLignes=S.ui.pLignes||[];S.ui.pLignes.push({refCbdoo:'',grammes:10});};
A.pLigneRetirer=i=>{if(S.ui.pLignes)S.ui.pLignes.splice(i,1);};
A.pLigneRef=(i,v)=>{if(S.ui.pLignes&&S.ui.pLignes[i])S.ui.pLignes[i].refCbdoo=v;};
A.pLigneG=(i,v)=>{if(S.ui.pLignes&&S.ui.pLignes[i])S.ui.pLignes[i].grammes=Number(v);};
A.pValider=id=>{const b=S.boxProduits.find(x=>x.id===id);if(!b||!S.ui.pLignes)return;const ls=S.ui.pLignes.filter(x=>x.refCbdoo&&x.grammes>0);if(!ls.length){toast('Au moins une Réf. CBDOO avec des grammes');return;}const avant=compo(b).lignes.map(x=>x.refCbdoo+' '+x.grammes+' g').join(', ');b.compositions.push({date:S.date,par:S.role,lignes:ls});S.ui.pEdit=null;S.ui.pLignes=null;jl('Box produit '+b.nom,'Composition modifiée',avant,ls.map(x=>x.refCbdoo+' '+x.grammes+' g').join(', '),'109');};
/* Q */
A.qFait=id=>{const t=S.taches.find(x=>x.id===id);if(!t||!t.ouverte||t.pour!==S.role||!peutModifier('Q'))return;t.ouverte=false;t.retireeLe=S.date;t.raison='Fait par '+S.role;jl('Mon poste de '+t.pour,'Fait : '+t.titre,'ouverte','faite','7');
  if(t.type==='recoller'&&t.ligneId){const l=S.lignes.find(x=>x.id===t.ligneId);if(l){l.etiquettesRecoller=false;l.etiquettesRecollees=S.date;jl('Commande '+l.cmdId+' · ligne '+l.refFournisseur,'Étiquettes recollées','à recoller','recollées le '+fmtDate(S.date),'76');}}
  if(t.type==='couper'&&t.ref&&S.ruptures[t.ref]){S.ruptures[t.ref].coupee=S.date;jl('Stock '+t.ref,'Variété coupée du site','','le '+fmtDate(S.date)+' par '+S.role,'115');}
  if(t.type==='remettre'&&t.ref&&S.ruptures[t.ref]){S.ruptures[t.ref].retour=S.date;S.ruptures[t.ref].remise=S.date;jl('Stock '+t.ref,'Variété remise en ligne','','le '+fmtDate(S.date)+' par '+S.role,'116');}
};
A.qOuvrir=id=>{const t=S.taches.find(x=>x.id===id);if(!t||!t.lien)return;
  const li=t.lien;let cid=t.cmdId||null;let lig=null,recId=null;
  if(['H','J','K'].includes(li.screen)){lig=S.lignes.find(x=>x.id===li.arg);if(lig)cid=lig.cmdId;}
  if(li.screen==='C')cid=li.arg||cid;
  if(li.screen==='G'||li.screen==='F'){const r=rec(li.arg);if(r){if(r.cmdId)cid=r.cmdId;else recId=r.id;}}
  if(!lig&&t.ligneId)lig=S.lignes.find(x=>x.id===t.ligneId);
  if(lig&&!cid)cid=lig.cmdId;
  if(recId&&peutVoir('U')){A.uOuvrir(recId);return;}
  if(cid&&cmd(cid)&&peutVoir('U')){
    const {sv,et}=etapesU(cmd(cid));let idx=-1;
    const parType={a_verifier:'verif',a_reverifier:'verif',probleme:'verif',ecart:'facture',facture_manquante:'facture',retard:'colis_attente',colis:'colis_attente',absent:'presence',qte_plus:'controle',ech_colis:'ech',analyse:'analyse',litige:'litige',litige_tranche:'controle',nouveau_recu:'presence',nom:'fiche',prix:'fiche',prix_valider:'fiche',prix_valides:'fiche',fiche:'fiche',photos:'fiche',carrousel:'fiche',relance_fiche:'fiche',ech_eval:'ech_eval',ech_decision:'ech_eval',recoller:'etiquettes',pret:'etiquettes'}[t.type];
    const kindOf=parType||{H:'controle',J:'etiquettes',K:'fiche',I:'litige',G:'presence',E:'colis_attente',C:'verif'}[li.screen];
    if(kindOf){idx=et.findIndex(x=>x.kind===kindOf&&(!lig||x.l===lig)&&!x.fait);if(idx<0)idx=et.findIndex(x=>x.kind===kindOf&&(!lig||x.l===lig));}
    A.uOuvrir(cid,idx>=0?idx:undefined);return;
  }
  if(li.screen==='E'&&peutVoir('U')&&!peutVoir('A')){A.go('U');return;}
  if(lig&&!peutVoir('U')&&peutVoir('K')&&lig.ficheProduit){A.go('K',lig.id);return;}
  A.go(li.screen,li.arg,{ro:!peutModifier('C')});};
A.slackLien=cmdId=>{if(!peutVoir('C')){toast('Fiche commande pas visible pour '+S.role);return;}A.go('C',cmdId,{ro:!peutModifier('C')});};
A.simToast=m=>{toast(m);};

/* Retour : pile des états avant chaque clic qui modifie des données (règle du 21/09). Pas de retour possible si quelque chose est parti dehors (Slack, impression) ou si quelqu'un d'autre a agi depuis. */
const NAV_ACTS=['go','setRole','setDevice','uPrev','uNext','uOuvrir','uEtape','tOuvrir','tRetour','tDepuisParcours','reset','plusUnJour','nextDay','resetDemo','retour','aOnglet','fOuvrir','qOuvrir','kOuvrir','lOnglet','lOuvrir','lBatch','mMode','pickOuvrir','pickChoisir','pickFermer','uNouvelle','uNouvelleRec','jOuvrir','sOnglet','archivees','iOuvrir','oOuvrir','qOnglet','rFiltre','lRef','mFiltre'];
const RETOUR=[];
function retourLabel(name){return name.replace(/^[a-z]/,'').replace(/([A-Z])/g,' $1').trim().toLowerCase()||name;}
function act(name,...a){const fn=A[name];if(!fn){console.warn('action inconnue',name);return;}
  const suivi=!NAV_ACTS.includes(name)&&!name.startsWith('pick')&&act.viaClic;
  let snap=null;if(suivi)snap={json:JSON.stringify(S),role:S.role,name,slackN:S.slack.length,sachetsN:S.sachets.length,reimprN:S.sachets.reduce((n,x)=>n+(x.reimpressions||0),0)+S.lignes.filter(l=>l.etiquettesImprimees).length,journalN:S.journal.length};
  fn(...a);
  if(snap&&S.journal.length>snap.journalN){snap.externe=S.slack.length>snap.slackN?'un message Slack est parti':(S.sachets.length>snap.sachetsN||S.sachets.reduce((n,x)=>n+(x.reimpressions||0),0)+S.lignes.filter(l=>l.etiquettesImprimees).length>snap.reimprN?'des étiquettes sont imprimées':null);RETOUR.push(snap);if(RETOUR.length>30)RETOUR.shift();}
