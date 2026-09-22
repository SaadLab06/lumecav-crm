function args(a){return esc(JSON.stringify(a));}
function fmtDate(iso){if(!iso)return '';const [y,m,d]=iso.split('-');return `${d}/${m}/${y}`;}
function addDays(iso,k){const d=new Date(iso+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+k);return d.toISOString().slice(0,10);}
function diffDays(a,b){return Math.round((new Date(a+'T00:00:00Z')-new Date(b+'T00:00:00Z'))/86400000);}
function eur(x){if(x==null||x==='')return '';return Number(x).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:2})+' €';}
function prixG(x){if(x==null||x==='')return '';return Number(x).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €/g';}
function kg(x){if(x==null||x==='')return '';return Number(x).toLocaleString('fr-FR')+' kg';}
function kgN(x){if(x==null||x==='')return '';return Number(x).toLocaleString('fr-FR');}
function hhmm(){const d=new Date();return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}
function uid(){S.seqId=(S.seqId||0)+1;return 'x'+S.seqId;}
function jourSemaine(iso){return ['dim.','lun.','mar.','mer.','jeu.','ven.','sam.'][new Date(iso+'T00:00:00Z').getUTCDay()];}
function who(r){return `<span class="who" style="background:${ROLE_COLOR[r]||'#666'}">${esc(r)}</span>`;}
function toast(m){const t=document.getElementById('toast');if(!t)return;t.textContent=m;t.classList.add('on');clearTimeout(toast._t);toast._t=setTimeout(()=>t.classList.remove('on'),2600);}

/* ---------- journal, Slack, tâches ---------- */
function jl(objet,quoi,ancienne,nouvelle,col,qui){
  S.journal.push({id:uid(),qui:qui||S.role,quand:S.date,heure:hhmm(),objet,quoi,ancienne:ancienne==null?'':String(ancienne),nouvelle:nouvelle==null?'':String(nouvelle),col:col||''});
}
function pushTache(t){if(S.taches.some(x=>x.ouverte&&x.pour===t.pour&&x.titre===t.titre))return null;S.taches.push(t);return t;}
function slack(o){
  let t=null;
  if(o.pour){
    t={id:uid(),pour:o.pour,titre:o.tacheTitre,type:o.tacheType,cmdId:o.cmdId||null,ligneId:o.ligneId||null,ref:o.ref||null,lien:o.lien||null,date:S.date,heure:hhmm(),ouverte:true};
    pushTache(t);
    if(o.pour2)pushTache(Object.assign({},t,{id:uid(),pour:o.pour2}));
  }
  S.slack.push({id:uid(),date:S.date,heure:hhmm(),canal:o.canal,mention:o.mention||'',titre:o.titre,lignes:o.lignes,col:o.col,tacheId:t?t.id:null,pour:o.pour||null,cmdId:o.cmdId||null,tacheTitre:o.tacheTitre||''});
}
function fermerTaches(cmdId,types,raison){
  S.taches.forEach(t=>{
    if(t.ouverte&&t.cmdId===cmdId&&types.includes(t.type)){
      t.ouverte=false;t.retireeLe=S.date;t.raison=raison;
      jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',raison,'','Automatique');
    }
  });
}

/* ---------- données ---------- */
function fournisseur(id){return S.fournisseurs.find(f=>f.id===id)||null;}
function cmd(id){return S.commandes.find(c=>c.id===id)||null;}
function lignesDe(cmdId){return S.lignes.filter(l=>l.cmdId===cmdId);}
function FN(nom){return `<b>${esc(String(nom||'').toUpperCase())}</b>`;}
function fournNom(c){const f=c.fournisseurId?fournisseur(c.fournisseurId):null;return f?f.nom:(c.fournisseurLu||'');}
function rec(id){return S.receptions.find(r=>r.id===id)||null;}
function nextRecId(){const y=S.date.slice(0,4);S.seqRec[y]=(S.seqRec[y]||0)+1;return `REC-${y}-${String(S.seqRec[y]).padStart(3,'0')}`;}
function lignesG(cmdId){return lignesDe(cmdId).slice().sort((a,b)=>(a.nouveau==='oui'?1:0)-(b.nouveau==='oui'?1:0));}
function colisAttendu(l){return l.presence==='absent'&&!l.pretAProduire;}
function attendueParE(c){return c.statut==='Payé'||c.statut==='Expédié'||(c.statut==='Réception en cours'&&lignesDe(c.id).some(colisAttendu));}
function questions(l){return CHECKLIST.filter(q=>l.nouveau!=='oui'||q[0]!=='identique');}
function grammageTxt(g){return g>=1000?(g/1000).toLocaleString('fr-FR')+' kg':g+' g';}
function sachets(l){if(l.quantiteRecue==null||!l.grammage)return null;const tot=Math.round(Number(l.quantiteRecue)*1000);const n=Math.floor(tot/l.grammage);const reste=tot-n*l.grammage;return {n,reste};}
function sachetsTxt(l){const s=sachets(l);if(!s)return '';return `${s.n} sachet${s.n>1?'s':''} de ${grammageTxt(l.grammage)}${s.reste?` + 1 sachet de ${s.reste} g`:''}`;}
function etapeH(l){
  if(l.pretAProduire)return 'fin';
  if(l.quantiteRecue==null)return 1;
  if(!l.checklist)return 2;
  if(!l.sachetsDiff)return 3;
  if(!l.photoProduit)return 4;
  if(l.nouveau!=='oui')return 4;
  if(!l.caracteristiques)return 5;
  if(!l.nomPropose)return 'O';
  return 6;
}
function verdict(l,r){
  const motifs=[];
  if(Number(l.quantiteRecue)<Number(l.quantite))motifs.push('quantité');
  questions(l).forEach(([k,label,opts,bon])=>{if(l.checklist[k]!==bon)motifs.push(label.toLowerCase());});
  if(l.sachetsDiff==='oui')motifs.push('différence entre sachets fournisseur');
  const c=cmd(l.cmdId);
  if(!motifs.length){
    l.pretAProduire='Prêt à produire';l.motifs=[];
    l.grammage=GRAMMAGE[l.categorie]||250;
    jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Prêt à produire ?','','Prêt à produire','46','Automatique');
    jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Grammage sachet','',grammageTxt(l.grammage)+' · '+sachetsTxt(l),'49','Automatique');
  }else{
    l.pretAProduire='Litige';l.motifs=motifs;
    jl('Commande '+c.id+' · ligne '+l.refFournisseur,'Prêt à produire ?','','Litige : '+motifs.join(', '),'47','Automatique');
    slack({col:'47',canal:'#reception',mention:'@Lukasz',titre:'Litige',lignes:[`N° commande : ${c.id}`,`Fournisseur : ${fournNom(c)}`,`Réf. Fournisseur : ${l.refFournisseur}`,`Batch : ${l.batch||''}`,`Motif(s) : ${motifs.join(', ')}`,`Colis abîmé : ${r&&r.colisAbime?'oui':'non'}`,`Photo produit ouvert : ${l.photoProduit||''}`,'Fiche commande : [lien]'],pour:'Lukasz',tacheTitre:`Litige ${l.refFournisseur} · ${c.id}`,tacheType:'litige',cmdId:c.id,lien:{screen:'C',arg:c.id},ligneId:l.id});
  }
  verifierCloture(c);
}
/* ---------- stock (Phase E) ---------- */
function refsStock(){const set=new Set();S.sachets.forEach(x=>{if(x.refCbdoo)set.add(x.refCbdoo);});S.mouvements.forEach(m=>{if(m.refCbdoo)set.add(m.refCbdoo);});return [...set];}
function signe(m){return ['entrée local','entrée box','retour client'].includes(m.type)?1:(['sortie vide','sortie box','sortie échantillon','perte','remplacement'].includes(m.type)?-1:0);}
function stockLieu(ref,lieu){return S.mouvements.filter(m=>m.refCbdoo===ref&&m.lieu===lieu&&!m.special).reduce((s,m)=>s+signe(m)*m.grammes,0);}
function stockLocal(ref){return stockLieu(ref,'local');}
function stockBox(ref){return stockLieu(ref,'box');}
function stockTotal(ref){return stockLocal(ref)+stockBox(ref);}
function stockTheorique(ref){const achats=S.mouvements.filter(m=>m.refCbdoo===ref&&m.type==='entrée box').reduce((s,m)=>s+m.grammes,0);const ventes=S.ventes.filter(v=>v.refCbdoo===ref&&v.etat==='enregistrée').reduce((s,v)=>s+v.grammes,0);const autres=S.mouvements.filter(m=>m.refCbdoo===ref&&['sortie échantillon','perte','remplacement'].includes(m.type)).reduce((s,m)=>s+m.grammes,0);const retours=S.mouvements.filter(m=>m.refCbdoo===ref&&m.type==='retour client').reduce((s,m)=>s+m.grammes,0);return achats-ventes-autres+retours;}
function sachetsRef(ref){return S.sachets.filter(x=>x.refCbdoo===ref&&!x.special);}
function sachetSpecial(ref,type){return S.sachets.find(x=>x.refCbdoo===ref&&x.special===type)||null;}
function ventesDepuisOui(ref,option){const d=S.dernierOui[ref];return S.ventes.filter((v,i)=>v.refCbdoo===ref&&v.etat==='enregistrée'&&(option?v.option===option:!v.option)&&(option||!d||v.date>d.date||(v.date===d.date&&(v.seq||i+1)>d.seq))).reduce((s,v)=>s+v.grammes,0);}
function videsDepuisOui(ref){return sachetsRef(ref).filter(x=>x.lieu==='Vide'&&!x.fermeOui);}
function stockOption(ref,type){const sp=sachetSpecial(ref,type);if(!sp)return 0;return Math.max(0,sp.poids-(type==='smallbud'?ventesDepuisOui(ref,'smallbud'):0));}
function quantiteLot(ref){const l=dernierBatchRef(ref);if(!l)return 0;return S.sachets.filter(x=>x.batch===l.batch&&!x.special).reduce((s,x)=>s+(x.poidsInitial||x.poids),0);}
function nbSachets(ref,lieu){return sachetsRef(ref).filter(x=>x.lieu===lieu).length;}
function dernierBatchRef(ref){const ls=S.lignes.filter(l=>l.refCbdoo===ref&&l.batch).sort((a,b)=>(a.etiquettesImprimees||a.dateCreationLigne||'')<(b.etiquettesImprimees||b.dateCreationLigne||'')?1:-1);return ls[0]||null;}
function categorieRef(ref){const l=dernierBatchRef(ref);return l?l.categorie:'Cher';}
function grammageRef(ref){const l=dernierBatchRef(ref);return l&&l.grammage?l.grammage:(GRAMMAGE[categorieRef(ref)]||250);}
function ventesG(ref,jours){const depuis=addDays(S.date,-jours);return S.ventes.filter(v=>v.refCbdoo===ref&&v.etat==='enregistrée'&&v.date>depuis).reduce((s,v)=>s+v.grammes,0);}
function rupture(ref){const g=ventesG(ref,FENETRE);const vitesse=g/FENETRE;if(!vitesse)return {vitesse:0,jours:null,date:null,risque:false};const total=stockTotal(ref);const jours=Math.floor(total/vitesse);return {vitesse:Math.round(vitesse*10)/10,jours,date:addDays(S.date,jours),risque:jours<=SEUIL_RISQUE};}
function vendables(ref){return Math.max(0,stockTotal(ref)-ventesDepuisOui(ref));}
function localBas(ref){return stockLocal(ref)<=grammageRef(ref);}
function enRupture(ref){return !!S.ruptures[ref]&&!S.ruptures[ref].retour;}
function nonVides(ref){return sachetsRef(ref).filter(x=>x.lieu!=='Vide');}
function aRamener(){return refsStock().filter(ref=>rupture(ref).risque&&localBas(ref)&&stockBox(ref)>0).map(ref=>({ref,local:stockLocal(ref),box:stockBox(ref),rupture:rupture(ref).date,nb:nbSachets(ref,'Au box'),emplacement:'à définir'}));}
function aRecommanderListe(){return refsStock().filter(ref=>rupture(ref).risque&&stockBox(ref)<=0).map(ref=>{const l=dernierBatchRef(ref);const c=l?cmd(l.cmdId):null;return {ref,total:stockTotal(ref),rupture:rupture(ref).date,fournisseur:c?fournNom(c):'',refFournisseur:l?l.refFournisseur:'',prix:l?l.prix:null,batch:l?l.batch:'',fournisseurId:c?c.fournisseurId:null};});}
function boxAvec(ref){return S.boxProduits.filter(b=>compo(b).lignes.some(x=>x.refCbdoo===ref));}
function compo(b){return b.compositions[b.compositions.length-1];}
function aDeposer(){const last=S.plansBox.length?S.plansBox[S.plansBox.length-1].date:'';return S.sachets.filter(x=>x.lieu==='Au box'&&x.planId!=='seed'&&!x.planId);}
function fiches(){return S.lignes.filter(l=>l.ficheProduit&&STATUTS_FICHE.includes(l.ficheProduit.statut)&&!(l.ficheProduit.statut==='Terminé'&&l.ficheProduit.statutDepuis&&diffDays(S.date,l.ficheProduit.statutDepuis)>30));}
function responsableFiche(st){return ['Caractéristiques remplies','Nom validé'].includes(st)?'Gauthier':'Karol';}
function prixDefaut(l){const o={};VARIATIONS.forEach(v=>{o[v]='';});return o;}
function idWooDepuisLien(lien){const m=String(lien||'').match(/cbdoo\.fr\/produit\/([a-z0-9-]+)/i);if(!m)return null;let h=0;for(const ch of m[1])h=(h*31+ch.charCodeAt(0))%9000;return String(1000+h);}
function statutFiche(l,st,col){const avant=l.ficheProduit.statut;l.ficheProduit.statut=st;l.ficheProduit.statutDepuis=S.date;jl('Fiche produit '+(l.refCbdoo&&l.refCbdoo!=='Nom à proposer'?l.refCbdoo:l.batch),'Statut fiche produit',avant,st,col);}
function threadMsg(l,texte,pour,tacheTitre,tacheType,col){slack({col,canal:'#produits',mention:pour?'@'+pour:'',titre:`Thread ${l.nomPropose?l.nomPropose.nom:l.refFournisseur}`,lignes:[texte],pour:pour||null,tacheTitre,tacheType,cmdId:l.cmdId,lien:{screen:'K',arg:l.id},ligneId:l.id});}
function fermerTachesLigne(ligneId,types,raison){S.taches.forEach(t=>{if(t.ouverte&&t.ligneId===ligneId&&types.includes(t.type)){t.ouverte=false;t.retireeLe=S.date;t.raison=raison;jl('Mon poste de '+t.pour,'Tâche retirée : '+t.titre,'ouverte',raison,'','Automatique');}});}
const ECH_CHAMPS=[['nom','Nom donné par le fournisseur','text'],['type','Fleur ou Résine','select',['Fleur','Résine']],['taille','Taille des buds','select',['Grande','Small bud']],['aspect','Aspect des buds (ou résine)','text'],['odeur','Odeur des buds (ou résine)','text'],['gout','Goût','text'],['note','Note /10','number'],['menu','Rajouter au menu ?','select',['Oui','Non']],['commentaire','Commentaire','text']];
function echEvalAttendue(r){return !!(r&&((r.echColis&&r.echColis.oui&&r.echColis.photo)||(r.echantillons&&r.photosEchantillons)));}
function echNombre(r){return Math.max(1,Number(r.echColis&&r.echColis.nombre)||Number(r.echNombre)||1);}
function echEvalRows(r){S.ui.echEval=S.ui.echEval||{};if(!S.ui.echEval[r.id])S.ui.echEval[r.id]=Array.from({length:echNombre(r)},()=>({}));const rows=S.ui.echEval[r.id];while(rows.length<echNombre(r))rows.push({});return rows;}
function echEvalComplet(rows){return rows.every(x=>x.type&&x.taille&&x.note!==''&&x.note!=null&&x.menu);}
function _echEvalChamp(recId,i,champ,val){const r=rec(recId);if(!r)return;const rows=echEvalRows(r);if(!rows[i])return;rows[i][champ]=val;}
function _echEvaluer(recId){const r=rec(recId);if(!r||r.echEvalLe||!echEvalAttendue(r))return;const rows=echEvalRows(r);if(!echEvalComplet(rows)){toast('Type, taille, note et menu pour chaque échantillon');return;}
  r.echEval=rows.map(x=>Object.assign({},x));r.echEvalLe=S.date;r.echEvalPar=S.role;delete S.ui.echEval[r.id];
  const c=r.cmdId?cmd(r.cmdId):null;const objet=c?'Commande '+c.id:'Réception '+r.id;const four=c?fournNom(c):(r.expediteur||'');
  jl(objet,'Échantillons évalués ('+r.id+')','',rows.map((x,i)=>`${i+1}. ${x.nom||'sans nom'} · ${x.type} · ${x.taille} · ${x.note}/10 · menu ${x.menu}`).join(' ; '),'79');
  retirerTaches(t=>t.type==='ech_eval'&&t.titre.endsWith(r.id),'Échantillons évalués');
  const oui=rows.filter(x=>x.menu==='Oui');
  slack({col:'79',canal:'#reception',mention:'@Lukasz',titre:'Échantillons évalués',lignes:[`Fournisseur : ${four}`,`N° réception : ${r.id}`+(c?` · N° commande : ${c.id}`:''),`Échantillons : ${rows.length}, à rajouter au menu : ${oui.length}`,...rows.map((x,i)=>`  ${i+1}. ${x.nom||'sans nom'} · ${x.type} · ${x.taille} · note ${x.note}/10 · menu ${x.menu}${x.commentaire?' · '+x.commentaire:''}`),'Réception : [lien]'],pour:'Lukasz',tacheTitre:`Échantillons ${four} : décider · ${r.id}`,tacheType:'ech_decision',cmdId:c?c.id:null,lien:{screen:'U',arg:c?c.id:r.id}});
  if(c)verifierCloture(c);
  toast('Évaluation enregistrée, Lukasz est prévenu');}
function renderEchEval(r){
  const lum=S.role==='LUMECAV'||S.role==='Admin';const fait=!!r.echEvalLe;const rows=fait?r.echEval:echEvalRows(r);
  let h=`<div class="block${fait?' ro':''}"><div class="bt"><h3>Évaluation des échantillons</h3></div>`;
  if(!fait)h+=`<p class="small muted">Un questionnaire par échantillon reçu (${rows.length}). Type, taille, note et menu sont obligatoires.</p>`;
  h+=`<div style="overflow-x:auto"><table class="t"><tr><th>#</th>${ECH_CHAMPS.map(f=>`<th>${esc(f[1])}</th>`).join('')}</tr>`;
  rows.forEach((x,i)=>{h+=`<tr><td>${i+1}</td>${ECH_CHAMPS.map(f=>{const v=x[f[0]]==null?'':x[f[0]];if(fait)return `<td>${esc(String(v))}</td>`;
    if(f[2]==='select')return `<td><select class="${v?'':'next'}" ${lum?'':'disabled'} data-change="echEvalChamp" data-args="${args([r.id,i,f[0]])}"><option value=""></option>${f[3].map(o=>`<option ${v===o?'selected':''}>${o}</option>`).join('')}</select></td>`;
    if(f[2]==='number')return `<td><input type="number" min="0" max="10" class="${v===''?'next':''}" ${lum?'':'disabled'} value="${esc(String(v))}" data-change="echEvalChamp" data-args="${args([r.id,i,f[0]])}" style="max-width:70px"></td>`;
    return `<td><input type="text" ${lum?'':'disabled'} value="${esc(String(v))}" data-change="echEvalChamp" data-args="${args([r.id,i,f[0]])}" style="min-width:140px"></td>`;}).join('')}</tr>`;});
  h+='</table></div>';
  if(fait)h+=`<div class="small muted" style="margin-top:8px">Évalués le ${fmtDate(r.echEvalLe)} par ${esc(r.echEvalPar)} · Lukasz prévenu</div>`;
  else h+=`<div class="actions">${B({label:'Enregistrer l\'évaluation',col:79,act:'echEvaluer',args:[r.id],qui:['LUMECAV'],actif:echEvalComplet(rows),raison:'Type, taille, note et menu pour chaque échantillon'})}</div>`;
  return h+'</div>';
}
function verifierCloture(c){
  if(c.statut!=='Réception en cours')return;
  if(S.receptions.some(r=>r.cmdId===c.id&&echEvalAttendue(r)&&!r.echEvalLe))return; /* échantillons à évaluer d'abord (colonne 79) */
  const ls=lignesDe(c.id);
  const ok=ls.length&&ls.every(l=>['Prêt à produire','Retour fournisseur','Pas reçu'].includes(l.pretAProduire)&&(l.pretAProduire==='Pas reçu'||(l.refCbdoo&&l.refCbdoo!=='Nom à proposer'))&&(l.nouveau!=='oui'||l.pretAProduire!=='Prêt à produire'||(l.ficheProduit&&['En ligne','Terminé'].includes(l.ficheProduit.statut))));
  if(!ok)return;
  c.statut='Clôturée';c.dateCloture=S.date;
  jl('Commande '+c.id,'Statut commande','Réception en cours','Clôturée','80','Automatique');
}
function nextCmdId(){const y=S.date.slice(0,4);S.seqCmd[y]=(S.seqCmd[y]||0)+1;return `CMD-${y}-${String(S.seqCmd[y]).padStart(3,'0')}`;}
/* Colonne 3, ligne Saad : dernier achat du même produit = même Fournisseur + même Réf. Fournisseur, à l'identique */
function dernierAchat(fournId,ref,saufCmdId){
  if(!fournId||!ref)return null;
  let best=null;
  S.lignes.forEach(l=>{
    if(l.cmdId===saufCmdId||!l.batch||l.refFournisseur!==ref)return;
    const c=cmd(l.cmdId);if(!c||c.fournisseurId!==fournId)return;
    if(!best||c.dateCreation>cmd(best.cmdId).dateCreation)best=l;
  });
  return best;
}
function qualifierLigne(l,c){
  const d=dernierAchat(c.fournisseurId,l.refFournisseur,c.id);
  if(d){l.type=d.type;l.nouveau='non';l.trouve={refCbdoo:d.refCbdoo,batch:d.batch};}
  else{l.type='Fleur';l.nouveau='oui';l.trouve=null;}
  l.categorie='Cher';
}
function requalifier(c){lignesDe(c.id).forEach(l=>qualifierLigne(l,c));}
/* Colonne 8, ligne Saad : 3 comparaisons */
function calcComparaisons(c){
  const f=fournisseur(c.fournisseurId);
  const prix=lignesDe(c.id).map(l=>{
    const d=dernierAchat(c.fournisseurId,l.refFournisseur,c.id);
    let res='jamais acheté';
    if(d)res=(Number(d.prix)===Number(l.prix))?'OK':'écart';
    return {ligneId:l.id,ref:l.refFournisseur,prix:l.prix,dernier:d?d.prix:null,res};
  });
  const four={lu:c.fournisseurLu,fiche:f?f.nom:'',res:c.illisible?'à définir':(f&&c.fournisseurLu===f.nom?'OK':'écart')};
  const iban={lu:c.ibanLu,ref:f?f.iban:'',res:c.illisible?'à définir':(f&&c.ibanLu===f.iban?'OK':'écart')};
  c.comparaisons={prix,fournisseur:four,iban};
  jl('Commande '+c.id,'3 comparaisons calculées','',`prix : ${prix.map(p=>p.res).join(', ')} · fournisseur : ${four.res} · IBAN : ${iban.res}`,'8','Automatique');
}
function enRetard(c){return (c.statut==='Payé'||c.statut==='Expédié')&&c.livraisonAttendue&&c.livraisonAttendue<S.date;}
function joursRetard(c){return diffDays(S.date,c.livraisonAttendue);}
function montantNet(c){const a=S.avoirs.filter(x=>x.cmdId===c.id).reduce((s,x)=>s+Number(x.montant||0),0);return c.montant==null?null:Number(c.montant)-a;}
function estArchivee(c){return c.statut==='Annulée'||(c.statut==='Clôturée'&&c.dateCloture&&diffDays(S.date,c.dateCloture)>30);}
function problemeEnCours(c){return !!(c.probleme&&c.probleme.enCours);}
function casesToutesCochees(c){return CASES.every(([k])=>c.cases[k]&&c.cases[k].coche);}

/* ---------- données de démo ---------- */
