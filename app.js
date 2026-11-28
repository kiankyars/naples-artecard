import {createMap} from './map-engine.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, value) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (value !== undefined) item.textContent = value;
  return item;
};
function link(text, href, cls) {
  const a = el('a', cls, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a;
}
function button(text, cls, run) {
  const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', run); return b;
}
const clean = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ').trim();
const titles = {napoli3:'Napoli · 3 days',napoli3y:'Napoli · 3 days · Youth',campania3:'Campania · 3 days',campania3y:'Campania · 3 days · Youth',campania7:'Campania · 7 days',gold:'365 Gold',goldy:'365 Gold · Youth',lite:'365 Lite',litey:'365 Lite · Youth'};
const litePass = () => pass === 'lite' || pass === 'litey';
let area = '';
let db, map, pass, matched = [], filter = 'all', savedOnly = false, selection, pointIndex = 0, userPoint, frame = 0, signature = '', timer;
let saved = new Set();
try { saved = new Set(JSON.parse(localStorage.getItem('napoli-artecard-saved') || '[]')); } catch {}
function admission(v) {
  if (v.regionOnly && !litePass()) return null;
  const table = v.operator_override?.[pass] || v.modern[pass] || v.legacy[pass];
  if (!table) return null;
  const legacyOnly = !v.operator_override?.[pass] && !v.modern[pass];
  return {type:table, legacyOnly, url:v.operator_override?.[pass] && v.operator_sources?.length ? v.operator_sources[0] : db.passes[pass][legacyOnly ? 'legacy_url':'url']};
}
function info(v) { return v.shortName || v.name; }
function allPoints() { return matched.flatMap(v => v.points.map((p, i) => ({...p, venue:v, i}))); }
function notice(msg) {
  clearTimeout(timer); $('notice').hidden = !msg; $('notice').textContent = msg;
  if (msg) timer = setTimeout(() => { $('notice').hidden = true; }, 6500);
}
function setUrl() {
  const url = new URL(location.href);
  for (const [key,val] of [['pass',pass === 'lite' && !selection ? null : pass],['place',selection?.id],['entrance',pointIndex ? String(pointIndex+1) : null]]) {
    if (val) url.searchParams.set(key,val); else url.searchParams.delete(key);
  }
  history.replaceState(null,'',url);
}
function closeDetail() {
  selection = null; pointIndex = 0; $('detail').hidden = true;
  document.querySelectorAll('.row.active').forEach(b=>b.classList.remove('active'));
  setUrl(); scheduleMarkers();
}
function savePlace(v) {
  if (saved.has(v.id)) saved.delete(v.id); else saved.add(v.id);
  try { localStorage.setItem('napoli-artecard-saved', JSON.stringify([...saved])); }
  catch { notice('Saved for this visit. Browser storage is unavailable.'); }
  updateList(false);
  if (selection) drawDetail();
}
function refreshSavedButton() {
  $('saved-filter').lastChild.textContent = saved.size ? ' Saved ('+saved.size+')' : ' Saved';
  $('saved-filter').setAttribute('aria-pressed',String(savedOnly));
}
const rules = {
  napoli3: 'Choose 3 included visits. Later eligible visits are reduced.',
  napoli3y: 'Up to 10 included visits at the listed youth-pass sites.',
  campania3: 'Choose 2 included visits across Campania.',
  campania3y: 'Up to 30 included visits across Campania.',
  campania7: 'Choose 5 included visits across Campania.',
  gold: 'Up to 2 included visits per eligible site each year.',
  goldy: 'Up to 2 included visits per eligible site each year.',
  lite: '1 included visit per eligible site each year.',
  litey: '1 included visit per eligible site each year.'
};
function updateList(refit = true) {
  const regional = litePass();
  $('rule').textContent = regional ? 'Across Campania · '+rules[pass] : 'Naples city guide · '+rules[pass];
  $('area-control').hidden = !regional;
  $('shortcut-name').textContent = regional ? 'Pompeii' : 'Centro storico';
  $('centre').title = regional ? 'Show Pompeii Archaeological Park' : 'Zoom to the historic centre of Naples';
  const query = clean($('search').value).split(/\s+/).filter(Boolean);
  matched = db.venues.filter(v => {
    const rule = admission(v);
    return rule && (!regional || !area || v.area === area) && (filter === 'all' || filter === rule.type) && (!savedOnly || saved.has(v.id)) && query.every(word => v.searchText.includes(word));
  });
  if (regional) {
    const first = ['parco-archeologico-di-pompei', 'parco-archeologico-di-ercolano', 'reggia-di-caserta', 'parco-archeologico-di-paestum'];
    const rank = v => first.includes(v.id) ? first.indexOf(v.id) : first.length;
    matched.sort((a,b) => rank(a)-rank(b) || a.area.localeCompare(b.area) || info(a).localeCompare(info(b)));
  }
  if (selection && !matched.includes(selection)) closeDetail();
  const frag = document.createDocumentFragment();
  for (const v of matched) {
    const a = admission(v), row = button('', 'row '+a.type+(v===selection?' active':''), () => selectPlace(v,0,true));
    row.dataset.place = v.id;
    row.append(el('span','idx',v.number));
    const wrap = el('span');wrap.append(el('span','top',info(v)),el('small','',regional ? (v.locality || 'Napoli')+' · '+(a.type==='included'?'Included visit':'Reduced ticket') : v.points[0].address.replace(/,?\s*\b(801\d\d\s+)?Napoli\b.*$/i,'')));
    if (v.closed || a.legacyOnly) wrap.append(el('span','weak',v.closed ? 'Temporarily closed' : 'Earlier listing · confirm before visiting'));
    row.append(wrap);frag.append(row);
  }
  if (!matched.length) frag.append(el('p','empty',savedOnly && !saved.size ? 'Save a place from its details to see it here.' : 'No places match. Try another search or filter.'));
  $('list').replaceChildren(frag);
  $('count').textContent = matched.length+' '+(matched.length===1?'place':'places')+' · '+allPoints().length+' map '+(allPoints().length===1?'pin':'pins');
  refreshSavedButton();
  $('reset').hidden = !($('search').value || filter !== 'all' || savedOnly || area);
  document.querySelectorAll('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter === filter)));
  signature = ''; scheduleMarkers();
  if (refit && matched.length && map) map.fit(allPoints());
}
function selectPlace(v,i=0,fromList=false) {
  selection = v; pointIndex = i;
  const p = v.points[i];drawDetail();
  document.querySelectorAll('.row.active').forEach(b=>b.classList.remove('active'));
  document.querySelector('.row[data-place="'+v.id+'"]')?.classList.add('active');
  if (fromList && matchMedia('(max-width:740px)').matches) document.querySelector('.map-section').scrollIntoView({block:'start'});
  if (map) map.focus(p.lat,p.lon,Math.max(map.getZoom(),15.3));
  setUrl();signature='';scheduleMarkers();
}
function drawDetail() {
  const v = selection, point = v.points[pointIndex], rule=admission(v), panel=$('detail');
  const close = button('×','icon-button detail-close',closeDetail);close.setAttribute('aria-label','Close place details');
  panel.replaceChildren(close,el('span','tag '+rule.type,rule.type==='included'?'Included visit':'Reduced ticket'),el('h3','',info(v)));
  if (v.description) panel.append(el('p','',v.description));
  if (v.points.length>1) {
    const sel=el('select','place-select');sel.setAttribute('aria-label','Choose an entrance or site');
    v.points.forEach((p,i)=>{const o=el('option','',p.label || p.address);o.value=i;sel.append(o);});sel.value=pointIndex;
    sel.onchange=()=>selectPlace(v,+sel.value);panel.append(sel);
  }
  panel.append(el('p','address',point.address));
  if (v.visitNote) panel.append(el('p',v.closed?'caution':'',v.visitNote));
  if (v.circuit) panel.append(el('p','',v.circuit+' circuit: one admission covers the participating sites over two consecutive days.'));
  if (rule.legacyOnly) panel.append(el('p','caution','Artecard lists this benefit in its earlier pass guide. Confirm with the venue before making the trip.'));
  const row=el('div','action-row');
  row.append(link(v.regionOnly ? 'Get directions' : 'Walking directions','https://www.google.com/maps/dir/?api=1&'+(v.regionOnly?'':'travelmode=walking&')+'destination='+point.lat+','+point.lon),button(saved.has(v.id)?'Saved ✓':'Save place','',()=>savePlace(v)));
  panel.append(row);
  const sources=el('div','small-links'),seen=new Set();
  for(const [name,url] of [['Admission terms',rule.url],['Venue details',v.url],['Visitor information',v.visitSources?.[0]],['Entrance details',point.source],['Circuit details',db.circuits?.[v.circuit]?.source]]) {
    if(url && !seen.has(url)){seen.add(url);sources.append(link(name,url));}
  }
  panel.append(sources);panel.hidden=false;
}
function clusters() {
  const groups=[],width=$('pins').clientWidth,height=$('pins').clientHeight;
  for(const p of allPoints()) {
    const [x,y]=map.project(p.lat,p.lon);
    if(x < -25 || y < -25 || x > width+25 || y > height+25) continue;
    const alone=selection===p.venue && pointIndex===p.i;
    const group=!alone && groups.find(g=>!g.alone && Math.hypot(g.x-x,g.y-y)<32);
    if(group){group.x=(group.x*group.items.length+x)/(group.items.length+1);group.y=(group.y*group.items.length+y)/(group.items.length+1);group.items.push(p);}
    else groups.push({x,y,items:[p],alone});
  }
  return groups;
}
function clickGroup(items) {
  if(items.length===1){selectPlace(items[0].venue,items[0].i);return;}
  if(map.getZoom()<17.7) {closeDetail();map.fit(items,{maxZoom:Math.min(map.getZoom()+2.5,18)});return;}
  closeDetail();const panel=$('detail'), close=button('×','icon-button detail-close',closeDetail);close.setAttribute('aria-label','Close nearby places');
  const list=el('div','group-list');items.forEach(p=>list.append(button(info(p.venue)+(p.venue.points.length>1?' · '+p.label:''),'',()=>selectPlace(p.venue,p.i))));
  panel.replaceChildren(close,el('h3','','Nearby places'),list);panel.hidden=false;
}
function scheduleMarkers() {
  if(!map || frame) return;
  frame=requestAnimationFrame(()=>{frame=0;drawMarkers();});
}
function drawMarkers() {
  const groups=clusters();
  const key=groups.map(g=>g.items.map(p=>p.venue.id+p.i).join('+')).join('|')+'|'+(selection?.id||'')+pointIndex+'|'+!!userPoint;
  if(key!==signature) {
    const frag=document.createDocumentFragment();
    for(const g of groups){
      const p=g.items[0],multi=g.items.length>1;
      const b=button(multi?g.items.length:p.venue.number,'marker '+(multi?'cluster':admission(p.venue).type)+(g.alone?' active':''),()=>clickGroup(g.items));
      b.title=multi?g.items.length+' nearby entrances':info(p.venue)+(p.venue.points.length>1?' · '+p.label:'');
      b.setAttribute('aria-label',b.title);frag.append(b);
    }
    if(userPoint)frag.append(el('span','user-location'));
    $('pins').replaceChildren(frag);signature=key;
  }
  const nodes=$('pins').children;
  groups.forEach((g,i)=>{nodes[i].style.left=g.x+'px';nodes[i].style.top=g.y+'px';});
  if(userPoint){const [x,y]=map.project(userPoint.lat,userPoint.lon);nodes[groups.length].style.left=x+'px';nodes[groups.length].style.top=y+'px';}
}
function guide() {
  const p=db.passes[pass], body=$('guide-body');
  body.replaceChildren(el('h3','',titles[pass]),el('p','',p.rule),link('Official pass details',p.url),el('h3','','Reading the map'),el('p','','Red circles are places eligible for an included visit. Blue squares offer a reduced ticket. Green groups show how many entrances are close together. Select a group to zoom in.'),el('p','','Some venues have several entrances or distinct visitor sites. Each has its own pin and walking directions.'),el('h3','','Sources'),el('p','','Coverage comes from the two official Artecard catalogues and venue ticket offices. An earlier listing is flagged when it is the only source for a benefit.'),link('Earlier Artecard pass guide',p.legacy_url),el('h3','','Map credits'),el('p','sub','Street data © OpenStreetMap contributors. OpenFreeMap and OpenMapTiles cartography, adapted from Positron by Stamen and Paul Norman for CARTO.'),link('Cartography credits and licences','https://github.com/kiankyars/naples-artecard/blob/main/cartography/LICENSE.md'),el('p','sub','Checked 28 November 2026. Saved places stay in this browser.'));
  if (litePass()) {
    const rulesParagraph = body.children[1];
    const listingNote = db.passes[pass].listNote;
    if (listingNote) rulesParagraph.after(el('p','sub',listingNote));
  }
  $('guide').showModal();
}
async function start(){
  const response=await fetch('data.json');if(!response.ok)throw Error('Catalogue unavailable');
  db=await response.json();const params=new URLSearchParams(location.search);
  // Original Naples venue links omitted the pass parameter for the city pass.
  const initialVenue = db.venues.find(v=>v.id===params.get('place'));
  const previousCityLink = initialVenue && !initialVenue.regionOnly && !params.has('pass');
  pass=Object.hasOwn(db.passes,params.get('pass'))?params.get('pass'):(previousCityLink?'napoli3':'lite');
  const group=(label,ids)=>{
    const group=el('optgroup');group.label=label;
    for(const id of ids){const opt=el('option','',titles[id]);opt.value=id;group.append(opt);}
    return group;
  };
  $('pass').replaceChildren(group('Campania-wide map',['lite','litey']),group('Naples city guide',Object.keys(db.passes).filter(id=>id!=='lite' && id!=='litey')));
  $('pass').value=pass;
  db.venues.forEach((v,i)=>{
    v.area ||= 'Naples';v.number=String(i+1).padStart(2,'0');
    v.searchText=clean([v.name,info(v),v.description,v.area,v.locality || 'Napoli',...(v.aliases || []),...v.points.map(p=>p.address+' '+p.label)].join(' '));
  });
  for (const label of [...new Set(db.venues.map(v=>v.area))].sort()) {
    const option=el('option','',label);option.value=label;$('area').append(option);
  }
  $('area').onchange=()=>{area=$('area').value;closeDetail();updateList();};
  $('pass').onchange=()=>{pass=$('pass').value;area='';$('area').value='';closeDetail();updateList();};
  $('search').oninput=()=>{closeDetail();updateList();};
  $('saved-filter').onclick=()=>{savedOnly=!savedOnly;closeDetail();updateList();};
  document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;closeDetail();updateList();});
  $('reset').onclick=()=>{filter='all';savedOnly=false;area='';$('area').value='';$('search').value='';closeDetail();updateList();};
  $('fit').onclick=()=>{closeDetail();if(matched.length)map?.fit(allPoints());};
  $('centre').onclick=()=>{
    if (!litePass()) {closeDetail();map?.focus(40.85015,14.2560,15);return;}
    const pompeii=db.venues.find(v=>v.id==='parco-archeologico-di-pompei');
    if (!matched.includes(pompeii)) $('reset').click();
    selectPlace(pompeii);
  };
  $('plus').onclick=()=>map?.zoomBy(1);$('minus').onclick=()=>map?.zoomBy(-1);
  $('locate').onclick=()=>{
    if(!navigator.geolocation){notice('This browser cannot access your location.');return;}
    notice('Finding your location…');
    navigator.geolocation.getCurrentPosition(pos=>{
      const {latitude:lat,longitude:lon}=pos.coords;
      if(lat<39.90 || lat>41.55 || lon<13.68 || lon>15.85){notice('Your location is outside the Campania map.');return;}
      closeDetail();userPoint={lat,lon};map?.focus(lat,lon,15);scheduleMarkers();notice('Your location is shown in blue.');
    },()=>notice('Location unavailable. You can still choose a place on the map.'),{timeout:10000});
  };
  $('guide-open').onclick=guide;$('guide-close').onclick=()=>$('guide').close();
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('guide').open)closeDetail();});
  updateList(false);
  map=await createMap(scheduleMarkers,closeDetail,notice);map.fit(allPoints(),{animate:false});scheduleMarkers();
  const initial=matched.find(v=>v.id===params.get('place'));
  if(initial){const i=Number(params.get('entrance')||1)-1;selectPlace(initial,Number.isInteger(i)&&initial.points[i]?i:0);}
}
start().catch(err=>{console.error(err);notice('The map could not load. Reload to try again.');if(!db)$('count').textContent='The venue catalogue could not load.';});
