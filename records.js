/* Cogiku V2.7.0.16 — records personnels et communautaires. */
(()=>{'use strict';
const GROUPS=[['2x3','3x2'],['3x3'],['3x4','4x3'],['4x4'],['4x5','5x4'],['5x5'],['5x6']];
const PERIODS=[['7','7 jours'],['30','30 jours'],['12m','12 mois'],['all','Toujours']];
const DAY=86400000, MINE='local-profile', PERSONAL_LIMIT=50, ANNOUNCE_PERSONAL_LIMIT=10;
const category=format=>GROUPS.find(g=>g.includes(format))?.[0]||null;
const label=format=>GROUPS.find(g=>g[0]===format)?.join(' / ').replaceAll('x','×')||'';
function personalRows(games,attempts,pseudo,renumber=id=>id){
 const out=[];
 for(const g of games){
  const gridId=renumber(g.libraryGridId),date=Date.parse(g.date),attempt=attempts.get(g.id);
  if(g.outcome!==undefined&&g.outcome!=='won')continue;
  // Toute grille gagnée est éligible indépendamment de son mode.
  if(typeof gridId!=='string'||!/^\d+x\d+-\d{4,}$/.test(gridId)||gridId.split('-')[0]!==g.format||!category(g.format))continue;
  // Ne pas inventer les critères inconnus des anciennes données.
  if(![g.timeMs,attempt,g.aids,g.errors].every(Number.isSafeInteger)||g.timeMs<=0||attempt<1||g.aids<0||g.errors<0||!Number.isFinite(date)||typeof g.id!=='string'||!g.id)continue;
  out.push({id:g.id,gridId,format:g.format,player:MINE,pseudo:pseudo||'Moi',timeMs:g.timeMs,attempt,aids:g.aids,errors:g.errors,date,mine:true});
 }
 return out;
}
function cutoff(period,now){
 if(period==='all')return -Infinity;
 if(period==='7'||period==='30')return now-Number(period)*DAY;
 if(period==='12m'){
  const d=new Date(now),day=d.getUTCDate();d.setUTCDate(1);d.setUTCFullYear(d.getUTCFullYear()-1);
  const max=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(day,max));return +d;
 }
 throw Error('Période inconnue.');
}
function compare(a,b){
 return a.attempt-b.attempt||a.aids-b.aids||a.errors-b.errors||a.timeMs-b.timeMs||a.date-b.date||a.player.localeCompare(b.player)||a.id.localeCompare(b.id);
}
function rank(rows,format,period,now){
 const begin=cutoff(period,now),seen=new Set(),best=[];
 for(const r of rows.filter(r=>category(r.format)===format&&r.date>=begin&&r.date<=now).sort(compare)){
  const key=JSON.stringify([r.player,r.gridId]);if(seen.has(key))continue;seen.add(key);best.push(r);
 }
 return best.map((r,i)=>({...r,rank:i+1}));
}
function model(own,others,format,period,now){
 const community=rank([...own,...others],format,period,now);
 const personal=community.filter(r=>r.mine).slice(0,PERSONAL_LIMIT).map((r,i)=>({...r,personalRank:i+1}));
 return {personal,community,top50:community.slice(0,50)};
}
function window10(top50,focus){
 if(top50.length<=10)return top50;
 const row=top50.findIndex(r=>r.mine&&r.id===focus);
 const start=row<0?0:Math.min(Math.max(0,row-5),top50.length-10);
 return top50.slice(start,start+10);
}
function qualifying(own,others,ids,now){
 const selected=new Set(ids),found=[];
 for(const [format] of GROUPS){
  const m=model(own,others,format,'all',now);
  for(const r of m.community){
   if(r.mine&&selected.has(r.id)&&(r.rank<=50||m.personal.some(p=>p.id===r.id&&p.personalRank<=ANNOUNCE_PERSONAL_LIMIT)))found.push({format,id:r.id});
  }
 }
 return found;
}
const hashOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function decodeSnapshot(payload){
 const data=typeof payload==='string'?JSON.parse(payload):payload;
 if(data?.version!=='records-real-prod-v1'||!Number.isSafeInteger(data.generatedAt)||data.generatedAt<=0||!data.periods)throw Error('Snapshot invalide.');
 const validRow=(r,format,total)=>r&&hashOK(r.id)&&hashOK(r.playerKey)&&typeof r.pseudo==='string'&&r.pseudo.length>0&&typeof r.gridId==='string'&&/^\d+x\d+-\d{4,}$/.test(r.gridId)&&category(r.gridId.split('-')[0])===format&&[r.rank,r.attempt,r.aids,r.errors,r.timeMs].every(Number.isSafeInteger)&&r.rank>=1&&r.rank<=total&&r.attempt>=1&&r.aids>=0&&r.errors>=0&&r.timeMs>=1&&(r.day===undefined||typeof r.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.day)&&new Date(r.day+'T00:00:00Z').toISOString().slice(0,10)===r.day);
 for(const [period] of PERIODS)for(const [format] of GROUPS){
  const d=data.periods[period]?.[format];
  if(!d||!Number.isSafeInteger(d.total)||d.total<0||!Array.isArray(d.top50)||d.top50.length!==Math.min(50,d.total)||!d.personal||Array.isArray(d.personal))throw Error('Catégorie invalide.');
  if(!d.top50.every((r,i)=>validRow(r,format,d.total)&&r.rank===i+1))throw Error('Top 50 invalide.');
  for(const [k,rows] of Object.entries(d.personal)){
   if(!hashOK(k)||!Array.isArray(rows)||!rows.length||rows.length>PERSONAL_LIMIT||!rows.every((r,i)=>validRow(r,format,d.total)&&r.playerKey===k&&(i===0||rows[i-1].rank<r.rank)))throw Error('Top personnel invalide.');
  }
 }
 return data;
}
function serverModel(data,playerKey,format,period){
 const d=data?.periods?.[period]?.[format];
 if(!d)return {personal:[],community:[],top50:[]};
 const top50=d.top50.map(r=>({...r,mine:r.playerKey===playerKey}));
 // Compatibilité pendant la mise à jour serveur : récupérer aussi les
 // propres lignes du Top 50 communautaire, même avec l'ancien Top 10.
 const own=Object.prototype.hasOwnProperty.call(d.personal,playerKey)?d.personal[playerKey]:[];
 const personal=[...new Map([...own,...top50.filter(r=>r.mine)].map(r=>[r.gridId,r])).values()]
  .sort((a,b)=>a.rank-b.rank).slice(0,PERSONAL_LIMIT).map((r,i)=>({...r,mine:true,personalRank:i+1}));
 return {personal,community:top50,top50};
}
// Le classement communautaire reste strictement le résultat publié. La
// colonne personnelle réunit aussi les victoires locales jamais partagées.
const scoreCompare=(a,b)=>a.attempt-b.attempt||a.aids-b.aids||a.errors-b.errors||a.timeMs-b.timeMs;
// Une première performance ou une égalité ne bat pas un record précédent.
function beatsPersonalBest(candidate,previous){
 const format=category(candidate.format||candidate.gridId?.split('-')[0]);
 const same=previous.filter(r=>category(r.format||r.gridId?.split('-')[0])===format);
 return !!format&&same.length>0&&same.every(r=>scoreCompare(candidate,r)<0);
}

function personalModel(data,playerKey,format,period,local,now){
 const server=serverModel(data,playerKey,format,period);
 const ownBest=rank(local,format,period,now);
 const combined=new Map(server.personal.map(r=>[r.gridId,{...r,published:true}]));
 for(const r of ownBest){
  const known=combined.get(r.gridId);
  // En cas d'égalité, garder la ligne serveur et son rang confirmé.
  if(!known||scoreCompare(r,known)<0)combined.set(r.gridId,{...r,rank:null,published:false});
 }
 const sorted=[...combined.values()].sort((a,b)=>scoreCompare(a,b)||
   (a.published&&b.published?a.rank-b.rank:a.published!==b.published?(a.published?-1:1):
   a.date-b.date||a.id.localeCompare(b.id)));
 return {...server,personal:sorted.slice(0,PERSONAL_LIMIT).map((r,i)=>({...r,personalRank:i+1}))};
}
const core={GROUPS,PERIODS,category,label,personalRows,cutoff,compare,rank,model,window10,qualifying,decodeSnapshot,serverModel,personalModel,confirmed,beatsPersonalBest};
if(typeof module!=='undefined'&&module.exports){module.exports=core;return;}
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,action)=>{const b=node('button',text);b.type='button';b.onclick=action;return b};
let hooks,dialog=null,remote=null,loading=null,requestVersion=0,source='local',readMs=null,actor=null,playerKey=null;
let pendingAnnouncements=new Map(),polling=false,lastPoll=0,timer=null;
let recordGridRequest=null,scrollObserver=null,scrollKey=null,scrollFocus={};
const state={format:'2x3',period:'all',focus:null,announcements:[],current:0};
function myRows(){
 const games=hooks.games(),attempts=hooks.attempts(games);
 return personalRows(games,attempts,hooks.pseudo(),hooks.renumber);
}
function time(ms){
 const sec=Math.floor(ms/1000),h=Math.floor(sec/3600),m=Math.floor(sec/60)%60,s=sec%60;
 return (h?h+':':'')+String(m).padStart(2,'0')+"'"+String(s).padStart(2,'0')+'"';
}
// Le serveur ne publie que le jour (Europe/Paris), sans heure.
function compactDate(row){
 if(typeof row.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.day)){
  const [y,m,d]=row.day.split('-');return d+'/'+m+'/'+y.slice(-2);
 }
 if(Number.isFinite(row.date)&&row.date>0)return new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',year:'2-digit'}).format(row.date);
 return '—';
}
async function previewRecordGrid(gridId,control){
 const owner=dialog,profile=profileIdentity();
 if(!owner?.open||typeof hooks.previewGrid!=='function'||recordGridRequest?.owner===owner)return;
 const request={owner};recordGridRequest=request;
 const current=()=>recordGridRequest===request&&dialog===owner&&owner.open&&profileIdentity()===profile;
 control.disabled=true;control.setAttribute('aria-busy','true');
 try{await hooks.previewGrid(gridId,current,()=>{if(dialog===owner&&owner.open)owner.close()});}
 catch(e){if(current())alert('Impossible d’ouvrir la grille : '+e.message)}
 finally{if(recordGridRequest===request)recordGridRequest=null;control.disabled=false;control.setAttribute('aria-busy','false')}
}
function renderTable(rows,personal,focus=state.focus,emptyText='Aucun record.'){
 const table=node('table',undefined,'rec-table'+(personal?'':' rec-community'));
 const head=table.createTHead().insertRow();
 for(const h of ['Rg','Grille','Jeu']){const th=node('th',h);if(!personal&&h==='Rg')th.setAttribute('aria-label','Rang et pseudo');head.append(th);}
 const body=table.createTBody();
 for(const r of rows){
  const tr=body.insertRow(),highlight=r.mine&&r.id===focus;
  if(highlight){tr.className='rec-new';tr.setAttribute('aria-label','Nouveau record');}
  else if(r.mine&&!personal)tr.className='rec-mine';
  const rankCell=tr.insertCell();rankCell.append(node('strong',String(personal?r.personalRank:r.rank)));
  if(personal)rankCell.append(node('small',Number.isInteger(r.rank)?'('+r.rank+')':'—','rec-community-rank'));
  else{const pseudo=node('small',r.pseudo,'rec-pseudo');pseudo.setAttribute('title',r.pseudo);rankCell.append(pseudo);}
  const name=tr.insertCell();
  const gridLabel=hooks.gridName(r.gridId);
  if(typeof hooks.previewGrid==='function'){
   const link=button(gridLabel,()=>void previewRecordGrid(r.gridId,link));link.className='rec-grid rec-grid-link';link.setAttribute('aria-label','Afficher la grille '+gridLabel);name.append(link);
  }else name.append(node('span',gridLabel,'rec-grid'));
  name.append(node('span',compactDate(r),'rec-date'));
  const result=tr.insertCell();
  const meta=node('small',undefined,'rec-meta');
  const attempt=node('span',String(r.attempt)),errors=node('span',String(r.errors)),aids=node('span',String(r.aids));
  if(r.attempt!==1)attempt.className='rec-attempt-alert';
  if(r.errors>0)errors.className='rec-errors-alert';
  if(r.aids>0)aids.className='rec-aids-alert';
  const values=r.attempt!==1||r.errors>0?node('span',undefined,'criteria-warning'):meta;
  values.append(attempt,node('span','/'),errors,node('span','/'),aids);
  if(values!==meta)meta.append(values);
  result.append(node('strong',time(r.timeMs),'rec-time'),meta);
 }
 if(!rows.length){const td=body.insertRow().insertCell();td.colSpan=3;td.className='rec-empty';td.textContent=emptyText;}
 return table;
}
// Mesurer dix lignes réelles (y compris les critères encadrés et les dates).
function sizeRecordsScroll(scroller,table){
 if(!table.rows||!scroller.style)return;
 const end=table.rows[Math.min(10,table.rows.length-1)];
 if(end)scroller.style.maxHeight=Math.ceil(end.getBoundingClientRect().bottom-table.getBoundingClientRect().top)+'px';
}
function switchFocus(n){
 state.current=n;const item=state.announcements[n];state.format=item.format;state.focus=item.id;state.period='all';render();
}
function render(){
 if(!dialog?.open)return;
 if(state.announcements.some(a=>a.profile&&a.profile!==profileIdentity())){state.focus=null;state.announcements=[];state.current=0;}
 if(identity()!==actor){remote=null;playerKey=null;source='local';load(true);}
 const m=personalModel(remote,playerKey,state.format,state.period,myRows(),Date.now());
 const item=state.announcements.find(a=>a.id===state.focus);
 // Le même résultat porte son identifiant local avant publication, puis
 // son identifiant haché dans le classement serveur. Garder la surbrillance.
 const focus=item?.key&&[...m.personal,...m.top50].some(r=>r.mine&&r.id===item.key)?item.key:state.focus;
 const isNew=state.focus!==null;
 const title=isNew?'Nouveau record ! · Top 50':'Records de grilles · Top 50';
 const content=node('div',undefined,'rec-content');
 const titleNode=node('h2',title,'rec-title'+(isNew?' rec-title-new':''));
 const topbar=node('div',undefined,'rec-topbar');topbar.append(titleNode,button('Fermer',()=>dialog.close()));content.append(topbar);
 const banner=node('p','Records personnels et classements communautaires.','rec-banner');content.append(banner);
 if(state.announcements.length>1){
  const nav=node('div',undefined,'rec-controls');
  const prev=button('←',()=>switchFocus(state.current-1));prev.disabled=state.current===0;
  const next=button('→',()=>switchFocus(state.current+1));next.disabled=state.current===state.announcements.length-1;
  nav.append(prev,node('span','Record '+(state.current+1)+' / '+state.announcements.length),next);content.append(nav);
 }
 const controls=node('div',undefined,'rec-controls'),format=node('select'),period=node('select');
 for(const [f] of GROUPS){const opt=node('option',label(f));opt.value=f;format.append(opt);}
 for(const [p,l] of PERIODS){const opt=node('option',l);opt.value=p;period.append(opt);}
 format.value=state.format;format.setAttribute('aria-label','Format');period.value=state.period;period.setAttribute('aria-label','Période');
 format.onchange=()=>{state.format=format.value;state.focus=null;state.announcements=[];render()};
 period.onchange=()=>{state.period=period.value;state.focus=null;state.announcements=[];render()};
 controls.append(format,period);content.append(controls);
 if(isNew){
  const community=m.community.find(r=>r.mine&&r.id===focus),personal=m.personal.find(r=>r.id===focus);
  const ranks=[personal?'Personnel : '+personal.personalRank+' / 50':null,community&&community.rank<=50?'Communauté : '+community.rank+' / 50':null].filter(Boolean).join(' · ');
  if(ranks)content.append(node('p',ranks,'rec-ranks'));
  if(item&&!Number.isInteger(personal?.rank)&&!community){
   const note=item.status==='pending'?'Rang communautaire en cours de calcul…':item.status==='private'?'Record personnel non partagé.':item.status==='expired'?'Rang communautaire non confirmé. Consulte Records ultérieurement.':null;
   if(note)content.append(node('p',note,'rec-legend'));
  }
 }
 const legend=node('p','Temps de jeu · tentative / erreurs / aides','rec-legend');content.append(legend);
 const columns=node('div',undefined,'rec-columns');
 const personal=node('section',undefined,'rec-section');
 const personalScroll=node('div',undefined,'rec-personal-scroll');
 personalScroll.setAttribute('tabindex','0');personalScroll.setAttribute('role','region');personalScroll.setAttribute('aria-label','Classement personnel, jusqu’à 50 places');
 const personalTable=renderTable(m.personal,true,focus);personalScroll.append(personalTable);
 personal.append(node('h3','Personnel'),personalScroll);
 columns.append(personal);
 const community=node('section',undefined,'rec-section');
 const communityLoading=source==='pending';
 const communityTitle=node('h3','Communauté');
 if(communityLoading){
  const hourglass=node('span','⌛','rec-hourglass');hourglass.setAttribute('role','status');hourglass.setAttribute('aria-label','Chargement du classement communautaire');communityTitle.append(hourglass);
 }
 const emptyText=communityLoading?'Chargement…':remote?'Aucun record.':'Classement indisponible.';
 const scroller=node('div',undefined,'rec-community-scroll');
 scroller.setAttribute('tabindex','0');scroller.setAttribute('role','region');scroller.setAttribute('aria-label','Classement communautaire, jusqu’à 50 places');
 const table=renderTable(m.top50,false,focus,emptyText);scroller.append(table);
 community.append(communityTitle,scroller);

 columns.append(community);content.append(columns);
 if(m.personal.length>10||m.top50.length>10)content.append(node('p','Défiler dans chaque liste pour voir la suite ↓','rec-scroll-hint'));
 content.append(node('p','( ) : rang communautaire, même au-delà de 50. — : performance non classée dans la communauté.','rec-legend'));
 const actions=node('div',undefined,'rec-controls');
 actions.append(button('Actualiser',()=>{load(true);render()}));content.append(actions);
 if(window.CDLAdmin?.()){
  const sourceLabel=source==='firebase'?'Firebase · '+readMs+' ms':source==='pending'?'Connexion Firebase…':remote?'Firebase indisponible — dernier instantané affiché':'Firebase indisponible — aucun classement communautaire chargé';
  if(remote)content.append(node('p','Classements calculés le '+new Date(remote.generatedAt).toLocaleString('fr-FR'),'rec-legend'));
  content.append(node('p',sourceLabel,'rec-legend'));
 }else if(source==='local'){
  content.append(node('p',remote?'Classement communautaire indisponible — dernier classement affiché.':'Classement communautaire indisponible.','rec-legend'));
 }
 // Une actualisation conserve la position ; un nouveau filtre repart du début.
 const key=JSON.stringify([profileIdentity(),state.format,state.period,state.focus]);
 const lists=[
  {name:'personal',scroller:personalScroll,table:personalTable,rank:m.personal.find(r=>r.id===focus)?.personalRank},
  {name:'community',scroller,table,rank:m.top50.find(r=>r.mine&&r.id===focus)?.rank}
 ];
 const keep=key===scrollKey;
 for(const list of lists)list.oldTop=keep?(dialog.querySelector('.rec-'+list.name+'-scroll')?.scrollTop||0):0;
 scrollObserver?.disconnect();scrollObserver=null;
 dialog.replaceChildren(content);
 const nextFocus={};
 for(const list of lists){
  const {name,scroller,table,rank}=list;
  sizeRecordsScroll(scroller,table);scroller.scrollTop=list.oldTop;
  const focusKey=rank?key+'|'+rank:null;
  // Centrer chaque nouvelle performance sans déplacer l'autre tableau.
  if(focusKey&&(!keep||focusKey!==scrollFocus[name])&&rank>10){
   const row=table.rows?.[rank];
   if(row&&scroller.getBoundingClientRect){
    const header=table.rows[0].getBoundingClientRect().height;
    const box=scroller.getBoundingClientRect(),r=row.getBoundingClientRect();
    scroller.scrollTop=Math.max(0,scroller.scrollTop+r.top-box.top-header-(scroller.clientHeight-header-r.height)/2);
   }
  }
  nextFocus[name]=focusKey;
 }
 scrollKey=key;scrollFocus=nextFocus;
 if(typeof ResizeObserver==='function'){
  scrollObserver=new ResizeObserver(()=>{for(const {scroller,table} of lists)sizeRecordsScroll(scroller,table)});
  for(const {table} of lists)scrollObserver.observe(table);
 }
}
function identity(){try{return hooks?.identity?.()||null}catch{return null}}
function load(force=false){
 const id=identity();
 if(id!==actor){actor=id;remote=null;playerKey=null;source='local';requestVersion++;loading=null;}
 if(loading||(!force&&remote))return loading;
 if(!id||typeof hooks.fetchSnapshot!=='function')return;
 const v=++requestVersion;source='pending';
 loading=Promise.resolve().then(async()=>{
  const r=await hooks.fetchSnapshot();
  if(v!==requestVersion||identity()!==id)return;
  if(!r)throw Error('Firebase indisponible.');
  const next=decodeSnapshot(r.payload);
  if(!hashOK(r.playerKey))throw Error('Identité du classement invalide.');
  remote=next;playerKey=r.playerKey;source='firebase';readMs=Math.max(0,Math.round(r.read_ms||0));
 }).catch(()=>{if(v===requestVersion){source='local'}}).finally(()=>{
  if(v===requestVersion){loading=null;render()}
 });
 render();
 return loading;
}
function open(refresh=true,celebrate=false){
 if(!dialog){
  dialog=node('dialog',undefined,'rec-dialog'+(celebrate?' celebration-confetti':''));document.body.append(dialog);
  dialog.addEventListener('close',()=>{if(recordGridRequest?.owner===dialog)recordGridRequest=null;scrollObserver?.disconnect();scrollObserver=null;scrollKey=null;scrollFocus={};dialog.remove();dialog=null;state.focus=null;state.announcements=[]});
  dialog.showModal();
 }
 if(refresh)load(true);render();
}
function show(format=null){
 Object.assign(state,{format:category(format)||state.format,period:'all',focus:null,announcements:[],current:0});
 open();
}
async function hashId(value){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function confirmed(data,key,ids){
 if(!data||!key)return [];
 const found=[];
 for(const [format] of GROUPS){
  const m=serverModel(data,key,format,'all');
  const rows=new Map([...m.personal.slice(0,ANNOUNCE_PERSONAL_LIMIT),...m.top50.filter(r=>r.mine)].map(r=>[r.id,r]));
  for(const id of ids)if(rows.has(id))found.push({format,id});
 }
 return found;
}
function profileIdentity(){try{return hooks.profileIdentity?.()||identity()}catch{return null}}
function deliver(){
 if(!pendingAnnouncements.size)return;
 const now=Date.now(),profile=profileIdentity(),id=identity();
 const items=[...pendingAnnouncements.values()].filter(p=>p.profile===profile&&!p.shown&&p.until>=now);
 if(!items.length)return;
 const personal=myRows(),activeRemote=id===actor?remote:null,activeKey=id===actor?playerKey:null;
 const found=items.filter(p=>{
  const m=personalModel(activeRemote,activeKey,p.format,'all',personal,now);
  return m.personal.some(r=>r.personalRank<=ANNOUNCE_PERSONAL_LIMIT&&(r.id===p.id||(p.key&&r.id===p.key)))||
    (p.status==='confirmed'&&m.top50.some(r=>r.mine&&r.id===p.key));
 });
 if(!found.length)return;
 if(dialog?.open){
  // Compléter le même résultat de défi sans rouvrir ni interrompre une
  // consultation manuelle. Une autre annonce attend la fermeture.
  if(!state.announcements.some(a=>a.batch&&a.batch===found[0].batch))return;
  const same=found.filter(p=>state.announcements.some(a=>a.batch===p.batch));
  for(const p of same){p.shown=true;state.announcements.push(p);}
  if(same.length)render();
  return;
 }
 if(!hooks.canAnnounce?.())return;
 for(const p of found)p.shown=true;
 Object.assign(state,{format:found[0].format,period:'all',focus:found[0].id,announcements:found,current:0});
 open(false,found.some(p=>p.beatPersonalBest));
}
async function announce(ids){
 const profile=profileIdentity(),id=identity(),batch={};
 if(!profile)return false;
 for(const [key,p] of pendingAnnouncements)if(p.profile!==profile||p.until<Date.now())pendingAnnouncements.delete(key);
 const local=myRows(),own=new Map(local.map(r=>[r.id,r])),newIds=new Set(ids);
 const priorLocal=local.filter(r=>!newIds.has(r.id));
 const shared=!!id&&!!hooks.consent?.();
 let player=null;try{if(shared)player=hooks.playerId?.();}catch{}
 const created=[];
 for(const game of new Set(ids)){
  const r=own.get(game);if(!r||pendingAnnouncements.has(game))continue;
  const previousServer=id===actor?serverModel(remote,playerKey,category(r.format),'all').personal:[];
  const p={id:game,format:category(r.format),profile,actor:id,batch,until:Date.now()+5*60000,shown:false,key:null,beatPersonalBest:beatsPersonalBest(r,[...priorLocal,...previousServer]),status:player?'pending':hooks.consent?.()?'expired':'private'};
  pendingAnnouncements.set(game,p);created.push(p);
 }
 // Ne jamais attendre la transmission ou la lecture Firebase pour
 // récompenser un résultat personnel déjà acquis.
 deliver();
 for(const p of created){
  if(p.status!=='pending')continue;
  try{p.key=await hashId('game:'+player+'-'+p.id);}catch{p.status='expired';}
 }
 if(created.length){lastPoll=0;void poll();}
 return created.length>0;
}
async function poll(){
 if(polling||document.hidden||!hooks)return;
 const id=identity(),profile=profileIdentity(),now=Date.now();let changed=false;
 for(const [key,p] of pendingAnnouncements){
  if(p.profile!==profile){pendingAnnouncements.delete(key);continue;}
  if(p.status==='pending'&&(p.actor!==id||!hooks.consent?.())){p.status=hooks.consent?.()?'expired':'private';changed=true;}
  if(p.until<now&&p.status==='pending'){p.status='expired';changed=true;}
 }
 deliver();
 const waiting=()=>[...pendingAnnouncements.values()].filter(p=>p.status==='pending'&&p.key&&p.profile===profile&&p.actor===id&&p.until>=Date.now());
 const cleanup=()=>{const current=profileIdentity();for(const [key,p] of pendingAnnouncements)if(p.profile!==current||p.until<Date.now())pendingAnnouncements.delete(key);};
 if(!id||(!waiting().length&&!dialog?.open)||navigator.onLine===false){cleanup();if(changed)render();return;}
 polling=true;
 try{
  if(waiting().length&&now-lastPoll>=12000){
   lastPoll=now;try{await hooks.send?.()}catch{}
   if(identity()===id&&profileIdentity()===profile)await load(true);
  }else if(!waiting().length&&dialog?.open&&now-lastPoll>=60000){
   lastPoll=now;await load(true);
  }
  if(identity()!==id||profileIdentity()!==profile)return;
  if(source==='firebase'&&hooks.consent?.()){
   const items=waiting(),found=confirmed(remote,playerKey,items.map(p=>p.key));
   for(const p of items)if(found.some(r=>r.id===p.key)){p.status='confirmed';changed=true;}
  }
  deliver();if(changed)render();
 }finally{polling=false;cleanup()}
}
function init(h){
 hooks=h;$('home-records').onclick=()=>show();
 if(typeof setInterval==='function'&&!timer)timer=setInterval(()=>void poll(),3000);
}
window.CogikuRecords=Object.freeze({...core,init,show,announce});
})();
