function renderNav(){
  let h='';
  NAV.forEach(([k,l])=>{
    if(!peutVoir(k))return;
    if(k==='U'&&peutVoir('A'))return; /* Colis : seulement pour ceux qui n'ont pas le kanban */
    if(k==='U'&&S.role==='Gauthier')l='Parcours';
    const cur=S.screen===k||(k==='A'&&['B','C','T'].includes(S.screen))||(k==='A'&&S.screen==='U'&&peutVoir('A'))||(k==='U'&&['E','F','G','H','I','J'].includes(S.screen))||(k==='K'&&S.screen==='O')||(k==='L'&&(S.screen==='P'||S.screen==='J'));
    const n=aFaire(k);
    h+=`<a class="${cur?'cur':''}" data-act="go" data-args="${args([k])}">${l}${n?`<span class="nbadge">${n}</span>`:''}</a>`;
  });
  document.getElementById('nav').innerHTML=h;
}
function pasVisible(k){return `<h2>${esc(String(k).replace(/^[A-Z] · /,''))}</h2><p class="empty">Écran pas visible pour ${esc(S.role)}.</p>`;}

/* A · Commandes */
function renderA(){
  if(!peutVoir('A'))return pasVisible('A · Commandes');
  let h=`<div class="hdr"><div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><h2><span class="let">A ·</span> Commandes</h2>${B({label:'+ Nouvelle commande',col:2,act:'uNouvelle',qui:['Lukasz'],kind:'big'})}</div>
  <div class="actions" style="margin:0">${B({label:S.ui.archivees?'Retour au kanban':'Archivées',col:2,act:'archivees',args:[!S.ui.archivees],qui:['Lukasz','Karol'],kind:'sec'})}</div></div>`;
  if((S.role==='Lukasz'||S.role==='Karol'||S.role==='Admin')&&!S.ui.archivees){const ong=S.ui.aOnglet||'kanban';h+=`<div class="tabs">${[['kanban','Kanban'],['blocages','Blocages']].map(([k,l])=>`<button class="${ong===k?'cur':''}" data-act="aOnglet" data-args="${args([k])}">${l}</button>`).join('')}</div>`;if(ong==='blocages')return h+renderTListe();}
  if(S.ui.archivees){
    const arch=S.commandes.filter(estArchivee).sort((a,b)=>a.dateCreation<b.dateCreation?1:-1);
    h+=`<div class="block ro"><h3>Archivées</h3>`;
    if(!arch.length)h+='<p class="empty">Aucune commande archivée.</p>';
    else h+=`<table class="t"><tr><th>${F('N° commande',47)}</th><th>${F('Fournisseur',7)}</th><th>${F('Montant',22)}</th><th>${F('Statut commande',14)}</th><th>Créée le</th><th>Annulée / clôturée le</th></tr>${arch.map(c=>`<tr><td><a style="cursor:pointer;text-decoration:underline" data-act="go" data-args="${args(['C',c.id,{ro:true}])}">${c.id}</a></td><td>${esc(fournNom(c))}</td><td>${eur(c.montant)}</td><td>${esc(c.statut)}</td><td>${fmtDate(c.dateCreation)}</td><td>${fmtDate(c.annuleeLe||c.dateCloture)}</td></tr>`).join('')}</table>`;
    return h+'</div>';
  }
  const vis=S.commandes.filter(c=>!estArchivee(c)&&STATUTS.includes(c.statut)).sort((a,b)=>a.dateCreation<b.dateCreation?-1:a.dateCreation>b.dateCreation?1:(a.id<b.id?-1:1));
  h+='<div class="kanban">';
  STATUTS.forEach(st=>{
    const cs=vis.filter(c=>c.statut===st);
    h+=`<div class="kcol"><h4>${esc(st)}<span>${cs.length}</span></h4>`;
    cs.forEach(c=>{
      h+=`<div class="kcard" data-act="uOuvrir" data-args="${args([c.id])}"><div class="cid" style="font-size:14.5px">${esc(fournNom(c))}</div><div>${c.id}</div><div>${c.montant==null?ADEF('Montant non lu'):eur(c.montant)}</div><div class="cd">créée le ${fmtDate(c.dateCreation)}</div>${c.statut==='Clôturée'&&c.mode!=='Facture'&&!c.factureFichier?'<div><span class="pill ecart">facture manquante</span></div>':''}`;
      if(st==='Payé'||st==='Expédié')h+=`<div class="cd ${enRetard(c)?'orange':''}">Livraison attendue : ${fmtDate(c.livraisonAttendue)}${enRetard(c)?' ('+joursRetard(c)+' j de retard)':''}</div>`;
      const lit=lignesDe(c.id).filter(l=>l.pretAProduire==='Litige'&&!l.litigeTrancheLe).length,pbf=lignesDe(c.id).filter(l=>l.pretAProduire==='Problème fournisseur').length;
      if(problemeEnCours(c)||enRetard(c)||lit||pbf)h+=`<div style="margin-top:4px">${problemeEnCours(c)?'<span class="badge">Problème</span>':''}${enRetard(c)?'<span class="badge">Retard '+joursRetard(c)+' j</span>':''}${lit?'<span class="badge">Litige'+(lit>1?' ×'+lit:'')+'</span>':''}${pbf?'<span class="badge">Problème fournisseur</span>':''}</div>`;
      h+='</div>';
    });
    h+='</div>';
  });
  h+='</div>';
  return h;
}

/* B1, B2, B3 · Nouvelle commande */
function renderB(){
  if(!peutVoir('B'))return pasVisible('B · Nouvelle commande');
  const u=S.ui.b;if(!u)return '';
  if(u.etape==='B1'){
    const files=Object.entries(FICHIERS).filter(([k,f])=>f.mode===u.mode).map(([k,f])=>[k,f.nom]);
    let h=`<h2><span class="let">B1 ·</span> Nouvelle commande</h2>`;
    h+=`<div class="block"><div class="kv"><div class="k">Fichier</div><div><label><input type="radio" name="mode" ${u.mode==='Devis'?'checked':''} data-act="b1Mode" data-args="${args(['Devis'])}"> Devis</label> &nbsp; <label><input type="radio" name="mode" ${u.mode==='Facture'?'checked':''} data-act="b1Mode" data-args="${args(['Facture'])}"> Facture</label></div></div>`;
    h+=`<div style="margin-top:12px">${upload({key:'b1',label:u.mode==='Devis'?'Déposer le devis (PDF)':'Déposer la facture (PDF ou photo)',chosen:u.fichier?FICHIERS[u.fichier].nom:null,files,act:'b1Fichier',next:!u.fichier})}</div>`;
    if(u.refuse)h+=`<div class="note">Fichier non PDF : refusé.</div>`;
    if(u.lecture)h+=`<p class="wait" style="margin-top:10px">Lecture en cours...</p>`;
    h+=`<div class="actions">${B({label:'Créer',col:u.mode==='Devis'?3:4,act:'b1Creer',qui:['Lukasz'],actif:!!u.fichier&&!u.lecture,raison:u.mode==='Devis'?'Actif seulement quand un PDF est chargé':'Actif quand un fichier est chargé'})}</div>`;
    return h+'</div>';
  }
  const c=cmd(u.cmdId);if(!c)return '<p class="empty">Commande introuvable.</p>';
  if(u.etape==='B2'){
    const choisi=u.fournChoisi?fournisseur(u.fournChoisi):null;
    let h=`<h2><span class="let">B2 ·</span> Nouvelle commande <span class="muted small">${c.id}</span></h2>`;
    h+=`<div class="block"><div class="kv"><div class="k">Fournisseur lu sur le devis</div><div>${c.illisible?'<span class="muted">rien lu</span>':FN(c.fournisseurLu)}</div>
      <div class="k">Résultat</div><div>${c.illisible?'<span class="muted">lecture impossible</span>':(c.fournisseurId?'<span class="ok">trouvé</span>':'<span class="ecart">pas trouvé</span>')}</div>
      <div class="k">Fournisseurs</div><div><select data-change="b2Choisir" class="${u.fournChoisi?'':'next'}" style="text-transform:uppercase;font-weight:700"><option value="">choisir...</option>${S.fournisseurs.map(f=>`<option value="${f.id}" ${u.fournChoisi===f.id?'selected':''}>${esc(f.nom)}</option>`).join('')}</select></div></div>`;
    if(choisi)h+=`<div class="block ro" style="margin-top:12px"><h3>Fiche fournisseur</h3><div class="kv"><div class="k">Nom</div><div>${FN(choisi.nom)}</div><div class="k">IBAN de référence</div><div>${esc(choisi.iban)}</div><div class="k">Téléphone WhatsApp</div><div>${esc(choisi.tel)}</div><div class="k">Commentaire</div><div>${esc(choisi.commentaire)}</div></div></div>`;
    h+=`<div class="actions">${B({label:'Valider ce fournisseur',col:5,act:'b2Valider',qui:['Lukasz'],actif:!!u.fournChoisi,raison:'Actif si un fournisseur est trouvé ou choisi dans la liste'})}${B({label:'Créer un fournisseur',col:5,act:'b2CreerFourn',qui:['Lukasz'],kind:'sec'})}</div></div>`;
    return h;
  }
  const ls=lignesDe(c.id);const f=fournisseur(c.fournisseurId);
  let h=`<h2><span class="let">B3 ·</span> Nouvelle commande <span class="muted small">${c.id}</span></h2>`;
  h+=`<div class="block"><div class="kv"><div class="k">Fournisseur</div><div>${FN(f?f.nom:'')}</div><div class="k">Montant</div><div>${c.montant==null?ADEF('Montant, devis illisible'):'<b>'+eur(c.montant)+'</b>'}</div></div>`;
  h+=tableLignesEdit(ls,c,true);
  h+=`<div style="display:grid;grid-template-columns:1fr auto 1fr;align-items:center;margin-top:12px"><div></div><div>${B({label:'Valider',col:6,act:'b3Valider',qui:['Lukasz'],kind:'big'})}</div><div style="justify-self:end">${B({label:'Ajouter une ligne',col:6,act:'b3Ajouter',qui:['Lukasz'],kind:'sec'})}</div></div></div>`;
  return h;
}
function tableLignesEdit(ls,c,avecSuppr){
  let h=`<table class="t" style="margin-top:10px"><tr><th>${F('Réf. Fournisseur',3)}</th><th>${F('Quantité commandée (kg)',23)}</th><th>${F("Prix d'achat / g",12)}</th><th>${F('Catégorie de prix',20)}</th><th>${F('Type produit',2)}</th><th>${F('Nouveau produit',19)}</th><th>Trouvé</th>${avecSuppr?'<th></th>':''}</tr>`;
  ls.forEach(l=>{
    h+=`<tr><td><input type="text" value="${esc(l.refFournisseur)}" data-change="ligneSet" data-args="${args([l.id,'refFournisseur'])}"></td>
    <td><input type="number" step="0.1" value="${esc(l.quantite)}" data-change="ligneSet" data-args="${args([l.id,'quantite'])}" style="max-width:80px"></td>
    <td><input type="number" step="0.01" value="${esc(l.prix)}" data-change="ligneSet" data-args="${args([l.id,'prix'])}" style="max-width:80px"></td>
    <td><select data-change="ligneSet" data-args="${args([l.id,'categorie'])}">${CATEGORIES.map(x=>`<option ${l.categorie===x?'selected':''}>${x}</option>`).join('')}</select></td>
    <td><select data-change="ligneSet" data-args="${args([l.id,'type'])}">${TYPES.map(x=>`<option ${l.type===x?'selected':''}>${x}</option>`).join('')}</select></td>
    <td><select data-change="ligneSet" data-args="${args([l.id,'nouveau'])}"><option ${l.nouveau==='oui'?'selected':''}>oui</option><option ${l.nouveau==='non'?'selected':''}>non</option></select></td>
    <td class="small">${l.trouve?`${F('Réf. CBDOO',6)} <b>${esc(l.trouve.refCbdoo)}</b>, dernier ${F('Batch',5)} <b>${esc(l.trouve.batch)}</b>`:'<span class="tagnew">Nouveau produit</span>'}</td>
    ${avecSuppr?`<td>${B({label:'Supprimer',col:6,act:'b3Supprimer',args:[l.id],qui:['Lukasz'],kind:'sec'})}</td>`:''}</tr>`;
  });
  return h+'</table>';
}

/* C · Fiche commande */
function renderCLignes(c,ls,ro){
  let h='';
  h+=`<div class="block${ro?' ro':''}"><div class="bt"><h3>Lignes produits</h3></div>`;
  if(c.statut==='Devis reçu'&&!ro&&(S.role==='Lukasz'||S.role==='Admin')){h+=tableLignesEdit(ls,c,false);}
  else{
    const corrOk=['Payé','Expédié'].includes(c.statut)&&['Lukasz','Karol','LUMECAV','Admin'].includes(S.role);
    const recap=['Réception en cours','Clôturée'].includes(c.statut);
    h+=`<table class="t"><tr><th>Réf. Fournisseur</th><th>Quantité commandée (kg)</th><th>Prix d'achat / g</th><th>Catégorie de prix</th><th>Type produit</th><th>Nouveau produit</th><th>Batch</th><th>Réf. CBDOO</th>${recap?'<th>Présent / absent</th><th>Quantité reçue (kg)</th><th>Prêt à produire ?</th>':''}</tr>`;
    ls.forEach(l=>{
      h+=`<tr><td>${esc(l.refFournisseur)}</td><td>${kgN(l.quantite)}</td><td>${prixG(l.prix)}</td><td>${esc(l.categorie)}</td><td>${esc(l.type)}</td><td>${esc(l.nouveau)}</td>
      <td>${corrOk?`<input type="text" value="${esc(l.batch||'')}" data-change="cCorriger" data-args="${args([l.id,'batch'])}" style="max-width:90px">`:(l.batch?'<b>'+esc(l.batch)+'</b>':'<span class="muted">vide</span>')}</td>
      <td>${corrOk?`<input type="text" value="${esc(l.refCbdoo||'')}" data-change="cCorriger" data-args="${args([l.id,'refCbdoo'])}" style="max-width:140px">`:(l.refCbdoo?(l.refCbdoo==='Nom à proposer'?'<span class="tagnew">Nom à proposer</span>':'<b>'+esc(l.refCbdoo)+'</b>'):'<span class="muted">vide</span>')}</td>`;
      if(recap)h+=`<td>${colisAttendu(l)?'<span class="orange">colis attendu</span>':(l.presence==='présent'?'présent':(l.pretAProduire==='Pas reçu'?'absent':''))}${colisAttendu(l)&&!ro?' '+B({label:'Pas reçu',col:35,act:'cPasRecu',args:[l.id],qui:['Lukasz'],kind:'sec'}):''}</td><td>${l.quantiteRecue!=null?kgN(l.quantiteRecue):''}</td><td>${l.pretAProduire?esc(l.pretAProduire):''}</td>`;
      h+='</tr>';
    });
    h+='</table>';
  }
  h+='</div>';
  return h;
}
function renderC(){
  if(!peutVoir('C'))return pasVisible('C · Fiche commande');
  const c=cmd(S.arg);if(!c)return '<p class="empty">Aucune commande sélectionnée.</p>';
  const ro=S.ui.cRO||c.statut==='Annulée'||!peutModifier('C');
  const f=fournisseur(c.fournisseurId);const ls=lignesDe(c.id);
  let h=`<div class="hdr"><div><h2><span class="let">C ·</span> Fiche commande <b>${c.id}</b></h2>
    <div class="lead"><b style="font-size:15px;color:var(--ink)">${esc(fournNom(c))}</b> · <b>${c.montant==null?'non lu':eur(c.montant)}</b>${S.avoirs.some(a=>a.cmdId===c.id)?' · net <b>'+eur(montantNet(c))+'</b>':''} · <span class="pill st">${esc(c.statut)}</span>
    ${problemeEnCours(c)?'<span class="badge">Problème</span>':''}${enRetard(c)?'<span class="badge">Retard '+joursRetard(c)+' j</span>':''}${c.statut==='Clôturée'&&c.dateCloture?' · clôturée le '+fmtDate(c.dateCloture):''}</div>
    <div class="small">${c.devisFichier?F('Devis (fichier)',18)+' <span class="file">'+esc(c.devisFichier)+' <span class="op" data-act="simToast" data-args="'+args(['Ouverture du PDF : simulation'])+'">ouvrir</span></span>':'<span class="muted">Pas de '+F('Devis (fichier)',18)+' (commande créée avec la facture)</span>'}
    ${ro?' &nbsp; <span class="pill">lecture seule</span>':''}</div></div></div>`;
  if(c.statut==='Devis reçu'&&(!c.fournisseurValide||!c.lignesValidees))h+=`<div class="note">${ADEF('fournisseur ou lignes pas encore validés')}${(S.role==='Lukasz'||S.role==='Admin')?` <a style="cursor:pointer;text-decoration:underline" data-act="reprendreB" data-args="${args([c.id])}">Reprendre la création</a>`:''}</div>`;

  /* lignes produits */
  h+=renderCLignes(c,ls,ro);

  /* C1 Vérification */
  if(!ro&&['Lukasz','Karol','Admin'].includes(S.role))h+=renderC1(c,f,ls);
  /* C2 Paiement */
  if(!ro&&['Lukasz','Karol','Admin'].includes(S.role))h+=renderC2(c,f);
  /* C4 Facture, avant C3 */
  h+=renderC4(c,ls,ro);
  /* C3 Expédition */
  h+=renderC3(c,ro);
  /* journal de la commande */
  return h;
}
A.reprendreB=cmdId=>{const c=cmd(cmdId);if(!c)return;S.screen='B';S.ui.b={etape:c.fournisseurValide?'B3':'B2',mode:c.mode,fichier:null,lecture:false,refuse:false,cmdId:c.id,fournChoisi:c.fournisseurId};};

function renderC1(c,f,ls){
  const cp=c.comparaisons;const enCours=problemeEnCours(c);
  const casesActives=c.statut==='Devis reçu'&&!enCours&&c.lignesValidees;
  let h=`<div class="block ro"><div class="bt"><h3>Vérification IA</h3></div>`;
  if(!c.lignesValidees||!cp){h+=`<p class="empty">${c.lignesValidees?'Commande importée de l\'historique : pas de comparaisons enregistrées.':'Les 3 comparaisons sont calculées au clic Valider des lignes.'}</p>`;}
  else{
    h+=`<table class="t"><tr><th>Prix, par ligne</th><th>${F("Prix d'achat / g",12)} lu</th><th>dernier ${F("Prix d'achat / g",12)} connu</th><th>Résultat</th></tr>`;
    cp.prix.forEach(p=>{h+=`<tr><td>${esc(p.ref)}</td><td>${prixG(p.prix)}</td><td>${p.dernier==null?'<span class="muted">jamais acheté</span>':prixG(p.dernier)}</td><td class="${p.res==='OK'?'ok':(p.res==='écart'?'ecart':'muted')}">${esc(p.res)}</td></tr>`;});
    h+=`</table><table class="t" style="margin-top:8px"><tr><th></th><th>Lu sur le devis</th><th>Fiche fournisseur</th><th>Résultat</th></tr>
      <tr><td>${F('Fournisseur',7)}</td><td>${esc(cp.fournisseur.lu)||'<span class="muted">non lu</span>'}</td><td>${esc(cp.fournisseur.fiche)}</td><td>${resCell(cp.fournisseur.res)}</td></tr>
      <tr><td>IBAN</td><td>${esc(cp.iban.lu)||'<span class="muted">non lu</span>'}</td><td>${esc(cp.iban.ref)}</td><td>${resCell(cp.iban.res)}</td></tr>
      <tr><td>TVA</td><td colspan="3" class="muted">pas de contrôle automatique, à vérifier sur le devis</td></tr></table>`;
  }
  h+='</div>';
  /* colonnes 8, 9, 10 : les 4 cases de Karol, hors du cadre, au milieu */
  h+=`<div class="block centre${c.statut!=='Devis reçu'?' ro':''}"><div class="bt"><h3>Vérification</h3></div>`;
  if(c.lignesValidees&&cp){
    CASES.forEach(([k,l,num])=>{const ca=c.cases[k]||{};const actif=casesActives&&['Lukasz','Karol','Admin'].includes(S.role);h+=`<label class="check${actif&&!ca.coche?' next':''}"><input type="checkbox" ${ca.coche?'checked':''} ${actif?'':'disabled'} data-act="cCocher" data-args="${args([c.id,k,!ca.coche])}"> ${F(l,num)}</label>`;});
  }
  if(c.statut==='Devis reçu'){
    if(enCours){
      const p=c.probleme;
      h+=`<div class="note"><b>Problème signalé</b> par ${esc(p.par)} le ${fmtDate(p.date)} · case en cause : <b>${esc(p.caseEnCause)}</b> · commentaire : ${esc(p.commentaire)}</div>`;
      h+=`<div class="small"><a style="cursor:pointer;text-decoration:underline" data-act="go" data-args="${args(['D'])}">Fiche fournisseur</a></div>`;
      h+=`<div class="form"><label for="corrige">Ce qui a été corrigé</label><input type="text" id="corrige" class="${S.role==='Lukasz'||S.role==='Admin'?'next':''}" value="${esc(p.corrige||'')}" data-change="cCorrige" data-args="${args([c.id])}"></div>`;
    }
    if(S.ui.signal&&S.ui.signal.cmdId===c.id){
      h+=`<div class="block" style="border-color:var(--orange)"><h3>Signaler un problème</h3><div class="form"><label for="sigCase">Case en cause</label><select id="sigCase">${CASES.map(([k,l])=>`<option value="${k}" ${S.ui.signal.caseEnCause===k?'selected':''}>${esc(l)}</option>`).join('')}</select><label for="sigCom">Commentaire (obligatoire)</label><textarea id="sigCom" class="next"></textarea></div>${S.ui.signal.erreur?'<div class="note">Commentaire obligatoire.</div>':''}
      <div class="actions">${B({label:'Envoyer',col:9,act:'cSignalerEnvoyer',args:[c.id],qui:['Lukasz','Karol']})}${B({label:'Fermer',act:'cSignalerFermer',kind:'sec'})}</div></div>`;
    }
    const toutes=casesToutesCochees(c);
    h+=`<div class="actions">
      ${B({label:'Passer en Vérifié',col:9,act:'cVerifie',args:[c.id],qui:['Lukasz','Karol'],actif:toutes&&!enCours&&c.lignesValidees,raison:enCours?'Désactivé jusqu\'à Débloquer':'Actif seulement si les 4 cases sont cochées'})}
      ${B({label:'Signaler un problème',col:9,act:'cSignalerOuvrir',args:[c.id],qui:['Lukasz','Karol'],actif:!toutes&&!enCours&&c.lignesValidees,kind:'sec',raison:enCours?'Désactivé jusqu\'à Débloquer':'Actif si au moins une case n\'est pas cochée'})}
      ${B({label:'Débloquer',col:10,act:'cDebloquer',args:[c.id],qui:['Lukasz'],actif:enCours,raison:'Actif seulement si Problème signalé en cours'})}
      ${B({label:'Annuler la commande',col:10,act:'cAnnuler',args:[c.id],qui:['Lukasz'],kind:'danger'})}
    </div>`;
    if(c.probleme&&!enCours)h+=`<div class="small muted" style="margin-top:8px">Problème résolu le ${fmtDate(c.probleme.resolu)}.</div>`;
  }else if(c.statut==='Vérifié'){
    h+=`<div class="actions">${B({label:'Annuler la commande',col:10,act:'cAnnuler',args:[c.id],qui:['Lukasz'],kind:'danger'})}</div>`;
  }
  return h+'</div>';
}
function resCell(r){return r==='OK'?'<span class="ok">OK</span>':(r==='écart'?'<span class="ecart">écart</span>':ADEF('devis illisible'));}

function renderC2(c,f){
  let h=`<div class="block${['Devis reçu','Vérifié'].includes(c.statut)?'':' ro'}"><div class="bt"><h3>Paiement</h3></div>
  <div class="kv"><div class="k">Montant</div><div>${c.montant==null?ADEF('Montant non lu'):eur(c.montant)}</div><div class="k">IBAN de référence</div><div>${esc(f?f.iban:'')}</div><div class="k">Statut commande</div><div>${esc(c.statut)}</div></div>`;
  if(['Devis reçu','Vérifié'].includes(c.statut)){
    h+=`<div class="form" style="margin-top:10px"><label for="datePaiement">Date paiement</label><input type="date" id="datePaiement" value="${S.date}"><label>Preuve de virement</label><div>${upload({key:'preuve'+c.id,label:'Déposer la preuve de virement (PDF ou capture)',chosen:S.ui.preuve[c.id]||null,files:[['p','virement_'+c.id.slice(-3)+'.pdf']],act:'cPreuveChoisir',args:[c.id],next:c.statut==='Vérifié'})}</div></div>`;
    h+=`<div class="actions">${B({label:'Marquer comme payé',col:13,act:'cPayer',args:[c.id],qui:['Lukasz','Karol'],actif:c.statut==='Vérifié'&&!!S.ui.preuve[c.id],raison:c.statut!=='Vérifié'?'Actif seulement si Statut commande = Vérifié':'Actif seulement si la Preuve de virement est chargée'})}</div>`;
  }else if(c.datePaiement){
    h+=`<div class="kv" style="margin-top:8px"><div class="k">Date paiement</div><div>${fmtDate(c.datePaiement)}, payé par ${esc(c.payePar)}</div><div class="k">Preuve de virement</div><div><span class="file">${esc(c.preuveVirement)}</span></div><div class="k">Livraison attendue</div><div class="${enRetard(c)?'orange':''}">${fmtDate(c.livraisonAttendue)}${enRetard(c)?' ('+joursRetard(c)+' j de retard)':''}${c.laModifiePar?` <span class="small muted">modifiée par ${esc(c.laModifiePar)} le ${fmtDate(c.laModifieLe)}</span>`:''}</div></div>`;
    if(c.statut==='Payé')h+=`<div class="note" style="margin-top:14px;font-size:16px;padding:12px 14px"><b>Il faut que tu transmettes l'information au fournisseur.</b></div>`;
  }
  return h+'</div>';
}
function renderC3(c,ro){
  const peut=!ro&&['Lukasz','Karol','Admin'].includes(S.role);
  const peutExp=c.statut==='Payé'&&peut;
  let h=`<div class="block${peutExp?'':' ro'}"><div class="bt"><h3>Expédition</h3></div>`;
  if(['Devis reçu','Vérifié','Annulée'].includes(c.statut))return h+'</div>';
  h+=`<div class="kv"><div class="k">Livraison attendue</div><div class="${enRetard(c)?'orange':''}">${fmtDate(c.livraisonAttendue)}</div>`;
  if(peutExp){
    h+=`<div class="k">Tracking (optionnel)</div><div><input type="text" value="${esc(c.tracking)}" data-change="cTracking" data-args="${args([c.id])}" style="min-width:220px"></div>
    <div class="k">Tracking (capture, optionnel)</div><div>${upload({key:'capt'+c.id,label:'Déposer une capture',chosen:c.trackingCapture,files:[['c','capture_tracking.png']],act:'cTrackingCapture',args:[c.id]})}</div></div>`;
    h+=`<div class="actions">${B({label:'Marquer comme expédié',col:18,act:'cExpedier',args:[c.id],qui:['Lukasz','Karol'],raison:'Actif seulement si Statut commande = Payé'})}</div>`;
  }else{
    h+=`<div class="k">Tracking</div><div>${peut&&c.statut==='Expédié'?`<input type="text" value="${esc(c.tracking)}" data-change="cTracking" data-args="${args([c.id])}" style="min-width:220px">`:(esc(c.tracking)||'<span class="muted">aucun</span>')}${c.trackingCapture?` <span class="file">${esc(c.trackingCapture)}</span>`:''}</div>`;
    if(c.expedieLe)h+=`<div class="k">Expédié</div><div>le ${fmtDate(c.expedieLe)} par ${esc(c.expediePar)}</div>`;
    const recs=S.receptions.filter(r=>r.cmdId===c.id);
    if(recs.length)h+=`<div class="k">Réceptions</div><div>${recs.map(r=>`<a style="cursor:pointer;text-decoration:underline" data-act="fOuvrir" data-args="${args([r.id])}">${r.id}</a> (${fmtDate(r.date)})`).join(', ')}</div>`;
    h+='</div>';
  }
  return h+'</div>';
}
function renderC4(c,ls,ro){
  const peut=!ro&&['Lukasz','Karol','Admin'].includes(S.role);
  const actif=['Payé','Expédié','Réception en cours','Clôturée'].includes(c.statut);
  let h=`<div class="block${actif&&peut?'':' ro'}"><div class="bt"><h3>Facture</h3></div>`;
  if(c.statut==='Clôturée'&&c.mode!=='Facture'&&!c.factureFichier)h+=`<div class="note"><b>Commande clôturée, facture manquante.</b> La facture peut arriver jusqu'à deux semaines après la réception : à déposer ici dès qu'elle est là.</div>`;
  if(c.mode==='Facture'){
    h+=`<div class="kv"><div class="k">Facture présente</div><div>Oui</div><div class="k">Facture (fichier)</div><div><span class="file">${esc(c.factureFichier)}</span></div><div class="k">Date facture</div><div>${fmtDate(c.dateFacture)}</div></div>`;
  }else{
    const present=ls.length&&ls.every(l=>l.facturePresente==='Oui')?'Oui':(ls.some(l=>l.facturePresente==='Non')?'Non':'');
    h+=`<div class="kv"><div class="k">Facture présente</div><div>${present}</div>`;
    if(c.factureFichier)h+=`<div class="k">Facture (fichier)</div><div><span class="file">${esc(c.factureFichier)}</span>${(c.facturesPrecedentes||[]).length?` <span class="small muted">historique : ${c.facturesPrecedentes.map(esc).join(', ')}</span>`:''}</div>
      <div class="k">Date facture</div><div>${c.doubleCheck==='illisible'&&!c.dateFacture?(peut?`<span class="orange">lecture impossible</span> <input type="date" data-change="cDateFactureManuelle" data-args="${args([c.id])}">`:'<span class="orange">lecture impossible</span>'):(fmtDate(c.dateFacture)||'')}</div>`;
    h+='</div>';
    if(actif&&peut){
      const fn=fournNom(c).replace(/\s+/g,'');
      const noms={conforme:`Facture_${fn}.pdf`,ecart:`Facture_${fn}_ecart.pdf`,illisible:'facture_floue.jpg'};
      h+=`<div style="margin-top:10px">${upload({key:'fact'+c.id,label:'Déposer la facture (PDF ou photo)',chosen:S.ui.factureSim[c.id]?noms[S.ui.factureSim[c.id]]:null,files:Object.entries(noms),act:'cFactureSim',args:[c.id]})}</div>`;
      h+=`<div class="actions">${c.factureFichier?B({label:'Remplacer la facture',col:20,act:'cUploaderFacture',args:[c.id],qui:['Lukasz','Karol'],actif:!!S.ui.factureSim[c.id],raison:'Charger un fichier d\'abord'}):B({label:'Uploader la facture',col:20,act:'cUploaderFacture',args:[c.id],qui:['Lukasz','Karol'],actif:!!S.ui.factureSim[c.id],raison:'Actif dès Statut commande = Payé, avec un fichier chargé'})}</div>`;
    }else if(!actif&&c.statut!=='Clôturée'&&c.statut!=='Annulée'){
      h+=`<div class="actions">${B({label:'Uploader la facture',col:20,act:'cUploaderFacture',args:[c.id],qui:['Lukasz','Karol'],actif:false,raison:'Actif dès Statut commande = Payé, jusqu\'à Clôturée'})}</div>`;
    }
    if(c.factureFichier&&c.doubleCheck&&c.doubleCheck!=='illisible'&&c.doubleCheck!=='sans devis'){
      h+=`<h3 style="margin-top:12px">Double check facture / devis</h3><table class="t"><tr><th>Réf. Fournisseur</th><th>Quantité commandée (kg)</th><th>Prix d'achat / g</th><th>Résultat</th></tr>`;
      ls.forEach(l=>{
        const d=l.doubleCheck;
        if(d==='OK')h+=`<tr class="vert"><td>${esc(l.refFournisseur)}</td><td>${kgN(l.quantite)}</td><td>${prixG(l.prix)}</td><td class="ok">OK</td></tr>`;
        else if(d&&typeof d==='object')h+=`<tr class="orange"><td>${esc(l.refFournisseur)}</td><td>${kgN(l.quantite)}${d.champ.startsWith('Quantité')?` <span class="ecart">facture : ${esc(kgN(d.facture))}</span>`:''}</td><td>${prixG(l.prix)}${d.champ.startsWith('Prix')?` <span class="ecart">facture : ${esc(d.factureAff)}</span>`:''}</td><td class="ecart">écart <span class="small">(${esc(d.champ)})</span></td></tr>`;
        else h+=`<tr><td>${esc(l.refFournisseur)}</td><td>${kgN(l.quantite)}</td><td>${prixG(l.prix)}</td><td class="muted">pas de double check</td></tr>`;
      });
      h+='</table>';
    }
  }
  const av=S.avoirs.filter(a=>a.cmdId===c.id);
  h+=`<h3 style="margin-top:14px">Avoirs</h3>`;
  if(av.length)h+=`<table class="t"><tr><th>Avoir (fichier)</th><th>Montant</th><th>Motif</th><th>Date</th></tr>${av.map(a=>`<tr><td><span class="file">${esc(a.fichier)}</span></td><td>${eur(a.montant)}</td><td>${esc(a.motif)}</td><td>${fmtDate(a.date)}</td></tr>`).join('')}</table><div style="margin-top:6px">Montant net : <b>${eur(montantNet(c))}</b></div>`;
  else h+=`<div class="small muted">Aucun avoir.</div>`;
  if(S.ui.avoir&&S.ui.avoir.cmdId===c.id){
    const fn=fournNom(c).replace(/\s+/g,'');
    h+=`<div class="block" style="margin-top:10px"><h3>Ajouter un avoir</h3><div class="form"><label>Fichier</label><div>${upload({key:'avoir'+c.id,label:'Déposer l\'avoir (PDF ou photo)',chosen:S.ui.avoir.fichier,files:[['a',`avoir_${fn}.pdf`]],act:'cAvoirFichier',args:[c.id]})}</div><label for="avMontant">Montant</label><input type="number" id="avMontant" step="0.01" placeholder="€" value="${esc(S.ui.avoir.montant||'')}"><label for="avMotif">Motif</label><select id="avMotif">${MOTIFS_AVOIR.map(m=>`<option ${S.ui.avoir.motif===m?'selected':''}>${m}</option>`).join('')}</select><label for="avDate">Date</label><input type="date" id="avDate" value="${S.ui.avoir.date||S.date}"></div>${S.ui.avoir.erreur?'<div class="note">Fichier et montant obligatoires.</div>':''}
    <div class="actions">${B({label:'Ajouter',col:23,act:'cAvoirAjouter',args:[c.id],qui:['Lukasz','Karol']})}${B({label:'Fermer',act:'cAvoirFermer',kind:'sec'})}</div></div>`;
  }else if(!ro){
    h+=`<div class="actions">${B({label:'Ajouter un avoir',col:23,act:'cAvoirOuvrir',args:[c.id],qui:['Lukasz','Karol'],kind:'sec',actif:['Payé','Expédié','Réception en cours','Clôturée'].includes(c.statut),raison:'Actif dès Statut commande = Payé'})}</div>`;
  }
  return h+'</div>';
}

/* D · Fournisseurs */
function renderD(){
  if(!peutVoir('D'))return pasVisible('D · Fournisseurs');
  const admin=peutModifier('D');
  let h=`<div class="hdr"><div><h2><span class="let">D ·</span> Fournisseurs</h2></div>
  <div class="actions" style="margin:0">${B({label:'Créer un fournisseur',col:5,act:'dOuvrirCreation',qui:['Lukasz']})}</div></div>`;
  if(S.ui.d&&S.ui.d.creation){
    h+=`<div class="block" style="border-color:var(--ink)"><h3>Nouveau fournisseur${S.ui.d.cmdId?' ('+esc(S.ui.d.cmdId)+')':''}</h3><div class="form"><label for="dNom">Nom</label><input type="text" id="dNom" class="next"><label for="dIban">IBAN de référence</label><input type="text" id="dIban" class="next"><label for="dTel">Téléphone WhatsApp</label><input type="text" id="dTel"><label for="dCom">Commentaire</label><input type="text" id="dCom"></div>
    <div class="actions">${B({label:'Créer la fiche',col:5,act:'dCreer',qui:['Lukasz']})}${B({label:'Annuler',act:'dAnnulerCreation',kind:'sec'})}</div></div>`;
  }
  S.fournisseurs.forEach(f=>{
    const ed=S.ui.dEdit===f.id;
    h+=`<div class="block"><div class="bt"><h3>${esc(f.nom)}</h3></div><div class="kv">`;
    [['nom','Nom'],['iban','IBAN de référence'],['tel','Téléphone WhatsApp'],['commentaire','Commentaire']].forEach(([k,l])=>{
      h+=`<div class="k">${l}</div><div>${ed?`<input type="text" id="d_${k}_${f.id}" value="${esc(f[k])}" style="min-width:300px">`:esc(f[k])}</div>`;
    });
    h+=`<div class="k">Expéditeurs</div><div>${(f.expediteurs||[]).map(esc).join(', ')||'<span class="muted">aucun</span>'}</div>`;
    h+='</div>';
    if(admin)h+=`<div class="actions">${ed?B({label:'Valider',col:10,act:'dValider',args:[f.id],qui:['Lukasz']})+B({label:'Annuler',act:'dEditFermer',kind:'sec'}):B({label:'Modifier',col:10,act:'dEdit',args:[f.id],qui:['Lukasz'],kind:'sec'})}</div>`;
    h+='</div>';
  });
  return h;
}

/* E · Commandes attendues */
function renderE(){
  if(!peutVoir('E'))return pasVisible('E · Commandes attendues');
  if(S.ui.relier)return renderRelier();
  const cs=S.commandes.filter(attendueParE).sort((a,b)=>(a.livraisonAttendue||'')<(b.livraisonAttendue||'')?-1:1);
  let h=`<div class="hdr"><div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><h2><span class="let">E ·</span> Commandes attendues</h2>${B({label:'+ Réception',col:26,act:'fNouvelle',qui:['LUMECAV'],kind:'big'})}</div></div>`;
  if(!cs.length)h+='<p class="empty">Aucune commande attendue.</p>';
  cs.forEach(c=>{
    h+=`<div class="ecmd"><div class="eh" data-act="go" data-args="${args(['C',c.id,{ro:true}])}"><b class="fn">${esc(fournNom(c))}</b><span class="${enRetard(c)?'orange':''}">${c.statut==='Payé'?'attendue le '+fmtDate(c.livraisonAttendue):'Livraison attendue '+fmtDate(c.livraisonAttendue)}${enRetard(c)?' (dépassée)':''}</span><span class="pill st">${esc(c.statut)}</span>${c.statut==='Expédié'?`<span>Tracking : <b>${esc(c.tracking)||(c.trackingCapture?'capture':'aucun')}</b></span>`:''}<span class="cid">${c.id}</span></div>`;
    lignesDe(c.id).forEach(l=>{
      const nv=l.nouveau==='oui';
      h+=`<div class="eline"><div>${nv?'<span class="tagnew">Nouveau produit</span> ':''}<b>${esc(l.refFournisseur)}</b>${nv?'':` · Réf. CBDOO <b>${esc(l.refCbdoo||'')}</b>`}<b class="qte">${kg(l.quantite)}</b>${colisAttendu(l)?' <span class="orange" style="margin-left:14px">colis attendu</span>':''}</div>
      <div class="l2">${esc(l.type)} · ${nv?'Nouveau produit':'Réassort'} · Batch <b>${esc(l.batch||'')}</b></div></div>`;
    });
    h+='</div>';
  });
  return h;
}

/* E en mode Relier */
function renderRelier(){
  const u=S.ui.relier;const r=rec(u.recId);if(!r)return '';
  const peut=peutModifier('E');
  let h=S.ui.dansParcours?'':`<div class="hdr"><div><h2><span class="let">E ·</span> Commandes attendues <span class="muted small">relier ${r.id}</span></h2></div></div>`;
  h+=`<div class="block ro"><div class="kv"><div class="k">N° réception</div><div><b>${r.id}</b></div><div class="k">Expéditeur</div><div>${esc(r.expediteur)||'<span class="muted">non lu</span>'}</div><div class="k">Date réception</div><div>${fmtDate(r.date)}</div><div class="k">Fournisseur</div><div><select data-change="relierFourn" ${peut?'':'disabled'} style="text-transform:uppercase;font-weight:700"><option value="">${u.fournId?'choisir...':'fournisseur inconnu, choisir...'}</option>${S.fournisseurs.map(f=>`<option value="${f.id}" ${u.fournId===f.id?'selected':''}>${esc(f.nom)}</option>`).join('')}</select></div></div></div>`;
  const cs=u.fournId?S.commandes.filter(c=>c.fournisseurId===u.fournId&&attendueParE(c)).sort((a,b)=>(a.livraisonAttendue||'')<(b.livraisonAttendue||'')?-1:1):[];
  if(!u.fournId)h+='';
  else if(!cs.length)h+=`<p class="empty">Aucune commande attendue pour ${esc(fournisseur(u.fournId).nom)}.</p>`;
  cs.forEach(c=>{
    const on=u.cmdChoisie===c.id;
    h+=`<div class="choix ${on?'on':''}" data-act="relierChoisir" data-args="${args([c.id])}"><input type="radio" name="relier" ${on?'checked':''} ${peut?'':'disabled'}><div style="flex:1"><div class="eh" style="display:flex;flex-wrap:wrap;gap:6px 14px;align-items:baseline"><b>${c.id}</b>${FN(fournNom(c))}<span>Livraison attendue ${fmtDate(c.livraisonAttendue)}</span>${c.tracking?`<span>Tracking : <b>${esc(c.tracking)}</b></span>`:''}</div>
    ${lignesDe(c.id).map(l=>`<div class="small" style="margin-top:3px">${esc(l.refFournisseur)} <b>${kg(l.quantite)}</b>${colisAttendu(l)?' <span class="orange">colis attendu</span>':''}${l.pretAProduire?' <span class="muted">'+esc(l.pretAProduire)+'</span>':''}</div>`).join('')}</div></div>`;
  });
  h+=`<div class="actions">${B({label:'Relier',col:31,act:'relier',qui:['LUMECAV'],actif:!!u.cmdChoisie,raison:'Actif seulement si une commande est sélectionnée'})}${B({label:'Retour à la réception',act:'relierRetour',kind:'sec'})}${!u.fournId||!cs.length?B({label:'Aucune commande',col:32,act:'fAucune',args:[r.id],qui:['LUMECAV'],kind:'sec'}):''}</div>`;
  return h;
}

/* F · Réceptions */
function renderF(){
  if(!peutVoir('F'))return pasVisible('F · Réceptions');
  if(S.arg&&rec(S.arg))return renderFiche(rec(S.arg));
  let h=`<div class="hdr"><div><h2><span class="let">F ·</span> Réceptions</h2></div><div class="actions" style="margin:0">${B({label:'+ Réception',col:26,act:'fNouvelle',qui:['LUMECAV']})}</div></div>`;
  const aRelier=S.receptions.filter(r=>!r.cmdId&&!r.echantillons).sort((a,b)=>a.id<b.id?-1:1);
  const fn=r=>r.fournisseurId?esc(fournisseur(r.fournisseurId).nom):(r.photoEtiquette?'<span class="orange">inconnu</span>':'');
  h+=`<div class="block"><div class="bt"><h3>À relier</h3></div>`;
  if(!aRelier.length)h+='<p class="empty">Aucune réception à relier.</p>';
  aRelier.forEach(r=>{h+=`<div class="rrow" data-act="fOuvrir" data-args="${args([r.id])}"><span class="rid">${r.id}</span><span>${esc(r.expediteur)||'<span class="muted">étiquette à photographier</span>'}</span><span>${fn(r)}</span><span class="muted">${fmtDate(r.date)}</span>${r.colisAbime?'<span class="badge">Colis abîmé</span>':''}</div>`;});
  h+='</div>';
  const toutes=S.receptions.slice().sort((a,b)=>a.id<b.id?1:-1);
  h+=`<div class="block ro"><div class="bt"><h3>Toutes les réceptions</h3></div>`;
  if(!toutes.length)h+='<p class="empty">Aucune réception.</p>';
  toutes.forEach(r=>{h+=`<div class="rrow" data-act="fOuvrir" data-args="${args([r.id])}"><span class="rid">${r.id}</span><span>${esc(r.expediteur)||''}</span><span>${fn(r)}</span><span class="muted">${fmtDate(r.date)}</span>${r.colisAbime?'<span class="badge">Colis abîmé</span>':''}<span class="cid">${r.cmdId?'reliée · '+r.cmdId:(r.echantillons?'Échantillons':'pas encore reliée')}</span></div>`;});
  return h+'</div>';
}
function renderFiche(r){
  const ro=!peutModifier('F')||r.echantillons&&!!r.photosEchantillons;
  const f=r.fournisseurId?fournisseur(r.fournisseurId):null;
  const pretePourSuite=!!r.photoEtiquette&&(!r.colisAbime||!!r.photoCarton)&&!r.cmdId&&!r.echantillons;
  let h=S.ui.dansParcours?'':`<div class="hdr"><div><h2><span class="let">F ·</span> Réception <b>${r.id}</b> ${r.echantillons?'<span class="pill">Échantillons</span>':''}${r.cmdId?`<span class="pill st">${r.cmdId}</span> <a class="small" style="cursor:pointer;text-decoration:underline" data-act="fOuvrir" data-args="${args([r.id])}">G · Réception de commande</a>`:''}</h2></div><div class="actions" style="margin:0">${B({label:'Retour à la liste',act:'fListe',kind:'sec'})}</div></div>`;
  /* colonne 27 : photo étiquette */
  h+=`<div class="block${ro?' ro':''}"><div class="bt"><h3>Photo étiquette d'expédition</h3></div>`;
  h+=camera({key:'etq'+r.id,label:'Prendre la Photo étiquette d\'expédition',reprendre:'Reprendre la photo',col:27,qui:['LUMECAV'],chosen:r.photoEtiquette,files:Object.entries(PHOTOS_ETIQ).map(([k,v])=>[k,v.nom]),act:'fPhotoEtiquette',args:[r.id],actif:!r.cmdId&&!r.echantillons,raison:'Actif tant que la réception n\'est pas reliée'});
  if(r.photoEtiquette)h+=`<div class="kv" style="margin-top:10px"><div class="k">Expéditeur</div><div>${r.lecture==='illisible'?'<span class="orange">étiquette illisible</span>':'<b>'+esc(r.expediteur)+'</b>'}</div><div class="k">Transporteur</div><div>${esc(r.transporteur)||''}</div><div class="k">Fournisseur</div><div>${f?'<b>'+esc(f.nom)+'</b>':'<span class="orange">fournisseur inconnu</span>'}</div></div>`;
  h+='</div>';
  /* colonne 28 : colis abîmé */
  h+=`<div class="block${ro?' ro':''}"><div class="bt"><h3>Colis abîmé</h3></div>`;
  h+=`<label class="check"><input type="checkbox" ${r.colisAbime?'checked':''} ${!ro&&(S.role==='LUMECAV'||S.role==='Admin')&&!r.cmdId&&!r.echantillons?'':'disabled'} data-act="fAbime" data-args="${args([r.id,!r.colisAbime])}"> Colis abîmé</label>`;
  if(r.colisAbime)h+=`<div style="margin-top:6px">${camera({key:'carton'+r.id,label:'Prendre la photo du carton',col:28,qui:['LUMECAV'],chosen:r.photoCarton,files:[['c','carton_'+r.id+'.jpg']],act:'fPhotoCarton',args:[r.id],actif:!r.cmdId&&!r.echantillons})}</div>`;
  h+='</div>';
  /* colonnes 30, 32 */
  if(!r.cmdId){
    h+=`<div class="block${ro?' ro':''}"><div class="bt"><h3>Commande</h3></div>`;
    if(r.echantillons){
      h+=`<div class="kv"><div class="k">Photos échantillons</div><div>${camera({key:'ech'+r.id,label:'Prendre les Photos échantillons',col:32,qui:['LUMECAV'],chosen:r.photosEchantillons,files:[['e','echantillons_'+r.id+'.jpg']],act:'fPhotosEch',args:[r.id],actif:!r.photosEchantillons})}</div></div>`;
    }else{
      if(pretePourSuite)h+=renderGVideo(r,null,!ro,true);
      h+=`<div class="actions">${B({label:'Relier à une commande',col:30,act:'fRelierOuvrir',args:[r.id],qui:['LUMECAV'],actif:pretePourSuite&&!!r.video,raison:!r.video?'Vidéo d\'ouverture d\'abord':(r.photoEtiquette?'Photo du carton obligatoire':'Photo étiquette d\'expédition obligatoire')})}${B({label:'Aucune commande',col:32,act:'fAucune',args:[r.id],qui:['LUMECAV'],kind:'sec',actif:pretePourSuite&&!!r.video,raison:!r.video?'Vidéo d\'ouverture d\'abord':(r.photoEtiquette?'Photo du carton obligatoire':'Photo étiquette d\'expédition obligatoire')})}</div>`;
    }
    h+='</div>';
  }
  return h;
}

/* G · Réception de commande */
function renderGVideo(r,c,peut,enCours){
  let h='';
  h+=`<div class="block${peut&&enCours?'':' ro'}"><div class="bt"><h3>Vidéo d'ouverture</h3></div>`;
  if(r.video)h+=`<span class="file">${esc(r.video)} <span class="op" data-act="simToast" data-args="${args(['Lecture de la vidéo : simulation'])}">lire</span></span>`;
  else if(r.enregistrement)h+=`<span class="rec-video">● Enregistrement en cours</span><div class="actions">${B({label:'Arrêter la Vidéo',col:33,act:'gVideoStop',args:[r.id],qui:['LUMECAV']})}</div>`;
  else h+=`<div class="actions" style="margin-top:0">${B({label:'Enregistrer la Vidéo',col:33,act:'gVideoStart',args:[r.id],qui:['LUMECAV'],actif:enCours,raison:'Actif tant que Statut commande = Réception en cours'})}</div><p class="small muted" style="margin:8px 0 0">Ouvre le colis en filmant, avant de le relier à une commande : c'est le contenu qui dit de quelle commande il s'agit.</p>`;
  h+='</div>';
  return h;
}
function renderGEch(r,peut){
  let h='';
    const e=r.echColis;const lum=peut&&(S.role==='LUMECAV'||S.role==='Admin');
    h+=`<div class="block${echOK(r)?' ro':''}"><div class="bt"><h3>Échantillons dans le colis ?</h3></div><span class="seg${!e&&lum?' next':''}"><button class="${e&&e.oui?'on':''}" ${lum?'':'disabled'} data-act="gEch" data-args="${args([r.id,'oui'])}">oui</button><button class="${e&&!e.oui?'on':''}" ${lum?'':'disabled'} data-act="gEch" data-args="${args([r.id,'non'])}">non</button></span>`;
    if(e&&e.oui)h+=`<div class="form" style="margin-top:10px"><label for="echNb">Nombre d'échantillons</label><input type="number" id="echNb" class="${Number(e.nombre)>0?'':'next'}" value="${esc(e.nombre)}" ${lum?'':'disabled'} data-change="gEchNombre" data-args="${args([r.id])}" style="max-width:120px"><label>Photos échantillons</label><div>${Number(e.nombre)>0?camera({key:'echc'+r.id,label:'Prendre les Photos échantillons',col:37,qui:['LUMECAV'],chosen:e.photo,files:[['e','echantillons_'+r.id+'.jpg']],act:'gEchPhoto',args:[r.id],actif:!e.photo}):'<span class="muted small">après le nombre</span>'}</div><span style="display:none" data-x="${esc(e.nombre)}" style="max-width:100px"></div>`;
    h+='</div>';
  return h;
}
function renderGLigne(l,r,c,peut){
  let h='';
      const clos=!!l.pretAProduire;const grey=clos;
      const nouveau=l.nouveau==='oui';
      h+=`<div class="gline${grey?' grey':''}"><div class="gh">${nouveau?'<span class="tagnew">Nouveau produit</span>':''}<b>${esc(l.refFournisseur)}</b>${nouveau?'':` · Réf. CBDOO <b>${esc(l.refCbdoo||'')}</b>`}<span><b>${kg(l.quantite)}</b></span><span>Batch <b>${esc(l.batch||'')}</b></span>${l.pretAProduire?`<span class="pill ${l.pretAProduire==='Prêt à produire'?'ok':(l.pretAProduire==='Litige'?'ecart':'')}">${esc(l.pretAProduire)}</span>`:''}</div>`;
      if(colisAttendu(l))h+=`<div class="orange">colis attendu</div>`;
      if(l.pretAProduire==='Prêt à produire')h+=`<div class="small">Grammage sachet <b>${grammageTxt(l.grammage)}</b> · ${sachetsTxt(l)}${l.nomProposeDate?` · nom proposé le ${fmtDate(l.nomProposeDate)}`:''} ${l.etiquettesImprimees?`<span class="pill">étiquettes imprimées${l.etiquettesSansRef?(l.etiquettesRecoller?', à recoller':', en attente de la Réf. CBDOO'):''}</span>`:B({label:'Imprimer les étiquettes',col:l.nouveau==='oui'?69:50,act:'jOuvrir',args:[l.id],qui:['LUMECAV']})}</div>`;
      if(l.pretAProduire==='Litige')h+=`<div class="small ecart">Litige : ${esc((l.motifs||[]).join(', '))}${l.nomProposeDate?` · nom proposé le ${fmtDate(l.nomProposeDate)}`:''}</div>`;
      if(l.pretAProduire==='Problème fournisseur')h+=`<div class="small ecart">Problème fournisseur, en attente de la décision de Lukasz</div>`;
      if(l.pretAProduire==='Retour fournisseur')h+=`<div class="small muted">Retour fournisseur, ligne close</div>`;
      if(!l.pretAProduire&&l.presence==='présent'&&etapeH(l)!==1)h+=`<div class="small muted">contrôle en cours, étape ${etapeH(l)==='O'?'nom':etapeH(l)}</div>`;
      h+=`<div class="row">`;
      /* colonne 35 */
      const presOk=peut&&!clos&&(S.role==='LUMECAV'||S.role==='Admin');
      h+=`<div><span class="k">Présent / absent</span><span class="seg${presOk&&!l.presence?' next':''}"><button class="${l.presence==='présent'?'on':''}" ${presOk?'':'disabled'} data-act="gPresence" data-args="${args([l.id,'présent'])}">présent</button><button class="${l.presence==='absent'?'on warn':''}" ${presOk?'':'disabled'} data-act="gPresence" data-args="${args([l.id,'absent'])}">absent</button></span></div>`;
      /* colonne 38 */
      const anaOk=peut&&!clos&&l.presence==='présent'&&['LUMECAV','Karol','Admin'].includes(S.role);
      h+=`<div><span class="k">Analyse Fournisseur OK ?</span><span class="seg${anaOk&&!l.analyse?' next':''}"><button class="${l.analyse==='Reçue OK'?'on':''}" ${anaOk?'':'disabled'} data-act="gAnalyse" data-args="${args([l.id,'Reçue OK'])}">Reçue OK</button><button class="${l.analyse==='Manquante'?'on warn':''}" ${anaOk?'':'disabled'} data-act="gAnalyse" data-args="${args([l.id,'Manquante'])}">Manquante</button></span></div>`;
      /* colonne 39 */
      h+=`<div><span class="k">Analyse</span>${camera({key:'ana'+l.id,label:'Uploader l\'analyse',reprendre:'Remplacer',col:39,qui:['LUMECAV','Karol'],chosen:l.analyseFichier,files:[['f','analyse_'+l.refFournisseur.replace(/\s+/g,'')+'.pdf'],['p','analyse_'+l.refFournisseur.replace(/\s+/g,'')+'.jpg']],act:'gAnalyseFichier',args:[l.id],actif:l.analyse==='Reçue OK'&&!clos,raison:'Actif si Analyse Fournisseur OK ? = Reçue OK'})}</div>`;
      /* colonne 34 */
      h+=`<div><span class="k">Contrôle</span>${B({label:'Contrôler',col:34,act:'gControler',args:[l.id],qui:['LUMECAV'],actif:l.presence==='présent'&&!clos&&analyseFaite(l),raison:l.presence!=='présent'?'Actif seulement si présent':'Analyse fournisseur d\'abord'})}</div>`;
      h+='</div></div>';
  return h;
}
function renderG(){
  if(!peutVoir('G'))return pasVisible('G · Réception de commande');
  const r=S.arg?rec(S.arg):null;
  if(!r||!r.cmdId){
    const rel=S.receptions.filter(x=>x.cmdId).sort((a,b)=>a.id<b.id?1:-1);
    let h=`<h2><span class="let">G ·</span> Réception de commande</h2>`;
    if(!rel.length)h+='<p class="empty">Aucune réception reliée.</p>';
    rel.forEach(x=>{const c=cmd(x.cmdId);h+=`<div class="rrow" data-act="fOuvrir" data-args="${args([x.id])}"><span class="rid">${x.id}</span><span>${esc(fournNom(c))}</span><span class="muted">${fmtDate(x.date)}</span><span class="cid">${x.cmdId} · ${esc(c.statut)}</span></div>`;});
    return h;
  }
  const c=cmd(r.cmdId);const f=fournisseur(c.fournisseurId);
  const peut=peutModifier('G');const enCours=c.statut==='Réception en cours';
  let h=`<div class="hdr"><div><h2><span class="let">G ·</span> Réception de commande <b>${r.id}</b></h2></div><div class="actions" style="margin:0">${B({label:'Retour à la liste',act:'fListe',kind:'sec'})}</div></div>`;
  const blocInfos=`<div class="block ro"><div class="kv"><div class="k">N° commande</div><div><b>${c.id}</b> <span class="pill st">${esc(c.statut)}</span></div><div class="k">Fournisseur</div><div><b>${esc(fournNom(c))}</b></div><div class="k">Date réception</div><div>${fmtDate(r.date)}</div><div class="k">Transporteur</div><div>${esc(r.transporteur)||''}</div><div class="k">Colis abîmé</div><div>${r.colisAbime?'<span class="badge">oui</span>'+(r.photoCarton?' <span class="file">'+esc(r.photoCarton)+'</span>':''):'non'}</div><div class="k">Photo étiquette d'expédition</div><div><span class="file">${esc(r.photoEtiquette||'')}</span></div></div></div>`;
  /* colonne 33 : vidéo */
  h+=renderGVideo(r,c,peut,enCours);
  const ls=lignesG(c.id);
  /* colonne 37 : échantillons dans le colis, avant les produits */
  if(r.video)h+=renderGEch(r,peut);
  /* colonnes 34 à 39 : liste des produits */
  h+=`<div class="block${peut?'':' ro'}"><div class="bt"><h3>Produits</h3></div>`;
  if(r.video&&echOK(r))ls.forEach(l=>{h+=renderGLigne(l,r,c,peut);});
  return h+'</div>'+blocInfos;
}

/* H · Contrôle qualité, une page par ligne produit */
function renderH(){
  if(!peutVoir('H'))return pasVisible('H · Contrôle qualité');
  const l=S.arg?S.lignes.find(x=>x.id===S.arg):null;
  if(!l){
    const enCours=S.lignes.filter(x=>x.presence==='présent'&&cmd(x.cmdId)&&cmd(x.cmdId).statut==='Réception en cours');
    let h=`<h2><span class="let">H ·</span> Contrôle qualité</h2>`;
    if(!enCours.length)h+='<p class="empty">Aucun produit à contrôler.</p>';
    enCours.forEach(x=>{const c=cmd(x.cmdId);h+=`<div class="rrow" data-act="hOuvrir" data-args="${args([x.id])}"><span class="rid">${esc(x.refFournisseur)}</span><span>${esc(fournNom(c))}</span><span>Batch <b>${esc(x.batch||'')}</b></span><span class="cid">${c.id} · ${x.pretAProduire?esc(x.pretAProduire):(etapeH(x)===1?'à contrôler':'en cours')}</span></div>`;});
    return h;
  }
  const c=cmd(l.cmdId);const r=recDeH();const peut=peutModifier('H');const lum=peut&&(S.role==='LUMECAV'||S.role==='Admin');
  const et=etapeH(l);const nouveau=l.nouveau==='oui';
  let h=S.ui.dansParcours?'':`<div class="hdr"><div><h2><span class="let">H ·</span> Contrôle qualité <b>${esc(l.refFournisseur)}</b> ${nouveau?'<span class="tagnew">Nouveau produit</span>':''}</h2></div><div class="actions" style="margin:0">${B({label:'Retour à la réception',act:'hRetour',kind:'sec'})}</div></div>`;
  h+=`<div class="block ro"><div class="kv"><div class="k">Réf. Fournisseur</div><div><b>${esc(l.refFournisseur)}</b></div><div class="k">Batch</div><div><b>${esc(l.batch||'')}</b></div><div class="k">Réf. CBDOO</div><div>${nouveau?'<span class="tagnew">Nom à définir</span>':'<b>'+esc(l.refCbdoo||'')+'</b>'}</div><div class="k">Quantité commandée (kg)</div><div>${kgN(l.quantite)}</div></div></div>`;
  const champCommentaire=`<div class="form" style="margin-top:10px"><label>Commentaire (optionnel)</label>${peut&&['LUMECAV','Lukasz','Admin'].includes(S.role)?`<input type="text" value="${esc(l.commentaire||'')}" data-change="hCommentaire" data-args="${args([l.id])}" style="min-width:260px">`:esc(l.commentaire||'')}</div>`;
  /* verdict */
  if(l.pretAProduire){
    const ok=l.pretAProduire==='Prêt à produire';
    h+=`<div class="block" style="border-color:${ok?'var(--ok)':'var(--orange)'}"><div class="bt"><h3>Verdict</h3></div><div><span class="pill ${ok?'ok':'ecart'}" style="font-size:13px">${esc(l.pretAProduire)}</span>${ok?'':' : '+esc((l.motifs||[]).join(', '))}</div>`;
    if(ok){
      h+=`<div class="kv" style="margin-top:8px"><div class="k">Grammage sachet</div><div>${S.ui.gramEdit===l.id?`<select id="hGram">${[250,500,1000].map(g=>`<option value="${g}" ${l.grammage===g?'selected':''}>${grammageTxt(g)}</option>`).join('')}</select>`:'<b>'+grammageTxt(l.grammage)+'</b>'}</div><div class="k">Sachets</div><div>${sachetsTxt(l)}</div></div>`;
      h+=`<div class="actions">${S.ui.gramEdit===l.id?B({label:'Valider',col:nouveau?68:49,act:'hGrammage',args:[l.id],qui:['Lukasz','LUMECAV']})+B({label:'Annuler',act:'hGrammageEdit',args:[null],kind:'sec'}):B({label:'Modifier le Grammage sachet',col:nouveau?68:49,act:'hGrammageEdit',args:[l.id],qui:['Lukasz','LUMECAV'],kind:'sec',actif:!l.etiquettesImprimees,raison:'Actif avant l\'impression des étiquettes'})}${l.etiquettesImprimees?'':B({label:'Imprimer les étiquettes',col:nouveau?69:50,act:'jOuvrir',args:[l.id],qui:['LUMECAV'],kind:'sec'})}</div>`;
    }
    h+='</div>';
  }
  /* étape 1 : pesée */
  const fait=n=>(et==='fin')||(typeof et==='number'&&et>n)||(et==='O'&&n<=5)||(et===6&&n<=5);
  const ed1=hEnEdition(l.id,1),ed2=hEnEdition(l.id,2),ed3=hEnEdition(l.id,3);const corrigeable=!l.pretAProduire&&lum;
  h+=`<div class="block${et===1||ed1?'':' ro'}" id="etape1"><div class="bt"><h3>Pesée</h3></div>`;
  if((fait(1)||l.quantiteRecue!=null)&&!ed1){
    const m=l.quantiteManquante||0;
    h+=`<div class="kv"><div class="k">Quantité reçue (kg)</div><div class="${m>0?'orange':''}">${kgN(l.quantiteRecue)}</div>${m!==0?`<div class="k">Quantité manquante (kg)</div><div class="orange">${kgN(m)}${m<0?' (quantité en plus)':''}</div>`:''}</div>`;
    if(corrigeable&&!S.ui.hEdit)h+=`<div class="actions">${B({label:'Modifier la pesée',col:nouveau?53:40,act:'hEdit',args:[l.id,1],qui:['LUMECAV'],kind:'sec'})}</div>`;
  }
  if(et===1||ed1)h+=`<div class="form" style="margin-top:6px"><label for="hQte">Quantité reçue (kg)</label><input type="number" id="hQte" class="next" step="0.01" min="0" placeholder="kg" style="max-width:120px" value="${ed1?esc(l.quantiteRecue):''}"></div><div class="actions">${B({label:ed1?'Valider':'Enregistrer la pesée',col:nouveau?53:40,act:'hPesee',args:[l.id],qui:['LUMECAV'],raison:'Actif si la quantité est saisie'})}${ed1?B({label:'Annuler',act:'hEditAnnuler',args:[l.id],kind:'sec'}):''}</div>`;
  h+=champCommentaire;
  h+='</div>';
  /* étape 2 : checklist */
  if(et!==1){
    const rep=(S.ui.hRep||{})[l.id]||{};const qs=questions(l);const act2=et===2||ed2;
    h+=`<div class="block${act2?'':' ro'}" id="etape2"><div class="bt"><h3>Checklist qualité</h3></div>`;
    let prochaine=true;
    qs.forEach(([k,label,opts,bon])=>{
      const v=(l.checklist&&!ed2)?l.checklist[k]:rep[k];
      const manque=act2&&!v;const nx=manque&&prochaine&&lum;if(nx)prochaine=false;
      h+=`<div class="row" style="justify-content:space-between;margin-top:6px"><span class="${manque?'orange':''}">${esc(label)}${l.checklist&&!ed2&&v!==bon?' <span class="ecart">à revoir</span>':''}</span><span class="seg${nx?' next':''}">${opts.map(o=>`<button class="${v===o?'on':''}" ${lum&&act2?'':'disabled'} data-act="hRep" data-args="${args([l.id,k,o])}">${esc(o)}</button>`).join('')}</span></div>`;
    });
    if(act2)h+=`<div class="actions">${B({label:ed2?'Valider':'Enregistrer la checklist',col:nouveau?56:43,act:'hChecklist',args:[l.id],qui:['LUMECAV'],actif:qs.every(q=>rep[q[0]]),raison:'Actif si toutes les questions ont une réponse'})}${ed2?B({label:'Annuler',act:'hEditAnnuler',args:[l.id],kind:'sec'}):''}</div>`;
    else if(l.checklist&&corrigeable&&!S.ui.hEdit)h+=`<div class="actions">${B({label:'Modifier la checklist',col:nouveau?56:43,act:'hEdit',args:[l.id,2],qui:['LUMECAV'],kind:'sec'})}</div>`;
    h+='</div>';
  }
  /* étape 3 : sachet par sachet */
  if(typeof et==='number'&&et>=3||et==='O'||et==='fin'){
    const act3=et===3||ed3;const v=act3?(S.ui.hSach||{})[l.id]:l.sachetsDiff;
    h+=`<div class="block${act3?'':' ro'}" id="etape3"><div class="bt"><h3>Sachet par sachet</h3></div><div class="row" style="justify-content:space-between"><span>Différence de qualité entre les sachets fournisseur ?</span><span class="seg${act3&&!v&&lum?' next':''}"><button class="${v==='oui'?'on warn':''}" ${lum&&act3?'':'disabled'} data-act="hSachetsChoix" data-args="${args([l.id,'oui'])}">oui</button><button class="${v==='non'?'on':''}" ${lum&&act3?'':'disabled'} data-act="hSachetsChoix" data-args="${args([l.id,'non'])}">non</button></span></div>`;
    if(act3)h+=`<div class="form" style="margin-top:8px"><label for="hSachCom">Commentaire${v==='oui'?' (obligatoire)':''}</label><input type="text" id="hSachCom" class="${v==='oui'?'next':''}" value="${ed3?esc(l.sachetsCom||''):''}"></div><div class="actions">${B({label:ed3?'Valider':'Enregistrer',col:nouveau?57:44,act:'hSachets',args:[l.id],qui:['LUMECAV'],actif:!!v,raison:'Actif si oui ou non est choisi'})}${ed3?B({label:'Annuler',act:'hEditAnnuler',args:[l.id],kind:'sec'}):''}</div>`;
    else{if(l.sachetsCom)h+=`<div class="small muted" style="margin-top:6px">${esc(l.sachetsCom)}</div>`;if(l.sachetsDiff&&corrigeable&&!S.ui.hEdit)h+=`<div class="actions">${B({label:'Modifier',col:nouveau?57:44,act:'hEdit',args:[l.id,3],qui:['LUMECAV'],kind:'sec'})}</div>`;}
    h+='</div>';
  }
  /* étape 4 : photo */
  if(typeof et==='number'&&et>=4||et==='O'||et==='fin'){
    h+=`<div class="block${et===4?'':' ro'}" id="etape4"><div class="bt"><h3>Photo</h3></div>`;
    h+=camera({key:'hph'+l.id,label:'Prendre la Photo produit ouvert',reprendre:l.pretAProduire?null:'Reprendre la photo',col:nouveau?58:45,qui:['LUMECAV'],chosen:l.photoProduit,files:[['p',`produit_${l.batch||l.refFournisseur}.jpg`]],act:'hPhoto',args:[l.id],actif:et===4||!l.pretAProduire});
    if(!nouveau&&et===4)h+=`<div class="actions">${B({label:'Valider le contrôle qualité',col:45,act:'hTerminer',args:[l.id],qui:['LUMECAV'],actif:!!l.photoProduit,raison:'Actif seulement si pesée, checklist, question sachets et photo sont faites'})}</div>`;
    h+='</div>';
  }
  /* étape 5 : caractéristiques (nouveau produit) */
  if(nouveau&&(et===5||et==='O'||et===6||et==='fin')&&l.photoProduit){
    h+=`<div class="block${et===5?'':' ro'}" id="etape5"><div class="bt"><h3>Caractéristiques</h3></div>`;
    if(et===5)h+=`<div class="form">${CARACS.map(([k,lab])=>`<label for="hc_${k}">${lab}</label><input type="text" id="hc_${k}" class="next">`).join('')}</div><div class="actions">${B({label:'Enregistrer les caractéristiques',col:59,act:'hCaracs',args:[l.id],qui:['LUMECAV'],raison:'Actif si les 5 champs sont remplis'})}</div>`;
    else h+=`<div class="kv">${CARACS.map(([k,lab])=>`<div class="k">${lab}</div><div>${esc(l.caracteristiques?l.caracteristiques[k]:'')}</div>`).join('')}</div>`;
    h+='</div>';
  }
  /* étape nom (O) et 6 : proposer le nom */
  if(nouveau&&(et==='O'||et===6||et==='fin')&&l.caracteristiques){
    h+=`<div class="block${et==='O'||et===6?'':' ro'}" id="etape6"><div class="bt"><h3>Nom proposé</h3></div>`;
    if(et==='O'){if(!S.ui.dansParcours)h+=`<div class="actions" style="margin-top:0">${B({label:'Choisir le nom',col:61,act:'oOuvrirPour',args:[l.id],qui:['LUMECAV']})}</div>`;}
    else{
      h+=`<div class="kv"><div class="k">Nom proposé</div><div><b>${esc(l.nomPropose.nom)}</b></div>${l.nomProposeDate?`<div class="k">Contrôle validé</div><div>le ${fmtDate(l.nomProposeDate)}</div>`:''}</div>`;
    }
    if(et===6)h+=`<div class="actions">${B({label:'Valider le contrôle qualité',col:62,act:'hProposerNom',args:[l.id],qui:['LUMECAV']})}</div>`;
    h+='</div>';
  }
  return h;
}
A.hOuvrir=ligneId=>{const l=S.lignes.find(x=>x.id===ligneId);if(!l)return;const r=S.receptions.filter(x=>x.cmdId===l.cmdId).pop();S.ui.hRec=r?r.id:null;S.screen='H';S.arg=ligneId;};
A.oOuvrirPour=ligneId=>{S.ui.oPour=ligneId;S.screen='O';S.arg=null;};

/* O · Noms proposés */
function renderO(){
  if(!peutVoir('O'))return pasVisible('O · Noms proposés');
  const l=S.ui.oPour?S.lignes.find(x=>x.id===S.ui.oPour):null;
  const peut=peutModifier('O');
  let h=S.ui.dansParcours?(l?'':`<div class="actions" style="margin:0 0 10px">${B({label:'Ajouter un nom',col:60,act:'oAjouterOuvrir',qui:['Gauthier','Lukasz']})}</div>`):`<div class="hdr"><div><h2><span class="let">O ·</span> Noms proposés${l?` <span class="muted small">pour ${esc(l.refFournisseur)} · Batch ${esc(l.batch||'')}</span>`:''}</h2></div><div class="actions" style="margin:0">${l?B({label:'Retour au contrôle',act:'oRetourH',args:[l.id],kind:'sec'}):B({label:'Ajouter un nom',col:60,act:'oAjouterOuvrir',qui:['Gauthier','Lukasz']})}</div></div>`;
  if(S.ui.oAjout&&!l)h+=`<div class="block" style="border-color:var(--ink)"><h3>Nouveau nom</h3><div class="form"><label for="oNom">Nom</label><input type="text" id="oNom"><label for="oOrigine">Origine</label><select id="oOrigine"><option>nouveau nom</option><option>nom recyclé d'un produit en rupture</option></select></div><div class="actions">${B({label:'Ajouter',col:60,act:'oAjouter',qui:['Gauthier','Lukasz']})}${B({label:'Annuler',act:'oAjouterFermer',kind:'sec'})}</div></div>`;
  h+=`<div class="block"><table class="t"><tr><th>Nom</th>${l?'':'<th>Origine</th><th>Ajouté par</th><th>Date</th>'}<th></th></tr>`;
  S.noms.forEach(n=>{
    const pris=!!n.batch;
    h+=`<tr${pris?' class="grey" style="color:#9aa295"':''}><td><b>${esc(n.nom)}</b>${pris?` <span class="small">choisi · Batch ${esc(n.batch)}</span>`:''}</td>${l?'':`<td>${esc(n.origine)}</td><td>${esc(n.ajoutePar)}</td><td>${fmtDate(n.date)}</td>`}<td>${l?(pris?'':B({label:'Choisir ce nom',col:61,act:'oChoisir',args:[l.id,n.id],qui:['LUMECAV']})):(pris?'':B({label:'Retirer',col:60,act:'oRetirer',args:[n.id],qui:['Gauthier','Lukasz'],kind:'sec'}))}</td></tr>`;
  });
  h+='</table></div>';
  if(l)h+=`<div class="block"><h3>Autre nom</h3><div class="form"><label for="oAutre">Nom</label><input type="text" id="oAutre"></div><div class="actions">${B({label:'Proposer ce nom',col:61,act:'oProposer',args:[l.id],qui:['LUMECAV']})}</div></div>`;
  return h;
}
A.oRetourH=ligneId=>{S.ui.oPour=null;S.screen='H';S.arg=ligneId;};

/* I · Litiges */
function renderI(){
  if(!peutVoir('I'))return pasVisible('I · Litiges');
  const peut=peutModifier('I');
  let ls=S.lignes.filter(l=>['Litige','Problème fournisseur'].includes(l.pretAProduire)).sort((a,b)=>(a.controleLe||'')<(b.controleLe||'')?-1:1);
  if(S.ui.iOnly)ls=ls.filter(l=>l.id===S.ui.iOnly);
  let h=S.ui.iOnly?'':`<h2><span class="let">I ·</span> Litiges</h2>`;
  if(!ls.length)h+='<p class="empty">Aucun litige.</p>';
  ls.forEach(l=>{
    const c=cmd(l.cmdId);const r=S.receptions.filter(x=>x.cmdId===c.id).pop();const pb=l.pretAProduire==='Problème fournisseur';
    h+=`<div class="block" style="border-color:${pb?'var(--auto)':'var(--orange)'}"><div class="bt"><h3>${esc(l.refFournisseur)} <span class="pill ecart">${esc(l.pretAProduire)}</span>${l.nouveau==='oui'?' <span class="tagnew">Nouveau produit</span>':''}</h3></div>`;
    h+=`<div class="kv"><div class="k">Batch</div><div><b>${esc(l.batch||'')}</b>${l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?' · Réf. CBDOO <b>'+esc(l.refCbdoo)+'</b>':''}</div><div class="k">Motifs</div><div class="ecart">${esc((l.motifs||[]).join(', '))}</div><div class="k">Colis abîmé</div><div>${r&&r.colisAbime?'<span class="badge">oui</span>':'non'}</div><div class="k">Quantité commandée (kg)</div><div>${kgN(l.quantite)}</div><div class="k">Quantité reçue (kg)</div><div class="${Number(l.quantiteRecue)<Number(l.quantite)?'orange':''}">${kgN(l.quantiteRecue)}</div><div class="k">Checklist</div><div class="small">${questions(l).map(([k,lab,o,bon])=>`${esc(lab)} : <b class="${l.checklist&&l.checklist[k]!==bon?'ecart':''}">${esc(l.checklist?l.checklist[k]:'')}</b>`).join(' · ')}</div><div class="k">Sachets fournisseur</div><div>${esc(l.sachetsDiff||'')}${l.sachetsCom?' · '+esc(l.sachetsCom):''}</div><div class="k">Commentaire LUMECAV</div><div>${esc(l.commentaire||'')||'<span class="muted">aucun</span>'}</div><div class="k">Photo produit ouvert</div><div><span class="file">${esc(l.photoProduit||'')}</span></div><div class="k">Vidéo</div><div>${r&&r.video?`<span class="file">${esc(r.video)}</span>`:''}</div>${l.commentaireLukasz?`<div class="k">Commentaire Lukasz</div><div>${esc(l.commentaireLukasz)}</div>`:''}</div>`;
    if(peut){
      h+=`<div class="form" style="margin-top:10px"><label for="iCom_${l.id}">Commentaire</label><input type="text" id="iCom_${l.id}" value="${esc((S.ui.iCom||{})[l.id]||'')}" data-change="iCom" data-args="${args([l.id])}"></div>`;
      h+=`<div class="actions">${B({label:'Prêt à produire',col:l.nouveau==='oui'?67:48,act:'iTrancher',args:[l.id,'Prêt à produire'],qui:['Lukasz']})}${pb?'':B({label:'Problème fournisseur',col:l.nouveau==='oui'?67:48,act:'iTrancher',args:[l.id,'Problème fournisseur'],qui:['Lukasz'],kind:'sec'})}${B({label:'Retour fournisseur',col:l.nouveau==='oui'?67:48,act:'iTrancher',args:[l.id,'Retour fournisseur'],qui:['Lukasz'],kind:'danger'})}</div>`;
    }
    h+='</div>';
  });
  return h;
}

/* J · Étiquettes */
function etiquette(l,n,N,poids){
  const sansRef=!l.refCbdoo||l.refCbdoo==='Nom à proposer';
  return `<div class="etq"><div class="${sansRef?'muted':''}">${sansRef?'Réf. CBDOO à venir':esc(l.refCbdoo)}</div><div>Batch <b>${esc(l.batch||'')}</b></div><div>${poids>=1000?(poids/1000).toLocaleString('fr-FR')+' kg':poids+' g'}</div><div>${n}/${N}</div><div class="qr">QR</div></div>`;
}
function renderJ(){
  if(!peutVoir('J'))return pasVisible('J · Étiquettes');
  const peut=peutModifier('J');
  let ls=S.lignes.filter(l=>l.pretAProduire==='Prêt à produire'&&l.grammage);
  if(S.arg)ls=ls.filter(l=>l.id===S.arg);
  ls.sort((a,b)=>(a.etiquettesImprimees?1:0)-(b.etiquettesImprimees?1:0));
  let h=S.ui.dansParcours?'':`<div class="hdr"><div><h2><span class="let">J ·</span> Étiquettes</h2></div><div class="actions" style="margin:0">${S.ui.jRetourL?B({label:'Retour au batch',act:'go',args:['L',S.ui.jRetourL],kind:'sec'}):''}${S.ui.jRetourG?B({label:'Retour à la réception',act:'fOuvrir',args:[S.ui.jRetourG],kind:'sec'}):''}</div></div>`;
  if(!ls.length)h+='<p class="empty">Aucun batch Prêt à produire.</p>';
  ls.forEach(l=>{
    const c=cmd(l.cmdId);const sc=sachets(l);const N=sc.n+(sc.reste?1:0);const sansRef=!l.refCbdoo||l.refCbdoo==='Nom à proposer';
    h+=`<div class="block${l.etiquettesImprimees?' ro':''}"><div class="bt"><h3>${esc(l.refFournisseur)} · Batch ${esc(l.batch||'')}${l.nouveau==='oui'?' <span class="tagnew">Nouveau produit</span>':''}</h3></div>`;
    h+=`<div class="kv"><div class="k">Réf. CBDOO</div><div>${sansRef?'<span class="orange">en attente de la Réf. CBDOO</span>':'<b>'+esc(l.refCbdoo)+'</b>'}</div><div class="k">Grammage sachet</div><div>${grammageTxt(l.grammage)}</div><div class="k">Sachets</div><div>${sachetsTxt(l)}</div><div class="k">N° commande</div><div>${c.id} · ${esc(fournNom(c))}</div></div>`;
    h+=`<div style="margin-top:10px;display:flex;gap:10px;flex-wrap:wrap">${etiquette(l,1,N,l.grammage)}${sc.reste?etiquette(l,N,N,sc.reste):''}</div>`;
    if(!l.etiquettesImprimees&&sansRef&&l.nouveau==='oui'){
      if(l.attendNom)h+=`<div class="note"><b>En attente du nom.</b> CBDOO est prévenu : dès que le nom est validé, tu imprimes une seule fois, avec la Réf. CBDOO.</div>`;
      else h+=`<div class="note"><b>Le nom n'est pas encore choisi.</b> Appelle CBDOO : s'il peut l'être maintenant, tu imprimes une seule fois et tu n'as rien à recoller.</div>`;
      h+=`<div class="actions">${l.attendNom?'':B({label:'Attendre le nom',col:69,act:'jAttendreNom',args:[l.id],qui:['LUMECAV']})}${B({label:'Imprimer sans nom',col:69,act:'jImprimer',args:[l.id],qui:['LUMECAV'],kind:l.attendNom?'sec':undefined})}</div>`;
    }else if(!l.etiquettesImprimees){
      h+=`<div class="actions">${B({label:'Imprimer',col:l.nouveau==='oui'?69:50,act:'jImprimer',args:[l.id],qui:['LUMECAV']})}</div>`;
    }else{
      const sa=S.sachets.filter(x=>x.ligneId===l.id).sort((a,b)=>a.n-b.n);
      h+=`<div class="small" style="margin-top:8px">Imprimées le ${fmtDate(l.etiquettesImprimees)}${l.etiquettesSansRef?(l.etiquettesRecoller?' · réimprimées avec la Réf. CBDOO, étiquettes à recoller':' · sans Réf. CBDOO, Batch mis de côté dans un carton'):''}</div>`;
      if(!l.sachetsEtiquetes)h+=`<div class="note" style="margin-top:10px"><b>Colle une étiquette sur chaque sachet.</b> Confirme quand c'est fait pour passer au produit suivant.</div><div class="actions">${B({label:'Tous les sachets sont étiquetés',col:l.nouveau==='oui'?69:51,act:'jSachetsEtiquetes',args:[l.id],qui:['LUMECAV']})}</div>`;
      else h+=`<div class="small ok" style="margin-top:6px">Tous les sachets étiquetés le ${fmtDate(l.sachetsEtiquetes)}</div>`;
      if(l.etiquettesSansRef)h+=`<div class="actions">${B({label:'Imprimer',col:75,act:'jReimprimerRef',args:[l.id],qui:['LUMECAV'],actif:!sansRef&&!l.etiquettesRecoller,raison:l.etiquettesRecoller?'Rien à réimprimer':'Actif seulement à Nom validé'})}</div>`;
      h+=`<table class="t" style="margin-top:8px"><tr><th>Sachet</th><th>Poids</th><th>Réf. CBDOO</th><th>QR code</th><th>Lieu</th><th></th></tr>${sa.map(x=>`<tr><td><b>${x.n}/${x.N}</b></td><td>${x.poids>=1000?(x.poids/1000).toLocaleString('fr-FR')+' kg':x.poids+' g'}</td><td>${x.refCbdoo?esc(x.refCbdoo):'<span class="muted">à venir</span>'}</td><td class="small muted">${esc(x.qr)}</td><td>${esc(x.lieu)}</td><td>${peut?B({label:'Réimprimer',col:50,act:'jReimprimer',args:[x.id],qui:['LUMECAV']}):''}${x.reimpressions?` <span class="small muted">×${x.reimpressions}</span>`:''}</td></tr>`).join('')}</table>`;
    }
    h+='</div>';
  });
  return h;
}

/* K · Fiches produit */
function renderK(){
  if(!peutVoir('K'))return pasVisible('K · Fiches produit');
  const l=S.arg?S.lignes.find(x=>x.id===S.arg):null;
  if(l&&l.ficheProduit)return renderFicheProduit(l);
  const fs=fiches();
  const ong=S.ui.kOnglet||'fiches';
  let h=`<h2><span class="let">K ·</span> Produits</h2><div class="tabs">${[['fiches','Fiches produit'],['noms','Noms proposés']].map(([k,l])=>`<button class="${ong===k?'cur':''}" data-act="kOnglet" data-args="${args([k])}">${l}</button>`).join('')}</div>`;
  if(ong==='noms'){const save={screen:S.screen,oPour:S.ui.oPour};S.screen='O';S.ui.oPour=null;S.ui.dansParcours=true;try{h+=renderO();}finally{S.screen=save.screen;S.ui.oPour=save.oPour;S.ui.dansParcours=false;}return h;}
  h+=`<div class="kanban" style="grid-auto-columns:minmax(200px,1fr)">`;
  STATUTS_FICHE.forEach(st=>{
    const cs=fs.filter(x=>x.ficheProduit.statut===st);
    h+=`<div class="kcol"><h4>${esc(st)}<span>${cs.length}</span></h4>`;
    cs.forEach(x=>{const c=cmd(x.cmdId);const d=x.ficheProduit.statutDepuis?diffDays(S.date,x.ficheProduit.statutDepuis):0;
      h+=`<div class="kcard" data-act="kOuvrir" data-args="${args([x.id])}"><div class="cid">${x.refCbdoo&&x.refCbdoo!=='Nom à proposer'?esc(x.refCbdoo):esc(x.nomPropose?x.nomPropose.nom:x.refFournisseur)}</div><div>${esc(x.refFournisseur)} · Batch ${esc(x.batch||'')}</div><div class="cd">${esc(fournNom(c))} · ${c.id}</div><div class="cd">Nom proposé : ${esc(x.nomPropose?x.nomPropose.nom:'')}</div><div class="cd">${x.caracteristiques?CARACS.map(([k])=>esc(x.caracteristiques[k])).join(', '):''}</div><div class="cd"><span class="file">${esc(x.photoProduit||'')}</span></div><div class="cd">${esc(x.ficheProduit.thread||'')}</div><div class="cd ${d>=1&&st!=='Terminé'?'orange':''}">Statut depuis ${d} jour${d>1?'s':''}</div></div>`;});
    if(!cs.length)h+='<div class="cd" style="color:#a3aa9f;font-size:11.5px">vide</div>';
    h+='</div>';
  });
  return h+'</div>';
}
function renderFicheProduit(l){
  const f=l.ficheProduit;const c=cmd(l.cmdId);const peut=peutModifier('K');const st=f.statut;
  const nom=l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?l.refCbdoo:(l.nomPropose?l.nomPropose.nom:l.refFournisseur);
  let h=S.ui.dansParcours?'':`<div class="hdr"><div><h2><span class="let">K ·</span> Fiche produit <b>${esc(nom)}</b> <span class="pill st">${esc(st)}</span></h2></div><div class="actions" style="margin:0">${B({label:'Retour au kanban',act:'go',args:['K'],kind:'sec'})}</div></div>`;
  h+=`<div class="block ro"><div class="kv"><div class="k">Réf. Fournisseur</div><div>${esc(l.refFournisseur)} · Batch <b>${esc(l.batch||'')}</b> · ${esc(fournNom(c))} · ${c.id}</div><div class="k">Nom proposé</div><div><b>${esc(l.nomPropose?l.nomPropose.nom:'')}</b> <span class="small muted">${esc(l.nomPropose?l.nomPropose.origine:'')}</span></div><div class="k">Caractéristiques</div><div>${l.caracteristiques?CARACS.map(([k,lab])=>`${lab} : <b>${esc(l.caracteristiques[k])}</b>`).join(' · '):''}</div><div class="k">Photo produit ouvert</div><div><span class="file">${esc(l.photoProduit||'')}</span></div><div class="k">Thread Slack produit</div><div>${esc(f.thread||'')}</div>${l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?`<div class="k">Réf. CBDOO</div><div><b>${esc(l.refCbdoo)}</b></div>`:''}${f.lienWP?`<div class="k">Lien fiche WordPress</div><div>${S.ui.kLienEdit===l.id?`<input type="text" id="kLienCorr" class="next" value="${esc(f.lienWP)}" style="min-width:320px"> ${B({label:'Enregistrer',col:84,act:'kLienCorriger',args:[l.id],qui:['Gauthier','Lukasz']})}${B({label:'Annuler',act:'kLienEdit',args:[null],kind:'sec'})}`:`<a href="${esc(f.lienWP)}" target="_blank" rel="noopener">${esc(f.lienWP)}</a> · ID produit WooCommerce <b>${esc(f.idWoo)}</b> ${STATUTS_FICHE.indexOf(f.statut)<STATUTS_FICHE.indexOf('En ligne')?B({label:'Modifier le lien',col:84,act:'kLienEdit',args:[l.id],qui:['Gauthier','Lukasz'],kind:'sec'}):''}`}</div>`:''}</div></div>`;
  /* colonne 74 */
  if(st==='Caractéristiques remplies'){
    const recycle=l.nomPropose&&/recycl/i.test(l.nomPropose.origine);
    h+=`<div class="block"><div class="bt"><h3>Nom validé</h3></div><div class="form"><label for="kRef">Réf. CBDOO</label><input type="text" id="kRef" class="next" value="${esc((S.ui.kRef||{})[l.id]||(l.nomPropose?l.nomPropose.nom.toUpperCase():''))}" data-change="kRef" data-args="${args([l.id])}"></div>${S.ui.kErreur?`<div class="note">${esc(S.ui.kErreur)}</div>`:''}<div class="actions">${B({label:'Nom validé',col:74,act:'kNomValide',args:[l.id],qui:['Gauthier','Lukasz'],raison:'Actif seulement si la Réf. CBDOO est remplie'})}</div></div>`;
  }
  /* colonne 84 */
  if(st==='Nom validé'){
    const lien=(S.ui.kLien||{})[l.id]||'';const id=idWooDepuisLien(lien);
    h+=`<div class="block"><div class="bt"><h3>Fiche rédigée</h3></div><div class="form"><label for="kLien">Lien fiche WordPress</label><input type="text" id="kLien" class="${id?'':'next'}" value="${esc(lien)}" data-change="kLien" data-args="${args([l.id])}" placeholder="https://cbdoo.fr/produit/..."><label>ID produit WooCommerce</label><div>${lien?(id?'<b>'+esc(id)+'</b>':'<span class="orange">aucun produit WooCommerce trouvé pour ce lien</span>'):'<span class="muted">retrouvé à partir du lien</span>'}</div></div><div class="actions">${B({label:'Fiche rédigée',col:84,act:'kFicheRedigee',args:[l.id],qui:['Gauthier','Lukasz'],actif:!!id,raison:'Actif seulement si le lien est collé et l\'ID produit WooCommerce retrouvé'})}</div></div>`;
  }
  /* colonne 85 */
  if(f.verifIA){
    const ok=!f.verifIA.points.length;
    h+=`<div class="block ro"><div class="bt"><h3>Vérification IA de la description</h3></div><div>${ok?'<span class="ok">OK</span>':'<span class="ecart">Points signalés : '+esc(f.verifIA.points.join(', '))+'</span>'} <span class="small muted">le ${fmtDate(f.verifIA.date)}</span></div>${ok?'':`<div class="actions">${B({label:'Relancer la vérification',col:85,act:'kRelancerVerif',args:[l.id],qui:['Gauthier'],kind:'sec'})}</div>`}</div>`;
  }
  /* colonne 86 */
  if(st==='Fiche rédigée')h+=`<div class="block"><div class="bt"><h3>Photos</h3></div><div class="actions" style="margin-top:0">${B({label:'Photos OK',col:86,act:'kPhotosOK',args:[l.id],qui:['Karol','Lukasz']})}</div></div>`;
  /* colonnes 87, 88, 89 */
  if(['Photos OK','En ligne','Terminé'].includes(st)&&f.prix){
    const etat=f.prixEtat;const editK=etat==='à proposer'&&peut&&['Karol','Admin'].includes(S.role);const editL=etat==='proposé'&&peut&&['Lukasz','Admin'].includes(S.role);
    h+=`<div class="block${etat==='validé'?' ro':''}"><div class="bt"><h3>Prix de vente</h3></div><div class="small muted" style="margin-bottom:6px">Catégorie de prix ${esc(l.categorie)} · Prix d'achat / g ${prixG(l.prix)}</div><table class="t"><tr>${VARIATIONS.map(v=>`<th>${v} g</th>`).join('')}</tr><tr>${VARIATIONS.map(v=>{const px=Number((S.ui.kPrix&&S.ui.kPrix[l.id]&&S.ui.kPrix[l.id][v]!=null)?S.ui.kPrix[l.id][v]:f.prix[v]);return `<td>${editK||editL?`<input type="number" step="0.01" id="kp_${v}" class="next" value="${(S.ui.kPrix&&S.ui.kPrix[l.id]&&S.ui.kPrix[l.id][v]!=null)?S.ui.kPrix[l.id][v]:f.prix[v]}" style="max-width:80px" data-change="kPrix" data-args="${args([l.id,v])}">`:eur(f.prix[v])}<div class="small muted">${px>0?(px/v).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €/g':''}</div></td>`;}).join('')}</tr></table><div class="small" style="margin-top:6px">${etat==='à proposer'?'':(etat==='proposé'?'<span class="orange">en attente</span>':`<span class="ok">validés</span>`)}</div>`;
    if(etat==='à proposer')h+=`<div class="actions">${B({label:'Valider les prix',col:87,act:'kProposerPrix',args:[l.id],qui:['Karol'],raison:'Actif si chaque variation a un prix'})}</div>`;
    if(etat==='proposé')h+=`<div class="actions">${B({label:'Valider les prix',col:88,act:'kValiderPrix',args:[l.id],qui:['Lukasz']})}</div>`;
    h+='</div>';
  }
  if(st==='Photos OK')h+=`<div class="block"><div class="bt"><h3>Mise en ligne</h3></div><div class="actions" style="margin-top:0">${B({label:'En ligne',col:89,act:'kEnLigne',args:[l.id],qui:['Karol','Lukasz'],actif:f.prixEtat==='validé',raison:'Actif seulement si les prix sont validés'})}</div></div>`;
  /* colonne 91 */
  if(st==='En ligne')h+=`<div class="block"><div class="bt"><h3>Terminé</h3></div><div class="actions" style="margin-top:0">${B({label:'Terminé',col:91,act:'kTermine',args:[l.id],qui:['Karol','Lukasz']})}</div></div>`;
  /* colonne 92 */
  if(f.controle2){
    const ok=!f.controle2.points.length;
    h+=`<div class="block ro"><div class="bt"><h3>Second contrôle IA de la fiche</h3></div><div>${ok?'<span class="ok">OK</span>':'<span class="ecart">Points signalés : '+esc(f.controle2.points.join(', '))+'</span>'} <span class="small muted">le ${fmtDate(f.controle2.date)}</span></div>${ok?'':`<div class="actions">${B({label:'Relancer le contrôle',col:92,act:'kRelancerControle',args:[l.id],qui:['Karol'],kind:'sec'})}</div>`}</div>`;
  }
  return h;
}

/* L · Stock */
function bandeauDerniers(){const ds=Object.keys(S.derniersSachets);if(!ds.length)return '';return `<div class="note" style="border-left-color:var(--auto)"><b>Derniers sachets</b> : ${ds.map(r=>esc(r)+' : '+nonVides(r).length+' sachet(s) restant(s)').join(' · ')}</div>`;}
function renderL(){
  if(!peutVoir('L'))return pasVisible('L · Stock');
  const peut=peutModifier('L');
  if(S.arg&&String(S.arg).startsWith('ref:'))return renderLRef(S.arg.slice(4));
  const lb=S.arg?S.lignes.find(x=>x.id===S.arg):null;if(lb)return renderLBatch(lb);
  const ong=S.ui.lOnglet||'stock';
  let h=`<h2><span class="let">L ·</span> Stock</h2>`;
  h+=`<div class="tabs">${[['stock','Stock'],['ventes','Ventes'],['smallbud','Small bud'],['listes','À ramener / à recommander'],['plan','Plan du box'],['box','Box produit']].map(([k,l])=>`<button class="${ong===k?'cur':''}" data-act="lOnglet" data-args="${args([k])}">${l}</button>`).join('')}</div>`;
  if(ong==='box'){const save=S.screen;S.screen='P';S.ui.dansParcours=true;try{h+=renderP();}finally{S.screen=save;S.ui.dansParcours=false;}return h;}
  h+=bandeauDerniers();
  const refs=refsStock().filter(r=>!r.startsWith('Batch '));
  if(ong==='stock'){
    const risque=refs.filter(r=>rupture(r).risque);
    if(risque.length)h+=`<div class="note"><b>À risque</b> : ${risque.map(r=>esc(r)+' (rupture estimée '+fmtDate(rupture(r).date)+')').join(' · ')}</div>`;
    const rows=refs.map(r=>({r,ru:rupture(r)})).sort((a,b)=>{const da=a.ru.date||'9999',db=b.ru.date||'9999';return da<db?-1:da>db?1:(a.r<b.r?-1:1);});
    h+=`<div class="block"><div class="bt"><h3>Par Réf. CBDOO</h3></div><table class="t"><tr><th>Réf. CBDOO</th><th>Total (g)</th><th>Local (g)</th><th>Box (g)</th><th>Sachets</th><th>Emplacement local</th><th>Dernier Batch</th><th>Catégorie</th><th>Small bud (g)</th><th>Rupture estimée</th><th>Théorique (g)</th></tr>`;
    rows.forEach(({r,ru})=>{const rupt=enRupture(r)||stockTotal(r)<=0;const l=dernierBatchRef(r);const empl=S.emplacements[r];const marq=[];if(rupt)marq.push('<span class="badge" style="background:#f6d3c4;color:#8a3b1a;border-color:#c26a3b">rupture'+(S.ruptures[r]?' depuis le '+fmtDate(S.ruptures[r].date):'')+'</span>');if(aRamener().some(x=>x.ref===r))marq.push('<span class="badge">à ramener du box</span>');if(aRecommanderListe().some(x=>x.ref===r))marq.push('<span class="badge">à recommander</span>');if(S.promos[r])marq.push('<span class="pill">promo</span>');
      h+=`<tr class="${rupt?'orange':''}"><td><a style="cursor:pointer;text-decoration:underline;font-weight:700" data-act="lRef" data-args="${args([r])}">${esc(r)}</a>${marq.length?'<div style="margin-top:3px">'+marq.join(' ')+'</div>':''}</td><td><b>${stockTotal(r)}</b></td><td>${stockLocal(r)}</td><td>${stockBox(r)}</td><td class="small">local ${nbSachets(r,'En stock local')} · box ${nbSachets(r,'Au box')} · vides ${nbSachets(r,'Vide')}</td><td>${empl?esc(empl):(peut&&S.role==='LUMECAV'?`<input type="text" id="empl_${esc(r)}" class="next" style="max-width:80px" placeholder="A-05"> ${B({label:'Enregistrer',col:94,act:'lEmplacementEnregistrer',args:[r],qui:['LUMECAV']})}`:'<span class="muted">à saisir</span>')}</td><td>${l?esc(l.batch):''}</td><td>${l?esc(l.categorie):''}</td><td>${S.smallBud[r]?S.smallBud[r].poids:''}</td><td class="${ru.risque?'orange':''}">${ru.date?fmtDate(ru.date)+' <span class="small muted">('+ru.jours+' j, '+ru.vitesse+' g/j)</span>':'<span class="muted">pas de vitesse</span>'}</td><td>${stockTheorique(r)}${stockTheorique(r)!==stockTotal(r)?` <span class="small muted">écart ${stockTotal(r)-stockTheorique(r)}</span>`:''}</td></tr>`;});
    h+='</table></div>';
    const batchs=S.lignes.filter(l=>l.etiquettesImprimees&&S.sachets.some(x=>x.ligneId===l.id));
    h+=`<div class="block"><div class="bt"><h3>Batchs</h3></div>${batchs.map(l=>`<div class="rrow" data-act="lBatch" data-args="${args([l.id])}"><span class="rid">${esc(l.batch)}</span><span>${esc(l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?l.refCbdoo:l.refFournisseur)}</span><span class="muted">${sachetsTxt(l)}</span><span class="cid">${S.sachets.some(x=>x.ligneId===l.id&&x.lieu==='En stock local')?'rangé':'à ranger'}</span></div>`).join('')||'<p class="empty">Aucun batch.</p>'}</div>`;
  }
  if(ong==='ventes'){
    const vs=S.ventes.slice().sort((a,b)=>a.date<b.date?1:-1);
    h+=`<div class="block"><div class="bt"><h3>Ventes</h3></div>`;
    h+=`<div class="actions" style="margin-top:0"><select id="vProd">${refs.map(r=>`<option value="${esc(r)}">${esc(r)}</option>`).join('')}${S.boxProduits.map(b=>`<option value="box:${b.id}">${esc(b.nom)} (Box produit)</option>`).join('')}</select><select id="vVar">${VARIATIONS.map(v=>`<option value="${v}">${v} g</option>`).join('')}</select><select id="vOpt"><option value="">big bud</option><option value="smallbud">option small bud</option></select>${SIM('Vente site (WooCommerce)','lVenteSim')}</div>`;
    h+=`<table class="t" style="margin-top:8px"><tr><th>Date</th><th>N° commande site</th><th>Réf. CBDOO</th><th>Grammes</th><th>État</th><th></th></tr>${vs.map(v=>`<tr><td>${fmtDate(v.date)}</td><td>${esc(v.numSite)}</td><td>${esc(v.refCbdoo)}${v.box?' <span class="small muted">('+esc(v.box)+')</span>':''}${v.option?' <span class="small muted">(option small bud)</span>':''}</td><td>${v.grammes} g</td><td class="${v.etat==='annulée'?'muted':''}">${esc(v.etat)}</td><td>${v.etat==='enregistrée'?SIM('Annulée sur le site','lVenteAnnuler',[v.id]):''}</td></tr>`).join('')}</table></div>`;
  }
  if(ong==='smallbud'){
    const sbs=S.sachets.filter(x=>x.special);const refsSp=[...new Set(sbs.map(x=>x.refCbdoo))];
    h+=`<div class="block"><div class="bt"><h3>Fonds de sachet par variété</h3></div><table class="t"><tr><th>Réf. CBDOO</th><th>Sachet small bud</th><th>Small bud (g)</th><th>Vendus (option)</th><th>Stock option small bud (g)</th><th>Sachet trim</th><th>Trim (g)</th><th>Option small bud sur la fiche</th></tr>${refsSp.map(r=>{const sb=sachetSpecial(r,'smallbud'),tr=sachetSpecial(r,'trim');return `<tr><td><b>${esc(r)}</b></td><td>${sb?esc(sb.qr):''}</td><td>${sb?sb.poids:''}</td><td>${sb?ventesDepuisOui(r,'smallbud'):''}</td><td><b>${sb?stockOption(r,'smallbud'):''}</b></td><td>${tr?esc(tr.qr):''}</td><td>${tr?tr.poids:''}</td><td>${optionSmallBud(r)?(S.optionsSmallBud[r]==='créée'?'<span class="ok">créée</span>':'<span class="orange">demandée à Lukasz</span>'):''}</td></tr>`;}).join('')||'<tr><td colspan="8" class="muted">Aucun fond de sachet pesé.</td></tr>'}</table></div>`;
    const fins=S.fins.slice().reverse();
    h+=`<div class="block ro"><div class="bt"><h3>Fins de sachet</h3></div><table class="t"><tr><th>Date</th><th>Sachet</th><th>Réf. CBDOO</th><th>Réponse</th><th>Small (g)</th><th>Trim (g)</th><th>Attendu (g)</th><th>Écart (g)</th><th>Qui</th></tr>${fins.map(f=>`<tr><td>${fmtDate(f.date)}</td><td>${esc(f.sachetId)}</td><td>${esc(f.ref)}</td><td>${f.reponse==='Oui'?'<b>Oui</b>':'Non'}</td><td>${f.reponse==='Oui'?f.small:''}</td><td>${f.reponse==='Oui'?f.trim:''}</td><td>${f.reponse==='Oui'?f.attendu:''}</td><td>${f.reponse==='Oui'?f.ecart:''}</td><td>${who(f.qui)}</td></tr>`).join('')||'<tr><td colspan="9" class="muted">Aucune fin de sachet.</td></tr>'}</table></div>`;
  }
  if(ong==='listes'){
    const ram=aRamener(),rec=aRecommanderListe();
    h+=`<div class="block"><div class="bt"><h3>À ramener du box</h3></div>${ram.length?`<table class="t"><tr><th>Réf. CBDOO</th><th>Local (g)</th><th>Box (g)</th><th>Rupture estimée</th><th>Sachets au box</th><th>Emplacement</th></tr>${ram.map(x=>`<tr><td><b>${esc(x.ref)}</b></td><td class="orange">${x.local}</td><td>${x.box}</td><td>${fmtDate(x.rupture)}</td><td>${x.nb}</td><td>${ADEF('cartographie du box, LU-06')}</td></tr>`).join('')}</table>`:'<p class="empty">Rien à ramener.</p>'}</div>`;
    h+=`<div class="block"><div class="bt"><h3>À recommander</h3></div>${rec.length?`<table class="t"><tr><th>Réf. CBDOO</th><th>Stock total (g)</th><th>Rupture estimée</th><th>Dernier achat</th><th></th></tr>${rec.map(x=>`<tr><td><b>${esc(x.ref)}</b></td><td>${x.total}</td><td class="orange">${fmtDate(x.rupture)}</td><td>${esc(x.fournisseur)} · ${esc(x.refFournisseur)} · ${prixG(x.prix)} · Batch ${esc(x.batch)}</td><td>${B({label:'Nouvelle commande chez ce fournisseur',col:108,act:'go',args:['B'],qui:['Lukasz'],kind:'sec'})}</td></tr>`).join('')}</table>`:'<p class="empty">Rien à recommander.</p>'}</div>`;
  }
  if(ong==='plan'){
    const dep=aDeposer(),ram=aRamener();const dernier=S.plansBox[S.plansBox.length-1];
    h+=`<div class="block"><div class="bt"><h3>Plan du box</h3></div>${dernier?`<div class="small muted">Dernier plan imprimé le ${fmtDate(dernier.date)}</div>`:''}<h3 class="small" style="margin-top:8px">À déposer</h3>${dep.length?`<table class="t"><tr><th>Sachet</th><th>Réf. CBDOO</th><th>Poids</th><th>Emplacement au box</th></tr>${dep.map(x=>`<tr><td>${esc(x.id)}</td><td>${esc(x.refCbdoo||'Batch '+x.batch)}</td><td>${x.poids} g</td><td>${ADEF('cartographie du box, LU-06')}</td></tr>`).join('')}</table>`:'<p class="empty">Rien à déposer.</p>'}<h3 class="small" style="margin-top:8px">À ramener</h3>${ram.length?`<table class="t"><tr><th>Réf. CBDOO</th><th>Sachets</th><th>Emplacement</th></tr>${ram.map(x=>`<tr><td>${esc(x.ref)}</td><td>${x.nb}</td><td>${ADEF('cartographie du box, LU-06')}</td></tr>`).join('')}</table>`:'<p class="empty">Rien à ramener.</p>'}<div class="actions">${B({label:'Imprimer le plan du box',col:111,act:'lPlanImprimer',qui:['LUMECAV'],actif:!!(dep.length||ram.length),raison:'Actif s\'il y a au moins un sachet à déposer ou à ramener'})}</div></div>`;
  }
  return h;
}
A.lSmallBudAjouterSel=()=>{const r=(document.getElementById('sbAdd')||{value:''}).value;if(r)A.lSmallBudAjouter(r);};
function renderLRef(ref){
  const sa=sachetsRef(ref).sort((a,b)=>a.id<b.id?-1:1);const ms=S.mouvements.filter(m=>m.refCbdoo===ref).slice().reverse();
  let h=`<div class="hdr"><div><h2><span class="let">L ·</span> ${esc(ref)}</h2></div><div class="actions" style="margin:0">${B({label:'Retour au stock',act:'go',args:['L'],kind:'sec'})}</div></div>`;
  h+=`<div class="block ro"><div class="kv"><div class="k">Stock</div><div><b>${stockTotal(ref)} g</b> · local ${stockLocal(ref)} g · box ${stockBox(ref)} g</div><div class="k">Vendables</div><div>${vendables(ref)} g <span class="small muted">(sachets pas fermés par un Oui, moins ${ventesDepuisOui(ref)} g vendus depuis le dernier Oui)</span></div>${sachetSpecial(ref,'smallbud')?`<div class="k">Option small bud</div><div>${stockOption(ref,'smallbud')} g <span class="small muted">(${sachetSpecial(ref,'smallbud').qr})</span> ${optionSmallBud(ref)&&S.optionsSmallBud[ref]!=='créée'?B({label:'Option créée sur la fiche',col:105,act:'lOptionCreee',args:[ref],qui:['Lukasz']}):''}</div>`:''}${sachetSpecial(ref,'trim')?`<div class="k">Trim</div><div>${sachetSpecial(ref,'trim').poids} g <span class="small muted">(${sachetSpecial(ref,'trim').qr})</span></div>`:''}<div class="k">Emplacement local</div><div>${esc(S.emplacements[ref]||'')}</div>${enRupture(ref)?`<div class="k">Rupture</div><div class="orange">depuis le ${fmtDate(S.ruptures[ref].date)}${S.ruptures[ref].coupee?' · coupée du site le '+fmtDate(S.ruptures[ref].coupee):''}</div>`:''}</div></div>`;
  h+=`<div class="block ro"><div class="bt"><h3>Sachets</h3></div><table class="t"><tr><th>Sachet</th><th>Batch</th><th>Poids</th><th>Statut</th><th>Emplacement</th></tr>${sa.map(x=>`<tr class="${x.lieu==='Vide'?'':''}"><td>${esc(x.id)}</td><td>${esc(x.batch)}</td><td>${x.poids} g${x.restePese?' <span class="small muted">(reste pesé)</span>':''}</td><td>${esc(x.lieu)}</td><td>${esc(x.emplacement||'')}</td></tr>`).join('')}</table></div>`;
  h+=`<div class="block ro"><div class="bt"><h3>Mouvements</h3></div>${tableMouvements(ms)}</div>`;
  return h;
}
function renderLBatch(l){
  const sa=S.sachets.filter(x=>x.ligneId===l.id).sort((a,b)=>a.n-b.n);const c=cmd(l.cmdId);const ref=l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?l.refCbdoo:null;const rep=l.repartition||{local:Math.min(2,sa.length),box:sa.length-2};
  let h=`<div class="hdr"><div><h2><span class="let">L ·</span> Batch <b>${esc(l.batch)}</b></h2></div><div class="actions" style="margin:0">${l.pretAProduire==='Prêt à produire'&&l.grammage?B({label:'Étiquettes',col:75,act:'jOuvrirStock',args:[l.id],qui:['LUMECAV','Karol'],kind:'sec'}):''}${B({label:'Retour au stock',act:'go',args:['L'],kind:'sec'})}</div></div>`;
  h+=`<div class="block ro"><div class="kv"><div class="k">Réf. CBDOO</div><div>${ref?'<b>'+esc(ref)+'</b>':'<span class="orange">en attente de la Réf. CBDOO</span>'}</div><div class="k">Fournisseur</div><div>${esc(fournNom(c))} · ${c.id}</div><div class="k">Catégorie de prix</div><div>${esc(l.categorie)}</div><div class="k">Grammage sachet</div><div>${grammageTxt(l.grammage)} · ${sa.length} sachets</div></div></div>`;
  h+=`<div class="block"><div class="bt"><h3>Répartition local / box</h3></div><div class="kv"><div class="k">À garder au local</div><div>${S.ui.repEdit===l.id?`<input type="number" id="repLocal" value="${rep.local}" min="0" max="${sa.length}" style="max-width:80px">`:'<b>'+rep.local+'</b> sachet(s)'} <span class="small muted">(maximum ${MAX_LOCAL[l.categorie]||500} g)</span></div><div class="k">Pour le box</div><div><b>${S.ui.repEdit===l.id?'':rep.box}</b>${S.ui.repEdit===l.id?'':' sachet(s)'}</div><div class="k">Emplacement au local</div><div>${ref&&S.emplacements[ref]?esc(S.emplacements[ref]):'<span class="muted">à saisir sur L · Stock</span>'}</div>${rep.par&&rep.par!=='Automatique'?`<div class="k">Modifiée</div><div class="small muted">par ${esc(rep.par)} le ${fmtDate(rep.quand)}</div>`:''}</div>`;
  h+=`<div class="actions">${B({label:'Scanner',col:94,act:'lScanner',args:[l.id],qui:['LUMECAV']})}${S.ui.repEdit===l.id?B({label:'Valider',col:94,act:'lRepartition',args:[l.id],qui:['LUMECAV','Lukasz']})+B({label:'Annuler',act:'lRepartitionEdit',args:[null],kind:'sec'}):B({label:'Modifier la répartition',col:94,act:'lRepartitionEdit',args:[l.id],qui:['LUMECAV','Lukasz'],kind:'sec'})}</div></div>`;
  h+=`<div class="block ro"><div class="bt"><h3>Sachets</h3></div><div class="small" style="margin-bottom:6px">Local ${sa.filter(x=>x.lieu==='En stock local').reduce((s,x)=>s+x.poids,0)} g · box ${sa.filter(x=>x.lieu==='Au box').reduce((s,x)=>s+x.poids,0)} g</div><table class="t"><tr><th>Sachet</th><th>Poids</th><th>Statut</th><th>Emplacement</th></tr>${sa.map(x=>`<tr><td>${x.n}/${x.N}</td><td>${x.poids} g</td><td>${esc(x.lieu)}</td><td>${esc(x.emplacement||'')}</td></tr>`).join('')}</table></div>`;
  return h;
}

/* M · Scan */
function renderM(){
  if(!peutVoir('M'))return pasVisible('M · Scan');
  const mode=S.ui.mMode||'local';const peut=peutModifier('M')&&(S.role==='LUMECAV'||S.role==='Admin');
  let h=`<h2><span class="let">M ·</span> Scan</h2><div class="tabs"><button class="${mode==='local'?'cur':''}" data-act="mMode" data-args="${args(['local'])}">Au local</button><button class="${mode==='vide'?'cur':''}" data-act="mMode" data-args="${args(['vide'])}">Sachet vide</button></div>`;
  h+=bandeauDerniers();
  if(mode==='local'){
    const ram=aRamener();
    if(ram.length)h+=`<div class="block ro"><div class="bt"><h3>À ramener</h3></div>${ram.map(x=>`<div>${esc(x.ref)} : ${x.nb} sachet(s) au box, ramenés ${nbSachets(x.ref,'En stock local')}</div>`).join('')}</div>`;
    const cand=S.sachets.filter(x=>!x.special&&(!S.ui.mBatch||x.batch===S.ui.mBatch)).sort((a,b)=>(a.lieu==='Au box'?0:1)-(b.lieu==='Au box'?0:1)||(a.id<b.id?-1:1));
    h+=`<div class="block"><div class="bt"><h3>Scanner QR</h3></div>${S.ui.mBatch?`<div class="small muted">Batch ${esc(S.ui.mBatch)}</div>`:''}${camera({key:'scanL',label:'Scanner',col:95,qui:['LUMECAV'],chosen:null,files:cand.map(x=>[x.id,x.qr+' · '+(x.refCbdoo||'Batch '+x.batch)+' · '+x.n+'/'+x.N+' · '+x.lieu]),act:'mScan',actif:cand.length>0,raison:'Aucun sachet'})}</div>`;
  }else{
    const cand=S.sachets.slice().sort((a,b)=>(a.lieu==='En stock local'?0:1)-(b.lieu==='En stock local'?0:1)||(a.id<b.id?-1:1));
    h+=`<div class="block"><div class="bt"><h3>Scanner QR</h3></div>${camera({key:'scanV',label:'Scanner',col:102,qui:['LUMECAV'],chosen:null,files:cand.filter(x=>!x.special).map(x=>[x.id,x.qr+' · '+(x.refCbdoo||'Batch '+x.batch)+' · '+x.n+'/'+x.N+' · '+x.lieu]),act:'mScan',actif:cand.length>0&&!S.ui.mQuestion,raison:S.ui.mQuestion?'Réponds à la question du sachet précédent':'Aucun sachet'})}<div class="actions">${B({label:'Annuler le dernier scan',col:102,act:'mAnnulerDernier',qui:['LUMECAV'],kind:'sec',actif:!!S.ui.mDernier,raison:'Actif tant que rien d\'autre n\'a été scanné'})}</div></div>`;
  }
  const r=S.ui.mQuestion?null:S.ui.mResultat;
  if(r){const sa=S.sachets.find(x=>x.id===r.sa.id)||r.sa;const ref=sa.refCbdoo||('Batch '+sa.batch);
    h+=`<div class="block${r.refus?'':' ro'}" style="border-color:${r.refus?'var(--orange)':'var(--ok)'}"><div class="kv"><div class="k">Sachet</div><div><b>${esc(sa.id)}</b> · ${sa.n}/${sa.N}</div><div class="k">Réf. CBDOO</div><div>${esc(ref)}</div><div class="k">Batch</div><div>${esc(sa.batch)}</div><div class="k">Résultat</div><div class="${r.refus?'orange':'ok'}">${esc(r.msg)}</div>${!r.refus&&mode==='local'?`<div class="k">Emplacement</div><div>${esc(sa.emplacement||'à saisir sur L · Stock')}</div><div class="k">${esc(ref)}</div><div>local ${nbSachets(ref,'En stock local')} · box ${nbSachets(ref,'Au box')}</div>`:''}${!r.refus&&mode==='vide'?`<div class="k">Restants</div><div>local ${stockLocal(ref)} g · box ${stockBox(ref)} g</div>`:''}${r.avert?`<div class="k">Avertissement</div><div class="orange">${esc(r.avert)}</div>`:''}</div>${mode==='vide'&&S.ui.mDernier&&S.ui.mDernier.sachetId===sa.id&&S.fins.some(f=>f.sachetId===sa.id)?`<div class="actions">${B({label:'Corriger la réponse Oui / Non',col:102,act:'mCorrigerFin',args:[sa.id],qui:['LUMECAV'],kind:'sec'})}</div>`:''}</div>`;
  }
  /* fin de sachet : définir la small et la trim ? */
  const q=S.ui.mQuestion;
  if(q&&mode==='vide'){const sa=S.sachets.find(x=>x.id===q.sachetId);if(sa){
    h+=`<div class="block" style="border-color:var(--sel-line)"><div class="bt"><h3>Définir la small et la trim ?</h3></div><div class="small muted">${esc(q.ref)} · ${videsDepuisOui(q.ref).length} sachet(s) vidé(s) depuis le dernier Oui${q.force?' · 4 sachets : le Oui est obligatoire':''}</div>`;
    if(!q.reponse){h+=`<div class="actions">${B({label:'Oui',col:105,act:'mReponse',args:[sa.id,'Oui'],qui:['LUMECAV']})}${q.force?'':B({label:'Non',col:102,act:'mReponse',args:[sa.id,'Non'],qui:['LUMECAV'],kind:'sec'})}</div>`;}
    else{h+=`<div class="form"><label for="mSmall">Small bud (g)</label><input type="number" id="mSmall" class="next" min="0" style="max-width:100px"><label for="mTrim">Trim (g)</label><input type="number" id="mTrim" class="next" min="0" style="max-width:100px"></div><div class="actions">${B({label:'Valider',col:105,act:'mOuiValider',args:[sa.id],qui:['LUMECAV']})}</div>`;}
    h+='</div>';}}
  return h;
}

/* N · Mouvements */
function tableMouvements(ms){
  if(!ms.length)return '<p class="empty">Aucun mouvement.</p>';
  return `<table class="t"><tr><th>Date</th><th>Réf. CBDOO</th><th>Batch / Sachet</th><th>Type</th><th>Grammes</th><th>Qui</th><th>Commentaire</th></tr>${ms.map(m=>`<tr><td class="small">${fmtDate(m.date)}</td><td>${esc(m.refCbdoo)}</td><td class="small">${esc(m.sachetId||m.batch||'')}</td><td>${esc(m.type)}</td><td>${signe(m)<0?'-':(signe(m)>0?'+':'')}${m.grammes}</td><td>${who(m.qui.replace(' (CRM SAV)',''))}${m.qui.includes('SAV')?' <span class="small muted">CRM SAV</span>':''}</td><td class="small">${esc(m.commentaire)}</td></tr>`).join('')}</table>`;
}
function renderN(){
  if(!peutVoir('N'))return pasVisible('N · Mouvements');
  const f=S.ui.nF||{};const refs=refsStock();
  let ms=S.mouvements.slice().reverse();
  if(f.ref)ms=ms.filter(m=>m.refCbdoo===f.ref);if(f.type)ms=ms.filter(m=>m.type===f.type);if(f.du)ms=ms.filter(m=>m.date>=f.du);if(f.au)ms=ms.filter(m=>m.date<=f.au);
  let h=`<div class="hdr"><div><h2><span class="let">N ·</span> Mouvements</h2></div><div class="actions" style="margin:0">${B({label:'Ajouter un mouvement',col:104,act:'nAjouterOuvrir',qui:['Karol','Lukasz']})}</div></div>`;
  const nf=S.ui.nForm||{};
  if(S.ui.nAjout)h+=`<div class="block" style="border-color:var(--ink)"><h3>Nouveau mouvement</h3><div class="form"><label for="nType">Type</label><select id="nType">${['sortie échantillon','perte','retour client','reconditionnement small bud / trim','remplacement'].map(t=>`<option ${nf.type===t?'selected':''}>${t}</option>`).join('')}</select><label for="nRef">Réf. CBDOO</label><select id="nRef">${refs.map(r=>`<option ${nf.ref===r?'selected':''}>${esc(r)}</option>`).join('')}</select><label for="nG">Grammes</label><input type="number" id="nG" class="next" style="max-width:100px" value="${esc(nf.g||'')}"><label for="nCom">Commentaire (obligatoire)</label><input type="text" id="nCom" class="next" value="${esc(nf.com||'')}"></div>${nf.erreur?'<div class="note">Type, Réf. CBDOO, grammes et commentaire obligatoires.</div>':''}<div class="actions">${B({label:'Ajouter',col:104,act:'nAjouter',qui:['Karol','Lukasz']})}${B({label:'Annuler',act:'nAjouterFermer',kind:'sec'})}</div></div>`;
  if(S.role==='Jay'||S.role==='Admin')h+=`<div class="block" style="background:var(--sim-bg)"><div class="bt"><h3>CRM SAV</h3></div><div class="actions" style="margin-top:0"><select id="savType">${['sortie échantillon','perte','retour client','reconditionnement small bud / trim','remplacement'].map(t=>`<option>${t}</option>`).join('')}</select><select id="savRef">${refs.map(r=>`<option>${esc(r)}</option>`).join('')}</select><input type="number" id="savG" placeholder="g" style="max-width:80px"><input type="text" id="savCli" placeholder="réf. client" style="max-width:120px">${SIM('Saisie CRM SAV (webhook)','nSav')}</div></div>`;
  h+=`<div class="filters"><select data-change="nFiltre" data-args="${args(['ref'])}"><option value="">Réf. CBDOO : toutes</option>${refs.map(r=>`<option ${f.ref===r?'selected':''}>${esc(r)}</option>`).join('')}</select><select data-change="nFiltre" data-args="${args(['type'])}"><option value="">Type : tous</option>${TYPES_MVT.map(t=>`<option ${f.type===t?'selected':''}>${t}</option>`).join('')}</select><input type="date" value="${f.du||''}" data-change="nFiltre" data-args="${args(['du'])}"><input type="date" value="${f.au||''}" data-change="nFiltre" data-args="${args(['au'])}"></div>`;
  return h+tableMouvements(ms);
}

/* P · Box produit */
function renderP(){
  if(!peutVoir('P'))return pasVisible('P · Box produit');
  const refs=refsStock().filter(r=>!r.startsWith('Batch '));
  let h=S.ui.dansParcours?`<div class="actions" style="margin:0 0 10px">${B({label:'Ajouter un Box produit',col:109,act:'pAjouterOuvrir',qui:['Karol']})}</div>`:`<div class="hdr"><div><h2><span class="let">P ·</span> Box produit</h2></div><div class="actions" style="margin:0">${B({label:'Ajouter un Box produit',col:109,act:'pAjouterOuvrir',qui:['Karol']})}</div></div>`;
  if(S.ui.pAjout)h+=`<div class="block" style="border-color:var(--ink)"><h3>Nouveau Box produit</h3><div class="form"><label for="pId">ID produit WooCommerce</label><input type="text" id="pId" class="next"><label for="pNom">Nom</label><input type="text" id="pNom" class="next"></div><div class="actions">${B({label:'Ajouter',col:109,act:'pAjouter',qui:['Karol']})}${B({label:'Annuler',act:'pAjouterFermer',kind:'sec'})}</div></div>`;
  if(!S.boxProduits.length)h+='<p class="empty">Aucun Box produit.</p>';
  S.boxProduits.forEach(b=>{
    const co=compo(b);const touches=co.lignes.map(x=>({ref:x.refCbdoo,rupt:enRupture(x.refCbdoo)||stockTotal(x.refCbdoo)<=0,risque:rupture(x.refCbdoo).risque})).filter(x=>x.rupt||x.risque);
    const style=touches.some(x=>x.rupt)?'border-color:#c26a3b;background:#fbe3d6':(touches.length?'border-color:var(--orange);background:var(--orange-bg)':'');
    h+=`<div class="block" style="${style}"><div class="bt"><h3>${esc(b.nom)} <span class="small muted">ID ${esc(b.idWoo)}</span></h3></div>`;
    if(touches.length)h+=`<div class="ecart small" style="margin-bottom:6px">${touches.map(x=>esc(x.ref)+(x.rupt?' en rupture':' à risque')).join(' · ')}</div>`;
    if(S.ui.pEdit===b.id){
      const ls=S.ui.pLignes||[];
      h+=`<table class="t"><tr><th>Réf. CBDOO</th><th>Grammes</th><th></th></tr>${ls.map((x,i)=>`<tr><td><select data-change="pLigneRef" data-args="${args([i])}" class="${x.refCbdoo?'':'next'}"><option value="">choisir...</option>${refs.map(r=>`<option ${x.refCbdoo===r?'selected':''}>${esc(r)}</option>`).join('')}</select></td><td><input type="number" value="${x.grammes}" style="max-width:80px" data-change="pLigneG" data-args="${args([i])}"></td><td>${B({label:'Retirer',col:109,act:'pLigneRetirer',args:[i],qui:['Karol','Lukasz'],kind:'sec'})}</td></tr>`).join('')}</table>${co.lue&&!co.par?'':''}<div class="actions">${B({label:'Ajouter une Réf. CBDOO',col:109,act:'pLigneAjouter',qui:['Karol','Lukasz'],kind:'sec'})}${B({label:'Valider',col:109,act:'pValider',args:[b.id],qui:['Karol','Lukasz']})}${B({label:'Annuler',act:'pEditFermer',kind:'sec'})}</div>`;
    }else{
      h+=`<table class="t"><tr><th>Réf. CBDOO</th><th>Grammes</th><th>Stock total (g)</th></tr>${co.lignes.map(x=>`<tr class="${enRupture(x.refCbdoo)||stockTotal(x.refCbdoo)<=0?'orange':''}"><td><b>${esc(x.refCbdoo)}</b></td><td>${x.grammes} g</td><td>${stockTotal(x.refCbdoo)}</td></tr>`).join('')||'<tr><td colspan="3" class="muted">Composition à saisir.</td></tr>'}</table><div class="small muted" style="margin-top:6px">Composition du ${fmtDate(co.date)} par ${esc(co.par)}${co.lue?', lue par l\'API WooCommerce':''}${b.compositions.length>1?' · historique : '+b.compositions.slice(0,-1).map(x=>fmtDate(x.date)).join(', '):''}</div><div class="actions">${B({label:'Modifier la composition',col:109,act:'pEdit',args:[b.id],qui:['Karol','Lukasz'],kind:'sec'})}${B({label:'Retirer',col:109,act:'pRetirer',args:[b.id],qui:['Karol','Lukasz'],kind:'danger'})}</div>`;
    }
    h+='</div>';
  });
  return h;
}

/* T · Suivi : une frise par commande, lecture seule, chaque étape ouvre l'écran concerné */
const SEUIL_RETARD=2;
function suivi(c){
  const J=S.journal.filter(j=>j.objet.startsWith('Commande '+c.id));
  const jf=(quoi,filtre)=>{const xs=J.filter(j=>j.quoi.includes(quoi)&&(!filtre||filtre(j)));return xs.length?xs[xs.length-1]:null;};
  const st=[];
  const add=(etape,fait,qui,quand,detail,lien,opts)=>st.push(Object.assign({etape,fait:!!fait,qui:qui||'',quand:quand||'',detail:detail||'',lien:lien||null},opts||{}));
  const lienC={screen:'C',arg:c.id};
  add('Devis créé',true,c.creePar,c.dateCreation,c.devisFichier||(c.mode==='Facture'?'facture sans devis':''),lienC,{kind:'devis',qui2:['Lukasz']});
  const jF=jf('Fournisseur validé')||jf('Fournisseur rattaché');add('Fournisseur validé',c.fournisseurValide,jF?jF.qui:'',jF?jF.quand:'',fournNom(c),lienC,{kind:'fournisseur',qui2:['Lukasz']});
  const jL=jf('Lignes produits validées');add('Lignes validées',c.lignesValidees,jL?jL.qui:'',jL?jL.quand:'',lignesDe(c.id).map(l=>l.refFournisseur).join(', '),lienC,{kind:'lignes',qui2:['Lukasz']});
  const annulee=c.statut==='Annulée';
  add('Vérifiée',!!c.verifieLe,c.verifiePar,c.verifieLe,problemeEnCours(c)?'problème signalé par '+c.probleme.par+' : '+c.probleme.commentaire:'',lienC,{bloque:problemeEnCours(c),kind:'verif',qui2:problemeEnCours(c)?['Lukasz']:['Karol','Lukasz']});
  add('Payée',!!c.datePaiement,c.payePar,c.datePaiement,c.preuveVirement||'',lienC,{kind:'paiement',qui2:['Karol','Lukasz']});
  const recs=S.receptions.filter(r=>r.cmdId===c.id);
  add('Expédiée',!!c.expedieLe||recs.length>0,c.expediePar,c.expedieLe,c.expedieLe?(c.tracking?'tracking '+c.tracking:''):(recs.length?'sautée : colis reçu sans expédition marquée':''),lienC,{retard:enRetard(c),kind:'expedition',qui2:['Karol','Lukasz'],sautee:!c.expedieLe&&recs.length>0});
  if(recs.length){recs.forEach(r=>{
    add('Colis reçu '+r.id,true,r.creePar,r.date,(r.transporteur||'')+(r.colisAbime?' · colis abîmé':''),{screen:'G',arg:r.id},{kind:'colis',r,qui2:['LUMECAV']});
    const jV=S.journal.filter(j=>j.objet==='Réception '+r.id&&j.quoi==='Vidéo d\'ouverture enregistrée').pop();add('Vidéo '+r.id,!!r.video,jV?jV.qui:'',jV?jV.quand:'',r.video||'',{screen:'G',arg:r.id},{kind:'video',r,qui2:['LUMECAV']});
    const jE=jf('Échantillons dans le colis ('+r.id+')');add('Échantillons '+r.id,echOK(r),jE?jE.qui:'',jE?jE.quand:'',r.echColis?(r.echColis.oui?'oui, '+(r.echColis.nombre||'?')+' échantillon(s)':'non'):'',{screen:'G',arg:r.id},{kind:'ech',r,qui2:['LUMECAV']});
  });}else add('Colis reçu',false,'','',c.statut==='Expédié'?'livraison attendue le '+fmtDate(c.livraisonAttendue):'',{screen:'E'},{attente:true,retard:enRetard(c),kind:'colis_attente',qui2:['LUMECAV']});
  lignesDe(c.id).forEach(l=>{
    const pre='['+l.refFournisseur+'] ';const rl=recs.length?recs[recs.length-1]:null;const lienG=rl?{screen:'G',arg:rl.id}:{screen:'E'};
    const jP=jf('Présent / absent',j=>j.objet.endsWith('ligne '+l.refFournisseur));
    add(pre+'Présent / absent',!!l.presence||l.pretAProduire==='Pas reçu',jP?jP.qui:'',jP?jP.quand:'',colisAttendu(l)?'colis attendu':(l.presence||''),colisAttendu(l)?lienC:lienG,{bloque:colisAttendu(l),kind:'presence',l,r:rl,qui2:['LUMECAV']});
    if(l.pretAProduire!=='Pas reçu'){
      const jA=jf('Analyse Fournisseur OK ?',j=>j.objet.endsWith('ligne '+l.refFournisseur));
      add(pre+'Analyse fournisseur',analyseFaite(l),jA?jA.qui:'',jA?jA.quand:'',l.analyse?(l.analyse+(l.analyseFichier?' · '+l.analyseFichier:'')):'',lienG,{kind:'analyse',l,r:rl,qui2:['LUMECAV','Karol']});
      const et=etapeH(l);const enCours=l.presence==='présent'&&!l.pretAProduire&&et!==1;
      add(pre+'Contrôle qualité',!!l.pretAProduire,l.pretAProduire?'LUMECAV':'',l.controleLe||'',l.pretAProduire?l.pretAProduire+(l.motifs&&l.motifs.length?' : '+l.motifs.join(', '):''):(enCours?'en cours, étape '+(et==='O'?'nom':et):''),{screen:'H',arg:l.id},{kind:'controle',l,r:rl,qui2:['LUMECAV']});
      if(l.pretAProduire==='Litige'||l.pretAProduire==='Problème fournisseur'||l.litigeTrancheLe){
        add(pre+'Litige tranché',!!l.litigeTrancheLe&&l.pretAProduire!=='Problème fournisseur',l.litigeTrancheLe?'Lukasz':'',l.litigeTrancheLe||'',l.litigeTrancheLe?l.pretAProduire+(l.commentaireLukasz?' · '+l.commentaireLukasz:''):'',{screen:'I'},{bloque:l.pretAProduire==='Litige'||l.pretAProduire==='Problème fournisseur',kind:'litige',l,qui2:['Lukasz']});
      }
      if(l.pretAProduire==='Prêt à produire'){const jI=jf('Étiquettes imprimées',j=>j.objet.endsWith('ligne '+l.refFournisseur));add(pre+'Étiquettes imprimées',!!l.etiquettesImprimees&&!!l.sachetsEtiquetes,jI?jI.qui:'',l.sachetsEtiquetes||l.etiquettesImprimees||'',l.etiquettesImprimees?(sachetsTxt(l)+(l.sachetsEtiquetes?', tous étiquetés':', étiquetage à confirmer')):'',{screen:'J',arg:l.id},{kind:'etiquettes',l,qui2:['LUMECAV']});}
      if(l.nouveau==='oui'&&l.ficheProduit){
        const JF=S.journal.filter(j=>j.objet.startsWith('Fiche produit '));const jS=stt=>{const xs=JF.filter(j=>j.quoi==='Statut fiche produit'&&j.nouvelle===stt&&(j.objet==='Fiche produit '+(l.refCbdoo||'')||j.objet==='Fiche produit '+l.batch));return xs.length?xs[xs.length-1]:null;};
        const idx=STATUTS_FICHE.indexOf(l.ficheProduit.statut);
        const jFP=quoi=>{const xs=JF.filter(j=>j.quoi===quoi&&(j.objet==='Fiche produit '+(l.refCbdoo||'')));return xs.length?xs[xs.length-1]:null;};
        const QF={'Nom validé':['Gauthier'],'Fiche rédigée':['Gauthier'],'Photos OK':['Karol'],'En ligne':['Karol'],'Terminé':['Karol']};
        [['Nom validé',1],['Fiche rédigée',2],['Photos OK',3],['En ligne',4],['Terminé',5]].forEach(([stt,i])=>{const j=jS(stt);add(pre+stt,idx>=i,j?j.qui:'',j?j.quand:'',stt==='Nom validé'&&idx>=1?l.refCbdoo:'',{screen:'K',arg:l.id},{fiche:true,kind:'fiche',l,qui2:QF[stt]});
          if(stt==='Photos OK'){const f=l.ficheProduit;const jp=jFP('Prix de vente proposés');const jv=jFP('Prix de vente validés');add(pre+'Prix proposés',['proposé','validé'].includes(f.prixEtat),f.prixProposePar||'',jp?jp.quand:'',['proposé','validé'].includes(f.prixEtat)?VARIATIONS.map(v=>v+' g '+eur(f.prix[v])).join(' · '):'',{screen:'K',arg:l.id},{fiche:true,kind:'fiche',l,qui2:['Karol']});add(pre+'Prix validés',f.prixEtat==='validé',f.prixValidePar||'',f.prixDate||'','',{screen:'K',arg:l.id},{fiche:true,kind:'fiche',l,qui2:['Lukasz']});}
        });
      }
    }
  });
  recs.filter(r=>echEvalAttendue(r)).forEach(r=>{add('Échantillons évalués '+r.id,!!r.echEvalLe,r.echEvalPar,r.echEvalLe,r.echEvalLe?(r.echEval||[]).length+' échantillon(s), '+(r.echEval||[]).filter(x=>x.menu==='Oui').length+' à rajouter au menu':'',{screen:'U',arg:c.id},{kind:'ech_eval',r,qui2:['LUMECAV']});});
  if(c.mode!=='Facture'){const jFa=jf('Facture (fichier)');add('Facture reçue',!!c.factureFichier,jFa?jFa.qui:'',jFa?jFa.quand:'',c.factureFichier?(c.factureFichier+(c.doubleCheck?' · '+c.doubleCheck:'')):'',lienC,{kind:'facture',qui2:['Karol','Lukasz']});}
  add('Clôturée',c.statut==='Clôturée',c.statut==='Clôturée'?'Automatique':'',c.dateCloture||'','',lienC,{kind:'cloture',qui2:['Automatique']});
  /* commande clôturée : tout est fait */
  if(c.statut==='Clôturée')st.forEach(x=>{if(!x.fiche&&x.kind!=='etiquettes'&&x.kind!=='facture'){x.fait=true;x.bloque=false;x.retard=false;}});
  /* facture manquante après la clôture : badge, l'étape reste à faire pour Karol */
  const factureManquante=c.statut==='Clôturée'&&c.mode!=='Facture'&&!c.factureFichier;
  /* étape en cours et retard */
  let courant=null,dernier='';
  st.forEach(x=>{if(x.fait&&x.quand&&x.quand>dernier)dernier=x.quand;});
  const recu=recs.length>0;const recOK=recs.some(r=>r.video&&echOK(r));
  const dispoDe=x=>{if(x.fait||x.sautee)return false;const l=x.l,f=l&&l.ficheProduit;
    switch(x.kind){
      case 'devis':return true;case 'fournisseur':return true;case 'lignes':return !!c.fournisseurValide;case 'verif':return !!c.lignesValidees;case 'paiement':return c.statut==='Vérifié';
      case 'expedition':return false;case 'colis_attente':return !!c.datePaiement;case 'colis':return true;case 'video':return true;case 'ech':return !!(x.r&&x.r.video);
      case 'presence':return recOK;case 'analyse':return l.presence==='présent';case 'controle':return l.presence==='présent'&&analyseFaite(l);case 'litige':return true;
      case 'etiquettes':return l.pretAProduire==='Prêt à produire'&&!l.sachetsEtiquetes;
      case 'fiche':{if(!f)return false;const e=x.etape.replace(/^\[[^\]]*\] /,'');
        if(e==='Nom validé')return f.statut==='Caractéristiques remplies';if(e==='Fiche rédigée')return f.statut==='Nom validé';if(e==='Photos OK')return f.statut==='Fiche rédigée';
        if(e==='Prix proposés')return f.statut==='Photos OK'&&f.prixEtat==='à proposer';if(e==='Prix validés')return f.prixEtat==='proposé';if(e==='En ligne')return f.statut==='Photos OK'&&f.prixEtat==='validé';if(e==='Terminé')return f.statut==='En ligne';return false;}
      case 'ech_eval':return true;case 'facture':return !!c.datePaiement;case 'cloture':return false;default:return false;}};
  st.forEach(x=>{x.dispo=dispoDe(x);});
  const dispos=st.filter(x=>x.dispo);
  courant=dispos[0]||null;if(!courant){for(const x of st){if(!x.fait&&x.kind!=='expedition'){courant=x;break;}}}
  const jours=dernier?diffDays(S.date,dernier):0;
  const bloque=!annulee&&(c.statut!=='Clôturée'?(st.some(x=>x.bloque||x.retard)||(courant&&!courant.attente&&jours>SEUIL_RETARD)):factureManquante&&jours>SEUIL_RETARD);
  return {etapes:st,courant,dispos,dernier,jours,bloque,faites:st.filter(x=>x.fait).length,factureManquante};
}
function renderT(){
  if(!peutVoir('T'))return pasVisible('T · Suivi');
  const c=S.arg?cmd(S.arg):null;
  if(c)return renderTCommande(c);
  return `<h2><span class="let">T ·</span> Suivi</h2>`+renderTListe();
}
function renderTListe(){
  const cs=S.commandes.filter(x=>!estArchivee(x)&&x.statut!=='Annulée').sort((a,b)=>(suivi(b).bloque?1:0)-(suivi(a).bloque?1:0)||(a.dateCreation<b.dateCreation?-1:1));
  let h='';
  cs.forEach(x=>{const sv=suivi(x);const cur=sv.courant;
    h+=`<div class="rrow" data-act="go" data-args="${args(['T',x.id])}"><span class="rid">${FN(fournNom(x))}</span><span>${x.id}</span><span class="pill st">${esc(x.statut)}</span><span class="muted">${sv.faites}/${sv.etapes.length} étapes</span>${cur?`<span class="${sv.bloque?'orange':''}">${sv.bloque?'bloqué : ':'en cours : '}${esc(cur.etape)}${cur.attente?(cur.retard?' · livraison en retard':''):(sv.jours>SEUIL_RETARD?' · depuis '+sv.jours+' jours':'')}</span>`:(sv.factureManquante?'<span class="orange">clôturée, facture manquante</span>':'<span class="ok">terminée</span>')}</div>`;});
  if(!cs.length)h+='<p class="empty">Aucune commande en cours.</p>';
  return h;
}
function renderTCommande(c){
  const sv=suivi(c);
  let h=`<div class="hdr"><div><h2><span class="let">T ·</span> Suivi ${FN(fournNom(c))} <span class="muted small">${c.id}</span> <span class="pill st">${esc(c.statut)}</span></h2></div><div class="actions" style="margin:0">${B({label:'Retour au parcours',act:'tRetour',args:[c.id],kind:'sec'})}</div></div>`;
  h+=`<div class="block"><table class="t"><tr><th></th><th>Étape</th><th>Qui</th><th>Quand</th><th>Détail</th><th></th></tr>`;
  sv.etapes.forEach(x=>{
    const enCours=x===sv.courant;const bloque=x.bloque||x.retard||(enCours&&!x.attente&&sv.jours>SEUIL_RETARD);
    const past=x.fait?'<span class="dot ok"></span>':(bloque?'<span class="dot warn"></span>':(enCours?'<span class="dot cur"></span>':'<span class="dot"></span>'));
    h+=`<tr class="${bloque&&!x.fait?'orange':''}"><td>${past}</td><td><b>${esc(x.etape)}</b>${enCours&&!x.fait?' <span class="small orange">'+(bloque?'bloqué':'en cours')+(x.attente?'':(sv.jours>SEUIL_RETARD?' depuis '+sv.jours+' jours':''))+'</span>':''}</td><td>${x.qui?who(x.qui):''}</td><td class="small">${fmtDate(x.quand)}</td><td class="small">${esc(x.detail)}</td><td>${x.lien?B({label:'Ouvrir',act:'tOuvrir',args:[x.lien,c.id,sv.etapes.indexOf(x)],kind:'sec'}):''}</td></tr>`;
  });
  h+='</table></div>';
  return h;
}
A.tDepuisParcours=cmdId=>{S.ui.tFrom='U';S.screen='T';S.arg=cmdId;};
A.tRetour=cmdId=>{if(S.ui.tFrom==='U'){S.ui.tFrom=null;S.screen='U';S.arg=cmdId;S.ui.parcours=cmdId;return;}S.screen='A';S.ui.aOnglet='blocages';};
A.tOuvrir=(lien,cmdId,idx)=>{if(cmdId&&peutVoir('U')){A.uOuvrir(cmdId,idx);return;}if(!lien)return;if(lien.screen==='H'){const l=S.lignes.find(x=>x.id===lien.arg);const r=l?S.receptions.filter(x=>x.cmdId===l.cmdId).pop():null;S.ui.hRec=r?r.id:null;S.screen='H';S.arg=lien.arg;return;}if(lien.screen==='G'){S.screen='G';S.arg=lien.arg;return;}if(lien.screen==='J'){S.ui.jRetourG=null;S.screen='J';S.arg=lien.arg;return;}A.go(lien.screen,lien.arg,{ro:false});};

/* U · Parcours : une commande, une étape à la fois, flèches pour avancer et reculer */
function suiviReception(r){
  const st=[];const J=S.journal.filter(j=>j.objet==='Réception '+r.id);const jf=q=>{const xs=J.filter(j=>j.quoi.includes(q));return xs.length?xs[xs.length-1]:null;};
  const ficheOk=!!r.photoEtiquette&&(!r.colisAbime||!!r.photoCarton);const jp=jf('Photo étiquette');
  st.push({etape:'Fiche colis '+r.id,fait:ficheOk,qui:jp?jp.qui:'',quand:jp?jp.quand:'',detail:r.expediteur||'',kind:'fiche_colis',r,qui2:['LUMECAV']});
  const jv=jf('Vidéo d\'ouverture enregistrée');
  st.push({etape:'Vidéo d\'ouverture',fait:!!r.video,qui:jv?jv.qui:'',quand:jv?jv.quand:'',detail:r.video||'',kind:'video',r,qui2:['LUMECAV']});
  const jr=jf('Reliée')||jf('Aucune commande');
  st.push({etape:'Relier à une commande',fait:!!r.cmdId||!!r.echantillons,qui:jr?jr.qui:'',quand:jr?jr.quand:'',detail:r.cmdId||(r.echantillons?'échantillons sans commande':''),kind:'relier',r,qui2:['LUMECAV']});
  if(r.echantillons){const je=jf('Photos échantillons');st.push({etape:'Photos échantillons',fait:!!r.photosEchantillons,qui:je?je.qui:'',quand:je?je.quand:'',detail:r.photosEchantillons||'',kind:'photos_ech',r,qui2:['LUMECAV']});
    if(r.photosEchantillons)st.push({etape:'Échantillons évalués',fait:!!r.echEvalLe,qui:r.echEvalPar||'',quand:r.echEvalLe||'',detail:r.echEvalLe?(r.echEval||[]).length+' échantillon(s)':'',kind:'ech_eval',r,qui2:['LUMECAV']});}
  let courant=null;for(const x of st){if(!x.fait){courant=x;break;}}
  st.forEach(x=>{x.dispo=x===courant;});
  return {etapes:st,courant,dispos:courant?[courant]:[],dernier:'',jours:0,bloque:false,faites:st.filter(x=>x.fait).length};
}
function attenteDe(qui2){const q=(qui2||[]);if(q.includes('LUMECAV')&&q.length===1)return 'LUMECAV';if(q.includes('LUMECAV'))return 'LUMECAV ou CBDOO';return 'CBDOO';}
function etapesU(c){
  if(c&&c.id&&String(c.id).startsWith('REC-')){const sv=suiviReception(c);return {sv,et:sv.etapes};}
  const sv=suivi(c);let et=sv.etapes;
  return {sv,et};
}
function indexU(c,et){
  S.ui.uStep=S.ui.uStep||{};const v=S.ui.uStep[c.id];
  if(typeof v==='number'&&v>=0&&v<et.length)return v;
  const sec=x=>x.kind==='facture'&&!x.retard&&!(x.c&&x.c.statut==='Clôturée');
  let i=et.findIndex(x=>x.dispo&&!sec(x)&&(S.role==='Admin'||(x.qui2||[]).includes(S.role)));
  if(i<0)i=et.findIndex(x=>x.dispo&&!sec(x));if(i<0)i=et.findIndex(x=>x.dispo);if(i<0)i=et.findIndex(x=>!x.fait);if(i<0)i=et.length-1;return Math.max(0,i);
}
A.uOuvrir=(cmdId,idx)=>{const c=cmd(cmdId)||rec(cmdId);if(!c||!peutVoir('U'))return;S.screen='U';S.arg=cmdId;S.ui.parcours=cmdId;S.ui.uStep=S.ui.uStep||{};if(typeof idx==='number')S.ui.uStep[cmdId]=idx;else delete S.ui.uStep[cmdId];};
A.uNouvelle=()=>{if(!(S.role==='Lukasz'||S.role==='Admin'))return;S.ui.b={etape:'B1',mode:'Devis',fichier:null,lecture:false,refuse:false,cmdId:null,fournChoisi:null};S.screen='U';S.arg='nouvelle';S.ui.parcours='nouvelle';};
A.uNouvelleRec=()=>{if(!(S.role==='LUMECAV'||S.role==='Admin'))return;A.fNouvelle();const id=S.arg;S.screen='U';S.arg=id;S.ui.parcours=id;S.ui.uStep=S.ui.uStep||{};delete S.ui.uStep[id];};
A.uEtape=(cmdId,idx)=>{S.ui.uStep=S.ui.uStep||{};S.ui.uStep[cmdId]=idx;};
A.uPrev=cmdId=>{const c=cmd(cmdId)||rec(cmdId);if(!c)return;const {et}=etapesU(c);const i=indexU(c,et);S.ui.uStep[cmdId]=Math.max(0,i-1);};
A.uNext=cmdId=>{const c=cmd(cmdId)||rec(cmdId);if(!c)return;const {et}=etapesU(c);const i=indexU(c,et);S.ui.uStep[cmdId]=Math.min(et.length-1,i+1);};
function prerequisU(x,c){
  switch(x.kind){
    case 'video':return !!(x.r.photoEtiquette&&(!x.r.colisAbime||x.r.photoCarton));
    case 'relier':return !!(x.r.photoEtiquette&&(!x.r.colisAbime||x.r.photoCarton)&&x.r.video);
    case 'photos_ech':return !!x.r.echantillons;
    case 'presence':case 'analyse':return !!(x.r&&x.r.video&&echOK(x.r));
    case 'controle':return x.l.presence==='présent'&&analyseFaite(x.l);
    case 'litige':return ['Litige','Problème fournisseur'].includes(x.l.pretAProduire)||!!x.l.litigeTrancheLe;
    case 'etiquettes':return x.l.pretAProduire==='Prêt à produire'&&!!x.l.grammage;
    case 'fiche':return !!x.l.ficheProduit;
    case 'paiement':return !!c.verifieLe;
    case 'expedition':return !!c.datePaiement;
    case 'facture':return !!c.datePaiement;
    default:return true;
  }
}
function renderU(){
  if(!peutVoir('U'))return pasVisible('U · Parcours');
  /* création de commande : dès qu'elle existe, on bascule sur son parcours */
  if(S.arg==='nouvelle'){
    if(S.ui.b&&S.ui.b.cmdId){S.arg=S.ui.b.cmdId;S.ui.parcours=S.arg;}
    else{
      if(!S.ui.b||S.ui.b.etape!=='B1'){S.ui.b={etape:'B1',mode:'Devis',fichier:null,lecture:false,refuse:false,cmdId:null,fournChoisi:null};}
      let h=`<div class="hdr"><div><h2><span class="let">U ·</span> Nouvelle commande</h2></div><div class="actions" style="margin:0">${B({label:'Annuler',act:'go',args:['U'],kind:'sec'})}</div></div>`;
      h+=`<div class="ubar"><button class="uarrow" disabled>&#8592;</button><div class="ucenter"><div class="small muted">Étape 1</div><div class="utitle"><span class="dot cur"></span> Devis</div><div class="small">${who('Lukasz')}</div></div><button class="uarrow" disabled>&#8594;</button></div>`;
      const save={screen:S.screen,arg:S.arg};S.screen='B';S.ui.dansParcours=true;try{h+=renderB();}finally{S.screen=save.screen;S.arg=save.arg;S.ui.dansParcours=false;}
      return h;
    }
  }
  const c=S.arg?(cmd(S.arg)||rec(S.arg)):null;
  if(!c){
    const lum=S.role==='LUMECAV'||S.role==='Admin';
    const cs=S.commandes.filter(x=>!estArchivee(x)&&x.statut!=='Annulée'&&(S.role!=='LUMECAV'||['Payé','Expédié','Réception en cours'].includes(x.statut))&&(S.role!=='Gauthier'||lignesDe(x.id).some(l=>l.nouveau==='oui'))).sort((a,b)=>a.dateCreation<b.dateCreation?-1:1);
    let h=`<div class="hdr"><div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap"><h2><span class="let">U ·</span> ${S.role==='LUMECAV'?'Colis':'Parcours'}</h2>${(S.role==='Lukasz'||S.role==='Admin')?B({label:'+ Nouvelle commande',col:2,act:'uNouvelle',qui:['Lukasz'],kind:'big'}):''}${lum?B({label:'+ Réception',col:26,act:'uNouvelleRec',qui:['LUMECAV'],kind:'big'}):''}</div></div>`;
    const recs=S.receptions.filter(r=>!r.cmdId&&(!r.echantillons||!r.photosEchantillons)).sort((a,b)=>a.id<b.id?1:-1);
    if(recs.length&&(lum||S.role==='Lukasz')){h+=`<div class="block"><div class="bt"><h3>Colis à traiter</h3></div>`;recs.forEach(r=>{const sv=suiviReception(r);h+=`<div class="rrow" data-act="uOuvrir" data-args="${args([r.id])}"><span class="rid">${r.id}</span><span>${esc(r.expediteur||'')}</span><span class="muted">${fmtDate(r.date)}</span>${r.echantillons?'<span class="pill">Échantillons</span>':''}<span class="${sv.courant?'':'ok'}">${sv.courant?esc(sv.courant.etape):'terminé'}</span></div>`;});h+='</div>';}
    h+=`<div class="block"><div class="bt"><h3>Commandes</h3></div>`;let n=0;
    cs.forEach(x=>{const {sv,et}=etapesU(x);if(!et.length)return;n++;const cur=sv.courant;h+=`<div class="rrow" data-act="uOuvrir" data-args="${args([x.id])}"><span class="rid">${FN(fournNom(x))}</span><span>${x.id}</span><span class="pill st">${esc(x.statut)}</span>${cur?`<span class="${sv.bloque?'orange':''}">${esc(cur.etape)}</span>`:'<span class="ok">terminée</span>'}</div>`;});
    if(!n)h+='<p class="empty">Aucune commande en cours.</p>';
    return h+'</div>';
  }
  S.ui.parcours=c.id;
  const estRec=String(c.id).startsWith('REC-');
  const {sv,et}=etapesU(c);
  if(!et.length)return `<h2><span class="let">U ·</span> Parcours</h2><p class="empty">Rien à voir sur cette commande pour ${esc(S.role)}.</p>`;
  const i=indexU(c,et);const x=et[i];const enCours=x===sv.courant;
  const peutAgir=S.role==='Admin'||(x.qui2||[]).includes(S.role);
  let h=estRec
    ?`<div class="hdr"><div><h2><span class="let">U ·</span> Colis <b>${c.id}</b> ${c.echantillons?'<span class="pill">Échantillons</span>':''}</h2></div><div class="actions" style="margin:0">${B({label:'Retour aux colis',act:'go',args:['U'],kind:'sec'})}</div></div>`
    :`<div class="hdr"><div><h2><span class="let">U ·</span> ${FN(fournNom(c))} <span class="muted small">${c.id}</span> <span class="pill st">${esc(c.statut)}</span>${sv.factureManquante?' <span class="pill ecart">facture manquante</span>':''}</h2></div><div class="actions" style="margin:0">${peutVoir('A')?B({label:'Retour aux commandes',act:'go',args:['A'],kind:'sec'}):B({label:S.role==='LUMECAV'?'Retour aux colis':'Retour à la liste',act:'go',args:['U'],kind:'sec'})}${(S.role==='Lukasz'||S.role==='Admin')?B({label:'Suivi',act:'tDepuisParcours',args:[c.id],kind:'sec'}):''}</div></div>`;
  /* barre d'étapes */
  const suivante=i<et.length-1;const avancer=suivante&&(x.fait||x.sautee);
  const externe=['LUMECAV','Gauthier'].includes(S.role)&&!peutAgir; /* pas d'accès au détail des étapes des autres */
  h+=`<div class="ubar"><button class="uarrow sec" ${i>0?'':'disabled'} data-act="uPrev" data-args="${args([c.id])}">&#8592;</button><div class="ucenter"><div class="small muted">Étape ${i+1} / ${et.length}</div><div class="utitle ${x.kind==='litige'&&!x.fait?'orange':''}">${x.sautee?'<span class="dot" title="sautée"></span>':(x.fait?'<span class="dot ok"></span>':(x.dispo?'<span class="dot cur"></span>':'<span class="dot"></span>'))} ${esc(x.etape)}</div><div class="small">${externe?(x.fait||x.sautee?'':'En attente de '+attenteDe(x.qui2)):(x.fait&&!x.sautee?`${x.qui?who(x.qui):''} ${fmtDate(x.quand)} ${x.detail?'· '+esc(x.detail):''}`:(x.sautee?esc(x.detail):(peutAgir?(x.qui2||[]).map(q=>who(q)).join(' '):attenteDe(x.qui2))))}</div></div><button class="uarrow ${avancer?'':'sec'}" ${suivante?'':'disabled'} data-act="uNext" data-args="${args([c.id])}">&#8594;</button></div>`;
  const corr=externe?null:correctionU(x,c);
  if(corr)h+=`<div class="actions" style="justify-content:center;margin:-6px 0 10px">${B({label:'Corriger cette étape',act:corr.act,args:corr.args,qui:corr.qui,kind:'sec'})}</div>`;
  /* points de progression */
  const grpOf=y=>['devis','fournisseur','lignes','verif','paiement','expedition'].includes(y.kind)?'Commande':(['colis','colis_attente','video','ech','fiche_colis','relier','photos_ech'].includes(y.kind)?'Colis':(y.l?y.l.refFournisseur:'Fin'));
  const grps=[];et.forEach((y,k)=>{const g=grpOf(y);let G=grps[grps.length-1];if(!G||G.nom!==g){G={nom:g,items:[]};grps.push(G);}G.items.push([y,k]);});
  h+=`<div class="udots">${grps.map(G=>`<span class="ugrp ${G.items.some(([y,k])=>k===i)?'cur':''}"><span class="ugl">${esc(G.nom)} <span class="muted">${G.items.filter(([y])=>y.fait).length}/${G.items.length}</span></span><span class="ugd">${G.items.map(([y,k])=>`<span class="udot ${y.sautee?'':(y.fait?'ok':(y.dispo?'cur':''))} ${y.kind==='litige'&&!y.fait?'warn':''} ${k===i?'sel':''}" title="${esc(y.etape)}${y.sautee?' (sautée)':''}" data-act="uEtape" data-args="${args([c.id,k])}"></span>`).join('')}</span></span>`).join('')}</div>`;
  /* contenu */
  if(!x.fait&&!prerequisU(x,c)){
    const prev=et.slice(0,i).filter(y=>!y.fait).pop();
    h+=`<div class="block ro uwait"><h3>À venir</h3><div>${esc(x.etape)}</div><div class="small muted" style="margin-top:6px">${prev?'après : '+esc(prev.etape):''}</div></div>`;
    return h;
  }
  if(x.kind==='litige'&&!x.fait&&S.role==='LUMECAV')h+=`<div class="block" style="border-color:var(--orange)"><h3 class="orange" style="margin:0 0 6px">Litige en cours</h3><div><b>Appelle CBDOO pour le régler.</b></div></div>`;
  if(externe)return h;
  if(!x.fait&&!peutAgir){
    h+=`<div class="block uwait"><h3>En attente de ${attenteDe(x.qui2)}</h3><div class="${x.kind==='litige'?'orange':''}">${esc(x.etape)}</div>${sv.jours>0&&enCours?`<div class="small ${sv.jours>SEUIL_RETARD?'orange':'muted'}" style="margin-top:6px">depuis ${sv.jours} jour${sv.jours>1?'s':''}</div>`:''}</div>`;
  }
  h+=`<div class="${(!x.fait&&!peutAgir)?'ro':''}">${renderEtapeU(x,c)}</div>`;
  return h;
}
function renderEtapeU(x,c){
  const save={screen:S.screen,arg:S.arg,hRec:S.ui.hRec,b:S.ui.b,iOnly:S.ui.iOnly,oPour:S.ui.oPour};S.ui.dansParcours=true;let keepB=false,keepO=false;
  let h='';
  try{
    const f=c.fournisseurId!==undefined?fournisseur(c.fournisseurId):null;const ls=c.statut?lignesDe(c.id):[];
    switch(x.kind){
      case 'fiche_colis':S.screen='F';S.arg=x.r.id;h=renderFiche(x.r);break;
      case 'relier':
        if(x.r.cmdId||x.r.echantillons){h=`<div class="block ro"><div class="kv"><div class="k">Commande</div><div>${x.r.cmdId?'<b>'+x.r.cmdId+'</b>':'<span class="pill">Échantillons sans commande</span>'}</div></div>${x.r.echantillons&&!x.r.photosEchantillons?`<div class="actions">${B({label:'Corriger : il y a une commande',col:32,act:'fAucuneCorriger',args:[x.r.id],qui:['LUMECAV'],kind:'sec'})}</div>`:''}</div>`;}
        else{if(!(S.ui.relier&&S.ui.relier.recId===x.r.id))S.ui.relier={recId:x.r.id,fournId:x.r.fournisseurId,cmdChoisie:null};S.screen='E';h=renderRelier();}
        break;
      case 'photos_ech':S.screen='F';S.arg=x.r.id;h=`<div class="block${x.r.photosEchantillons?' ro':''}"><div class="kv"><div class="k">Nombre d'échantillons</div><div><input type="number" min="1" class="${x.r.echNombre?'':'next'}" value="${esc(x.r.echNombre||'')}" ${x.r.photosEchantillons||!(S.role==='LUMECAV'||S.role==='Admin')?'disabled':''} data-change="fEchNombre" data-args="${args([x.r.id])}" style="max-width:120px"></div><div class="k">Photos échantillons</div><div>${camera({key:'ech'+x.r.id,label:'Prendre les Photos échantillons',col:32,qui:['LUMECAV'],chosen:x.r.photosEchantillons,files:[['e','echantillons_'+x.r.id+'.jpg']],act:'fPhotosEch',args:[x.r.id],actif:!x.r.photosEchantillons})}</div></div></div>`;break;
      case 'devis':h=`<div class="block ro"><div class="kv"><div class="k">Fichier</div><div>${c.devisFichier?'<span class="file">'+esc(c.devisFichier)+'</span>':'<span class="muted">facture sans devis</span>'}</div><div class="k">Fournisseur lu</div><div>${esc(c.fournisseurLu||'')}</div><div class="k">Montant</div><div>${c.montant==null?'non lu':eur(c.montant)}</div><div class="k">Créée</div><div>${who(c.creePar||'Lukasz')} ${fmtDate(c.dateCreation)}</div></div></div>`;break;
      case 'fournisseur':
        if(!c.fournisseurValide){S.screen='B';if(!(S.ui.b&&S.ui.b.cmdId===c.id&&S.ui.b.etape==='B2'))S.ui.b={etape:'B2',mode:c.mode,fichier:null,lecture:false,refuse:false,cmdId:c.id,fournChoisi:c.fournisseurId};keepB=true;h=renderB();}
        else h=`<div class="block ro"><div class="kv"><div class="k">Fournisseur</div><div>${FN(fournNom(c))}</div><div class="k">IBAN de référence</div><div>${esc(f?f.iban:'')}</div><div class="k">Téléphone WhatsApp</div><div>${esc(f?f.tel:'')}</div><div class="k">Commentaire</div><div>${esc(f?f.commentaire:'')}</div></div></div>`;
        break;
      case 'lignes':
        if(!c.lignesValidees){S.screen='B';if(!(S.ui.b&&S.ui.b.cmdId===c.id&&S.ui.b.etape==='B3'))S.ui.b={etape:'B3',mode:c.mode,fichier:null,lecture:false,refuse:false,cmdId:c.id,fournChoisi:c.fournisseurId};keepB=true;h=renderB();}
        else{S.screen='C';S.arg=c.id;h=renderCLignes(c,ls,c.statut==='Annulée'||!peutModifier('C'));}
        break;
      case 'verif':S.screen='C';S.arg=c.id;h=renderC1(c,f,ls);break;
      case 'paiement':S.screen='C';S.arg=c.id;h=renderC2(c,f);break;
      case 'expedition':S.screen='C';S.arg=c.id;h=renderC3(c,c.statut==='Annulée');break;
      case 'facture':S.screen='C';S.arg=c.id;h=renderC4(c,ls,c.statut==='Annulée');break;
      case 'colis_attente':h=`<div class="block ro"><div class="kv"><div class="k">Livraison attendue</div><div class="${enRetard(c)?'orange':''}">${fmtDate(c.livraisonAttendue)}</div>${c.tracking?`<div class="k">Tracking</div><div><b>${esc(c.tracking)}</b></div>`:''}</div>${S.role==='LUMECAV'||S.role==='Admin'?`<div class="actions">${B({label:'+ Réception',col:26,act:'fNouvelle',qui:['LUMECAV']})}${B({label:'Commandes attendues',act:'go',args:['E'],kind:'sec'})}</div>`:''}</div>`;break;
      case 'colis':S.screen='F';S.arg=x.r.id;h=renderFiche(x.r);break;
      case 'video':S.screen='G';S.arg=x.r.id;h=renderGVideo(x.r,c,peutModifier('G')||peutModifier('F'),!x.r.cmdId||c.statut==='Réception en cours');break;
      case 'ech':S.screen='G';S.arg=x.r.id;h=x.r.video?renderGEch(x.r,peutModifier('G')):'<div class="block ro"><p class="empty">Après la vidéo.</p></div>';break;
      case 'ech_eval':S.screen='U';h=renderEchEval(x.r);break;
      case 'presence':case 'analyse':
        if(colisAttendu(x.l)){h=`<div class="block"><div class="kv"><div class="k">Produit</div><div><b>${esc(x.l.refFournisseur)}</b> · ${kg(x.l.quantite)}</div><div class="k">État</div><div><span class="orange">colis attendu</span></div></div><div class="actions">${B({label:'Pas reçu',col:35,act:'cPasRecu',args:[x.l.id],qui:['Lukasz']})}</div></div>`;break;}
        S.screen='G';S.arg=x.r?x.r.id:null;S.ui.hRec=x.r?x.r.id:null;h=`<div class="block${peutModifier('G')?'':' ro'}">${renderGLigne(x.l,x.r,c,peutModifier('G'))}</div>`;break;
      case 'controle':S.ui.hRec=x.r?x.r.id:(S.receptions.filter(r=>r.cmdId===c.id).pop()||{}).id;S.screen='H';S.arg=x.l.id;h=renderH();if(etapeH(x.l)==='O'){S.screen='O';S.arg=null;S.ui.oPour=x.l.id;keepO=true;h+=`<div class="block" style="border-color:var(--sel-line)"><div class="bt"><h3>Choisir le nom</h3></div>`+renderO()+'</div>';}break;
      case 'litige':S.screen='I';S.ui.iOnly=x.l.id;h=x.l.litigeTrancheLe&&!['Litige','Problème fournisseur'].includes(x.l.pretAProduire)?`<div class="block ro"><div class="kv"><div class="k">Décision</div><div><b>${esc(x.l.pretAProduire)}</b>${x.l.commentaireLukasz?' · '+esc(x.l.commentaireLukasz):''}</div><div class="k">Tranché</div><div>${who('Lukasz')} ${fmtDate(x.l.litigeTrancheLe)}</div></div></div>`:renderI();break;
      case 'etiquettes':S.screen='J';S.arg=x.l.id;S.ui.jRetourG=null;h=renderJ();break;
      case 'fiche':S.screen='K';S.arg=x.l.id;h=renderK();break;
      case 'cloture':h=`<div class="block ro"><div class="kv"><div class="k">Statut commande</div><div><span class="pill st">${esc(c.statut)}</span></div>${c.dateCloture?`<div class="k">Clôturée le</div><div>${fmtDate(c.dateCloture)}</div>`:''}</div></div>`;break;
      default:h='<div class="block ro"><p class="empty">Rien à afficher.</p></div>';
    }
  }finally{S.screen=save.screen;S.arg=save.arg;S.ui.hRec=save.hRec;if(!keepB)S.ui.b=save.b;if(!keepO)S.ui.oPour=save.oPour;S.ui.iOnly=save.iOnly;S.ui.dansParcours=false;}
  return h;
}

/* Q · Mon poste */
function renderQ(){
  if(!peutVoir('Q'))return pasVisible('Q · Mon poste');
  const perso=(S.role==='Lukasz'||S.role==='Admin')?(S.ui.qTab||'Lukasz'):S.role;
  let h=`<h2><span class="let">Q ·</span> Mon poste</h2>`;
  if(S.role==='Lukasz'||S.role==='Admin')h+=`<div class="tabs">${PERSONNES.map(r=>`<button class="${perso===r?'cur':''}" data-act="qTab" data-args="${args([r])}">${r}</button>`).join('')}</div>`;
  const ts=S.taches.filter(t=>t.ouverte&&t.pour===perso).sort((a,b)=>(a.date+a.heure)<(b.date+b.heure)?1:-1); /* la plus récente en haut */
  if(!ts.length)h+=`<p class="empty">Rien à faire pour ${esc(perso)}.</p>`;
  ts.forEach(t=>{
    const c=t.cmdId?cmd(t.cmdId):null;const four=c?fournNom(c):(t.ref||'');const cmdCourt=c?'CMD-'+c.id.slice(-3):'';
    let titre=t.titre.replace(/\s*·\s*CMD-\d{4}-\d{3}\s*$/,'');if(four)titre=titre.replace(new RegExp('\\s*'+four.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*'),' ').replace(/\s+/g,' ').trim();
    const dejaCmd=/CMD-\d{4}-\d{3}/.test(titre);titre=titre.replace(/CMD-\d{4}-(\d{3})/g,'CMD-$1');
    h+=`<div class="task"><div style="display:flex;align-items:baseline;gap:14px;flex-wrap:wrap"><div style="font-weight:800;font-size:17px;text-transform:uppercase;min-width:140px">${esc(four)}</div><div class="tt" data-act="qOuvrir" data-args="${args([t.id])}">${esc(titre)}${cmdCourt&&!dejaCmd?' <span class="muted small">'+cmdCourt+'</span>':''}</div></div>
    <div>${B({label:'Fait',col:7,act:'qFait',args:[t.id],qui:[t.pour],kind:'sec'})}</div></div>`;
  });
  return h;
}

/* R · Journal (règle globale, colonne 9) */
function renderR(){
  if(!peutVoir('R'))return pasVisible('R · Journal');
  const f=S.ui.rFiltres;
  const quis=[...new Set(S.journal.map(j=>j.qui))];
  let rows=S.journal.slice().reverse();
  if(f.qui)rows=rows.filter(j=>j.qui===f.qui);
  if(f.date)rows=rows.filter(j=>j.quand===f.date);
  if(f.objet)rows=rows.filter(j=>j.objet.toLowerCase().includes(f.objet.toLowerCase()));
  let h=`<h2><span class="let">R ·</span> Journal</h2>
  <div class="filters"><select data-change="rFiltre" data-args="${args(['qui'])}"><option value="">Personne : toutes</option>${quis.map(q=>`<option ${f.qui===q?'selected':''}>${esc(q)}</option>`).join('')}</select><input type="date" value="${f.date}" data-change="rFiltre" data-args="${args(['date'])}"><input type="text" placeholder="Objet" value="${esc(f.objet)}" data-change="rFiltre" data-args="${args(['objet'])}"></div>`;
  return h+tableJournal(rows,true);
}
/* S · Accès (règle globale, nouvel écran) */
function renderS(){
  if(!peutVoir('S'))return pasVisible('S · Accès');
  const edit=peutModifier('S');
  let h=`<h2><span class="let">S ·</span> Accès</h2>`;
  h+=`<div class="block"><table class="t"><tr><th>Écran</th>${ROLES.map(r=>`<th>${who(r)}</th>`).join('')}</tr>`;
  ECRANS_ACCES.forEach(([k,l])=>{
    h+=`<tr><td><b>${esc(l)}</b></td>`;
    ROLES.forEach(r=>{
      const v=S.acces[k]?S.acces[k][r]||'rien':'rien';const lock=k==='S'&&r==='Admin';
      h+=`<td>${edit&&!lock?`<select data-change="acces" data-args="${args([k,r])}">${NIVEAUX.map(n=>`<option ${v===n?'selected':''}>${n}</option>`).join('')}</select>`:`<span class="${v==='rien'?'muted':''}">${esc(v)}</span>`}</td>`;
    });
    h+='</tr>';
  });
  h+='</table></div>';
  return h;
}
function tableJournal(rows,full){
  if(!rows.length)return '<p class="empty">Rien pour l\'instant.</p>';
  const r=full?rows:rows.slice().reverse();
  return `<table class="t"><tr><th>Quand</th><th>Qui</th>${full?'<th>Objet</th>':''}<th>Quoi</th><th>Ancienne valeur</th><th>Nouvelle valeur</th></tr>${r.map(j=>`<tr><td class="small">${fmtDate(j.quand)} ${j.heure}</td><td>${who(j.qui)}</td>${full?`<td class="small">${esc(j.objet)}</td>`:''}<td>${esc(j.quoi)}</td><td class="small muted">${esc(j.ancienne)}</td><td class="small">${esc(j.nouvelle)}</td></tr>`).join('')}</table>`;
}



/* ---------- démarrage ---------- */
function boot(){
  try{load();}catch(e){console.error('état local illisible, démo réinitialisée',e);S=null;seed();}
  document.addEventListener('click',e=>{const el=e.target.closest('[data-act]');if(!el||el.disabled)return;const a=el.dataset.args?JSON.parse(el.dataset.args):[];act.viaClic=true;act(el.dataset.act,...a);});
  document.addEventListener('change',e=>{const el=e.target.closest('[data-change]');if(!el)return;const a=el.dataset.args?JSON.parse(el.dataset.args):[];act(el.dataset.change,...a,el.value);});
  try{render();}catch(e){console.error('rendu impossible, démo réinitialisée',e);seed();render();toast('Données locales incompatibles : démo réinitialisée');}
}
if(typeof window!=='undefined'&&typeof document!=='undefined'){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();}
</script>
</body>
</html>
