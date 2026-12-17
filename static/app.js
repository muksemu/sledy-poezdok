const cities = {
  moscow: {name:'Москва',lat:55.7558,lng:37.6173},
  petersburg: {name:'Санкт-Петербург',lat:59.9343,lng:30.3351},
  kazan: {name:'Казань',lat:55.7961,lng:49.1064},
  yoshkar: {name:'Йошкар-Ола',lat:56.6344,lng:47.8998},
  cheboksary: {name:'Чебоксары',lat:56.1439,lng:47.2489},
  sochi: {name:'Сочи',lat:43.5855,lng:39.7231},
  nizhny: {name:'Нижний Новгород',lat:56.2965,lng:43.9361},
  kaliningrad: {name:'Калининград',lat:54.7104,lng:20.4522},
  vladivostok: {name:'Владивосток',lat:43.1155,lng:131.8855}
};
const el = id => document.getElementById(id);
let registering = false, user = null, map = null, myMarkers = null, friendMarkers = null;
let visits = [], friends = [], friendVisits = [], trips = [], friendTrips = [], selectedPoint = null, editing = null;
let editingTrip = null, tripOrder = [], draftVisits = [], chosenPlace = null, selectedTrip = null, tripLayer = null, choosingMapPoint = false;
const friendMarkerIndex = new Map();

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить действие');
  return result;
}
function announce(message) {
  const box=el('toast'); box.textContent=message; box.hidden=false;
  clearTimeout(announce.timer); announce.timer=setTimeout(()=>box.hidden=true,3500);
}
function today() {
  const d = new Date();
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function updateAuthMode() {
  el('registerFields').hidden=!registering; el('loginLabel').hidden=registering;
  el('username').required=registering; el('email').required=registering; el('login').required=!registering;
  el('password').autocomplete=registering?'new-password':'current-password';
  el('authKicker').textContent=registering?'НАЧНИ СВОЮ ИСТОРИЮ':'РАДЫ ВИДЕТЬ СНОВА';
  el('authTitle').textContent=registering?'Создать аккаунт':'С возвращением';
  el('authHint').textContent=registering?'Твои путешествия теперь будут в одном месте.':'Войди, чтобы вернуться к своим путешествиям.';
  el('password').placeholder=registering?'Не менее 8 символов':'Введи пароль';
  el('authSubmit').textContent=registering?'Зарегистрироваться':'Войти';
  el('toggleAuth').textContent=registering?'Уже есть аккаунт? Войти':'Нет аккаунта? Зарегистрироваться';
  el('authError').textContent='';
}
function initializeMap() {
  if (map) { setTimeout(()=>map.invalidateSize(),0); return; }
  if (!window.L) { el('mapError').hidden=false; return; }
  map=L.map('map').setView([58,64],3);
  const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  tiles.on('tileerror',()=>{el('mapError').textContent='Не удалось загрузить подложку карты. Проверь интернет и доступ к OpenStreetMap.';el('mapError').hidden=false});
  tiles.on('tileload',()=>{el('mapError').hidden=true});
  myMarkers=L.layerGroup().addTo(map); friendMarkers=L.layerGroup().addTo(map); tripLayer=L.layerGroup().addTo(map);
  map.on('click', event => { if(!choosingMapPoint)openTrip(); choosingMapPoint=false;el('cancelMapPick').hidden=true; chosenPlace={id:'custom:'+event.latlng.lat.toFixed(5)+','+event.latlng.lng.toFixed(5),name:'',lat:event.latlng.lat,lng:event.latlng.lng};el('placeSelected').textContent='Точка выбрана на карте. Введи её название и нажми «Добавить визит в поездку».';if(!el('tripDialog').open)el('tripDialog').showModal(); });
}
async function showAccount() {
  user=(await api('me')).user;
  el('auth').hidden=!!user; el('app').hidden=!user; el('accountHeader').hidden=!user;
  document.body.classList.toggle('auth-mode',!user);
  if (!user) return;
  el('accountName').textContent='@'+user.username;
  el('overviewName').textContent='@'+user.username;
  const card=document.querySelector('.account-card');
  card.style.backgroundImage=user.hasPhoto ? "linear-gradient(180deg,#19394225 0%,#173846c9 100%),url('/api/profile/photo?t="+Date.now()+"')" : '';
  initializeMap();
  await refresh();
}
async function refresh() {
  const [mine, social, shared, myTrips, sharedTrips]=await Promise.all([api('visits'),api('friends'),api('friend-visits'),api('trips'),api('friend-trips')]);
  visits=mine.visits; friends=social.friends; friendVisits=shared.visits; trips=myTrips.trips; friendTrips=sharedTrips.trips;
  if(selectedTrip){selectedTrip=[...trips,...friendTrips].find(t=>t.id===selectedTrip.id)||null;}
  renderVisits(); renderFriends(); renderTrips(); renderActivity(); renderMap(); if(selectedTrip)drawTrip(selectedTrip,false); else if(tripLayer){tripLayer.clearLayers();el('clearTripMap').hidden=true;}
}
function makeButton(label, fn) {
  const button=document.createElement('button'); button.type='button'; button.textContent=label; button.addEventListener('click',fn); return button;
}
function renderVisits() {
  el('placesCount').textContent=new Set(visits.map(v=>v.placeId)).size;
  el('visitsCount').textContent=visits.length;
  el('friendCount').textContent=friends.filter(f=>f.status==='friend').length;
  el('journeyCount').textContent=trips.length;
  const list=el('visits'); list.replaceChildren();
  if (!visits.length) { const empty=document.createElement('div'); empty.className='empty'; empty.textContent='Здесь появятся твои посещения. Добавь первое место, чтобы увидеть его на карте.'; list.append(empty); return; }
  visits.forEach(v=>{
    const card=document.createElement('article'); card.className='item';
    const head=document.createElement('div'); head.className='item-head';
    const title=document.createElement('strong'); title.className='place-card-title'; title.textContent=v.name;
    const date=document.createElement('span'); date.className='hint'; date.textContent=v.date.split('-').reverse().join('.');
    head.append(title,date); card.append(head);
    const status=document.createElement('p'); status.textContent=v.shared?'Видно друзьям':'Только для тебя'; card.append(status);
    if (v.note) { const note=document.createElement('p'); note.textContent=v.note; card.append(note); }
    const actions=document.createElement('div'); actions.className='item-actions';
    actions.append(makeButton('На карте',()=>map?.setView([v.lat,v.lng],10)),makeButton('Изменить',()=>openVisit(v)),makeButton('Удалить',async()=>{
      if(!confirm('Удалить этот визит?')) return;
      try { await api('visits/delete',{id:v.id}); await refresh(); } catch(e) { announce(e.message); }
    })); card.append(actions); list.append(card);
  });
}
function renderFriends() {
  const count=friends.filter(f=>f.status==='incoming').length;
  el('requestCount').textContent=count;
  el('requestCount').hidden=count===0;
  const list=el('friends'); list.replaceChildren();
  if(!friends.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Здесь появятся заявки и друзья.';list.append(empty);return;}
  const order={incoming:0,friend:1,outgoing:2};
  [...friends].sort((a,b)=>order[a.status]-order[b.status]).forEach(f=>{
    const card=document.createElement('article'); card.className='item';
    const name=document.createElement('strong'); name.textContent='@'+f.username; card.append(name);
    const status=document.createElement('p'); status.textContent=({friend:'Вы друзья',incoming:'Входящая заявка',outgoing:'Заявка отправлена'})[f.status]; card.append(status);
    const actions=document.createElement('div');actions.className='item-actions';
    if(f.status==='incoming') actions.append(makeButton('Принять',async()=>{try{await api('friends/accept',{id:f.id});await refresh();announce('Теперь вы друзья')}catch(e){announce(e.message)}}));
    const label=f.status==='incoming'?'Отклонить':f.status==='outgoing'?'Отменить заявку':'Удалить из друзей';
    actions.append(makeButton(label,async()=>{if(f.status==='friend'&&!confirm('Удалить пользователя из друзей?'))return;try{await api('friends/remove',{id:f.id});await refresh();announce('Готово')}catch(e){announce(e.message)}}));
    card.append(actions);list.append(card);
  });
}
function renderActivity() {
  const list=el('activity');list.replaceChildren();
  if(!friendVisits.length&&!friendTrips.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Здесь появятся визиты, которыми поделятся твои друзья.';list.append(empty);return;}
  friendTrips.forEach(t=>{const card=document.createElement('button');card.type='button';card.className='activity-item';const author=document.createElement('span');author.textContent='@'+t.username;const title=document.createElement('strong');title.className='trip-card-title';title.textContent=t.title;const meta=document.createElement('span');meta.textContent=formatDate(t.start_date)+' — '+formatDate(t.end_date)+' · остановок: '+t.visits.length;const link=document.createElement('span');link.className='activity-link';link.textContent='Открыть поездку →';card.append(author,title,meta,link);card.onclick=()=>showTrip(t);list.append(card)});
  friendVisits.forEach(v=>{
    const card=document.createElement('button');card.type='button';card.className='activity-item';
    const author=document.createElement('span');author.textContent='@'+v.username;const title=document.createElement('strong');title.className='place-card-title';title.textContent=v.name;
    const detail=document.createElement('span');detail.textContent='Дата визита: '+v.date.split('-').reverse().join('.');
    const link=document.createElement('span');link.className='activity-link';link.textContent='Показать на карте →';
    card.append(author,title,detail);if(v.note){const note=document.createElement('span');note.textContent=v.note;card.append(note)}card.append(link);
    card.onclick=()=>{
      if(!map){announce('Карта не загрузилась');return}
      el('showFriends').checked=true;renderMap();map.setView([v.lat,v.lng],10);
      const marker=friendMarkerIndex.get(v.id);if(marker)marker.openPopup();
      if(window.innerWidth<=760)el('map').scrollIntoView({behavior:'smooth',block:'center'});
    };list.append(card);
  });
}
function popup(v, friend) {
  const div=document.createElement('div'); const title=document.createElement('strong'); title.textContent=v.name; div.append(title);
  const info=document.createElement('p'); info.textContent=(friend?'@'+v.username+' · ':'')+v.date.split('-').reverse().join('.'); div.append(info);
  if(v.note){const note=document.createElement('p'); note.textContent=v.note; div.append(note)} return div;
}
function renderMap() {
  if(!map)return; myMarkers.clearLayers(); friendMarkers.clearLayers(); friendMarkerIndex.clear();
  const unique=new Map(); visits.forEach(v=>{if(!unique.has(v.placeId))unique.set(v.placeId,v)});
  unique.forEach(v=>L.marker([v.lat,v.lng]).addTo(myMarkers).bindPopup(popup(v,false)));
  if(el('showFriends').checked) friendVisits.forEach(v=>{const marker=L.circleMarker([v.lat,v.lng],{radius:9,color:'#a46f35',fillColor:'#e9a94a',fillOpacity:.9,weight:2}).addTo(friendMarkers).bindPopup(popup(v,true));friendMarkerIndex.set(v.id,marker)});
  if(el('showFriends').checked) friendTrips.forEach(t=>t.visits.forEach(v=>{const content=popup({...v,username:t.username},true);const button=makeButton('Открыть поездку «'+t.title+'»',()=>showTrip(t));button.className='outline';content.append(button);L.circleMarker([v.lat,v.lng],{radius:7,color:'#a46f35',fillColor:'#e9a94a',fillOpacity:.9,weight:2}).addTo(friendMarkers).bindPopup(content)}));
}
function updateCustom() {
  const custom=el('city').value==='custom'; el('customFields').hidden=!custom;
  el('coordinates').textContent=selectedPoint?`Выбрана точка ${selectedPoint.lat.toFixed(4)}, ${selectedPoint.lng.toFixed(4)}`:'Чтобы выбрать точку, нажми на карту.';
}
function openVisit(visit=null) {
  editing=visit; el('visitForm').reset(); el('date').value=visit?.date||today();
  el('note').value=visit?.note||''; el('shared').checked=!!visit?.shared;
  selectedPoint=visit&&!cities[visit.placeId]?{lat:visit.lat,lng:visit.lng}:null;
  el('city').value=visit?(cities[visit.placeId]?visit.placeId:'custom'):'';
  el('customName').value=selectedPoint?visit.name:''; el('visitError').textContent='';
  el('visitTitle').textContent=visit?'Изменить визит':'Новое впечатление'; updateCustom(); el('visitDialog').showModal();
}
el('toggleAuth').onclick=()=>{registering=!registering;updateAuthMode()};
el('authForm').onsubmit=async e=>{e.preventDefault();el('authError').textContent='';try{
  if(registering) await api('register',{username:el('username').value,email:el('email').value,password:el('password').value});
  else await api('login',{login:el('login').value,password:el('password').value});
  el('authForm').reset(); await showAccount();
}catch(err){el('authError').textContent=err.message}};
el('logout').onclick=async()=>{try{await api('logout',{});user=null;visits=[];friends=[];friendVisits=[];trips=[];friendTrips=[];selectedTrip=null;if(map){myMarkers.clearLayers();friendMarkers.clearLayers();tripLayer.clearLayers();el('clearTripMap').hidden=true}await showAccount()}catch(e){announce(e.message)}};
el('cancelVisit').onclick=()=>el('visitDialog').close(); el('city').onchange=updateCustom;
el('visitForm').onsubmit=async e=>{e.preventDefault();el('visitError').textContent='';const selected=el('city').value;let location=cities[selected],placeId=selected;
  if(selected==='custom'){
    if(!selectedPoint||!el('customName').value.trim()){el('visitError').textContent='Нажми на карту и укажи название места.';return}
    location={name:el('customName').value.trim(),lat:selectedPoint.lat,lng:selectedPoint.lng};
    placeId=editing?.placeId || `custom:${location.lat.toFixed(5)},${location.lng.toFixed(5)}`;
  }
  if(!location){el('visitError').textContent='Выбери место';return}
  try{await api('visits/save',{...location,placeId,id:editing?.id,date:el('date').value,note:el('note').value,shared:el('shared').checked});el('visitDialog').close();await refresh();map?.setView([location.lat,location.lng],7)}catch(err){el('visitError').textContent=err.message}
};
el('friendForm').onsubmit=async e=>{e.preventDefault();const msg=el('friendMessage');msg.textContent='';try{await api('friends/request',{username:el('friendLogin').value});el('friendLogin').value='';await refresh();msg.textContent='Заявка отправлена'}catch(err){msg.textContent=err.message}};
function selectTab(tab){
  for(const name of ['activity','trips','my','friend']){
    el(name+'Panel').hidden=name!==tab;
    el(name+'Tab').classList.toggle('active',name===tab);
  }
}
el('activityTab').onclick=()=>selectTab('activity');
el('navHome').onclick=()=>{selectTab('activity');window.scrollTo({top:0,behavior:'smooth'})};
el('navTrips').onclick=()=>{selectTab('trips');el('tripsPanel').scrollIntoView({behavior:'smooth',block:'center'})};
el('navFriends').onclick=()=>{selectTab('friend');el('friendPanel').scrollIntoView({behavior:'smooth',block:'center'})};
el('allTrips').onclick=()=>{selectTab('trips');el('tripsPanel').scrollIntoView({behavior:'smooth',block:'center'})};
el('tripsTab').onclick=()=>selectTab('trips');
el('myTab').onclick=()=>selectTab('my');
el('friendTab').onclick=()=>selectTab('friend');
el('addFriend').onclick=()=>{selectTab('friend');el('friendLogin').focus()};
el('requestsButton').onclick=()=>selectTab('friend');
el('showFriends').onchange=renderMap;

function formatDate(value){return value.split('-').reverse().join('.')}
function renderTrips(){
  const list=el('trips');list.replaceChildren();el('tripCount').textContent=trips.length+' поездок';
  renderRecentTrip();
  if(!trips.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='Создай поездку и собери в ней свои посещения.';list.append(empty);return}
  trips.forEach(t=>{
    const card=document.createElement('article');card.className='item';
    const title=document.createElement('strong');title.className='trip-card-title';title.textContent=t.title;const info=document.createElement('p');info.textContent=formatDate(t.start_date)+' — '+formatDate(t.end_date)+' · остановок: '+t.visits.length;
    const visibility=document.createElement('p');visibility.textContent=t.shared?'Видно друзьям':'Только для тебя';
    const actions=document.createElement('div');actions.className='item-actions';
    actions.append(makeButton('Открыть',()=>showTrip(t)),makeButton('Изменить',()=>openTrip(t)),makeButton('Удалить',async()=>{if(!confirm('Удалить поездку? Визиты останутся в истории.'))return;try{await api('trips/delete',{id:t.id});if(selectedTrip?.id===t.id){selectedTrip=null;if(tripLayer)tripLayer.clearLayers()}await refresh()}catch(e){announce(e.message)}}));
    card.append(title,info,visibility,actions);list.append(card);
  });
}
function renderRecentTrip(){
  const container=el('recentTrip');container.replaceChildren();
  if(!trips.length){
    const empty=document.createElement('div');empty.className='recent-empty';
    const text=document.createElement('p');text.textContent='Здесь появится твоя первая поездка.';
    const button=makeButton('＋ Добавить поездку',()=>openTrip());button.className='recent-add';
    empty.append(text,button);container.append(empty);return;
  }
  const trip=trips[0];const card=makeButton('',()=>showTrip(trip));card.className='recent-trip-item';
  const label=document.createElement('span');label.className='recent-trip-label';label.textContent='ПОСЛЕДНЯЯ ПОЕЗДКА';
  const title=document.createElement('strong');title.className='trip-card-title';title.textContent=trip.title;
  const meta=document.createElement('span');meta.textContent=formatDate(trip.start_date)+' — '+formatDate(trip.end_date);
  const places=document.createElement('span');places.className='recent-trip-places';places.textContent=trip.visits.length?trip.visits.map(v=>v.name).slice(0,3).join(' · '):'Добавь первую остановку';
  card.append(label,title,meta,places);container.append(card);
}
function showTrip(t){
  selectedTrip=t;const box=el('tripDetailsContent');box.replaceChildren();
  const title=document.createElement('h2');title.className='trip-detail-title';title.textContent=t.title;const meta=document.createElement('p');meta.className='hint';meta.textContent='@'+t.username+' · '+formatDate(t.start_date)+' — '+formatDate(t.end_date);box.append(title,meta);
  if(t.description){const p=document.createElement('p');p.textContent=t.description;p.style.whiteSpace='pre-wrap';box.append(p)}
  const heading=document.createElement('p');heading.className='trip-section-title';heading.textContent='ОСТАНОВКИ';box.append(heading);
  if(!t.visits.length){const p=document.createElement('p');p.className='hint';p.textContent='Остановки пока не добавлены.';box.append(p)}
  t.visits.forEach((v,i)=>{const row=document.createElement('div');row.className='trip-stop';const name=makeButton((i+1)+'. '+v.name+' · Показать на карте',()=>{el('tripDetails').close();if(!map){announce('Карта не загрузилась');return}drawTrip(t,false);map.setView([v.lat,v.lng],15);L.popup().setLatLng([v.lat,v.lng]).setContent(popup(v,false)).openOn(map)});name.className='stop-link';const date=document.createElement('p');date.textContent=formatDate(v.date);row.append(name,date);if(v.note){const note=document.createElement('p');note.textContent=v.note;row.append(note)}box.append(row)});
  el('showTripMap').disabled=!t.visits.length;el('shareTrip').hidden=t.user_id!==user.id;el('tripDetails').showModal();
}
function drawTrip(t,zoom){
  if(!map||!tripLayer)return;el('clearTripMap').hidden=false;tripLayer.clearLayers();if(!t.visits.length){if(zoom)announce('В поездке ещё нет остановок');return}
  const points=t.visits.map(v=>[v.lat,v.lng]);if(points.length>1)L.polyline(points,{color:'#2d7850',weight:4,dashArray:'7, 9'}).addTo(tripLayer);
  t.visits.forEach((v,i)=>{const icon=L.divIcon({className:'trip-map-label',html:String(i+1),iconSize:[26,26]});L.marker([v.lat,v.lng],{icon}).addTo(tripLayer).bindPopup(popup(v,false))});
  if(zoom){if(points.length===1)map.setView(points[0],10);else map.fitBounds(L.latLngBounds(points),{padding:[60,60],maxZoom:10});if(window.innerWidth<=760)el('map').scrollIntoView({behavior:'smooth',block:'center'})}
}
function renderTripChoices(){
  const container=el('tripVisits');container.replaceChildren();
  const all=[...visits,...draftVisits];
  if(!all.length){const msg=document.createElement('p');msg.className='hint';msg.textContent='Добавь первый визит в эту поездку.';container.append(msg);return}
  const ordered=[...tripOrder,...visits.map(v=>v.id).filter(id=>!tripOrder.includes(id))];
  ordered.forEach(id=>{const v=all.find(item=>item.id===id);if(!v)return;const row=document.createElement('div');row.className='trip-choice';const check=document.createElement('input');check.type='checkbox';check.checked=tripOrder.includes(id);check.setAttribute('aria-label','Добавить '+v.name+' '+v.date);check.onchange=()=>{tripOrder=check.checked?[...tripOrder,id]:tripOrder.filter(x=>x!==id);renderTripChoices()};const name=document.createElement('span');name.className='trip-choice-name';name.textContent=v.name+' · '+formatDate(v.date);row.append(check,name);
    if(check.checked){for(const [label,delta] of [['↑',-1],['↓',1]]){const button=makeButton(label,()=>{const index=tripOrder.indexOf(id),next=index+delta;if(next>=0&&next<tripOrder.length){[tripOrder[index],tripOrder[next]]=[tripOrder[next],tripOrder[index]];renderTripChoices()}});button.setAttribute('aria-label',delta<0?'Переместить выше':'Переместить ниже');row.append(button)}}container.append(row)});
}
function openTrip(t=null){
  editingTrip=t;tripOrder=t?t.visits.map(v=>v.id):[];draftVisits=[];chosenPlace=null;el('placeResults').replaceChildren();el('placeSelected').textContent='';el('placePreviewWrap').hidden=true;el('placeError').textContent='';el('tripForm').reset();el('tripTitle').textContent=t?'Изменить поездку':'Новая поездка';el('tripName').value=t?.title||'';el('tripStart').value=t?.start_date||today();el('placeDate').value=t?.start_date||today();el('tripEnd').value=t?.end_date||today();el('tripDescription').value=t?.description||'';el('tripShared').checked=!!t?.shared;el('tripError').textContent='';renderTripChoices();el('tripDialog').showModal();
}
el('chooseOnMap').onclick=()=>{choosingMapPoint=true;el('tripDialog').close();el('cancelMapPick').hidden=false;announce('Нажми на нужное место на карте')};
el('cancelMapPick').onclick=()=>{choosingMapPoint=false;el('cancelMapPick').hidden=true;el('tripDialog').showModal()};
let previewMap = null, previewMarker = null;
const geocoderCache = new Map();
const placeKinds = {park:"Парк",stadium:"Стадион",sports_centre:"Спортивный комплекс",neighbourhood:"Район",suburb:"Район",city:"Город",town:"Город",village:"Населённый пункт",locality:"Местность",administrative:"Территория",attraction:"Достопримечательность",museum:"Музей",viewpoint:"Смотровая площадка",station:"Станция",restaurant:"Ресторан",cafe:"Кафе"};
let lastGeocodeTime = 0;
async function searchExternalPlaces(baseUrl, query) {
  const cacheKey=baseUrl+'|'+query.toLowerCase();
  if(geocoderCache.has(cacheKey)) return geocoderCache.get(cacheKey);
  const wait=Math.max(0,1100-(Date.now()-lastGeocodeTime));
  if(wait) await new Promise(resolve=>setTimeout(resolve,wait));
  lastGeocodeTime=Date.now();
  const url=new URL(baseUrl);url.searchParams.set('q',query);url.searchParams.set('limit','8');
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),9000);
  try {
    const response=await fetch(url,{signal:controller.signal});
    if(!response.ok) throw new Error('Ошибка поиска');
    const payload=await response.json();
    if(!Array.isArray(payload.features)) throw new Error('Некорректный ответ поиска');
    const places=payload.features.filter(f=>f.geometry?.type==='Point' && f.properties?.osm_id && f.properties?.osm_type && Array.isArray(f.geometry.coordinates)).map(f=>{
      const p=f.properties;const name=p.name || p.street || p.city || 'Место';
      const address=[name,p.street,p.housenumber,p.city,p.state,p.country].filter((value,index,all)=>value&&all.indexOf(value)===index).join(', ');
      return {id:'osm:'+p.osm_type+':'+p.osm_id,name:name.slice(0,100),display:address,kind:placeKinds[p.osm_value]||'',lat:Number(f.geometry.coordinates[1]),lng:Number(f.geometry.coordinates[0])};
    }).filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)&&Math.abs(p.lat)<=90&&Math.abs(p.lng)<=180);
    geocoderCache.set(cacheKey,places);return places;
  } finally {clearTimeout(timer)}
}
el('placeQuery').addEventListener('input',()=>{if(chosenPlace?.name){chosenPlace=null;el('placeSelected').textContent='Найди и выбери место по новому запросу.';el('placePreviewWrap').hidden=true;el('placeResults').replaceChildren()}});
el('findPlace').onclick=async()=>{
  const query=el('placeQuery').value.trim();el('placeError').textContent='';el('placeResults').replaceChildren();el('placePreviewWrap').hidden=true;chosenPlace=null;
  if(query.length<2){el('placeError').textContent='Введи название места и город';return}
  el('findPlace').disabled=true;el('placeSelected').textContent='Ищем место…';
  try{
    const result=await api('places/search',{query});let places=result.places;
    if(!places.length){
      try{places=await searchExternalPlaces(result.searchUrl,query)}
      catch(error){el('placeSelected').textContent='Не удалось подключиться к поиску мест. Попробуй ещё раз или выбери точку на карте.';return}
    }
    if(!places.length){el('placeSelected').textContent='Место не найдено. Укажи город или выбери точку на карте.';return}
    places.forEach(place=>{
      const button=makeButton((place.kind ? place.kind+' · ' : '')+place.display,()=>{
        chosenPlace=place;
        el('placeSelected').textContent='Выбрано: '+place.display;
        if(window.L){
          el('placePreviewWrap').hidden=false;
          if(!previewMap){previewMap=L.map('placePreview',{scrollWheelZoom:false}).setView([place.lat,place.lng],15);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(previewMap)}
          if(previewMarker)previewMap.removeLayer(previewMarker);
          previewMarker=L.marker([place.lat,place.lng]).addTo(previewMap);
          setTimeout(()=>{previewMap.invalidateSize();previewMap.setView([place.lat,place.lng],15)},0);
        }
      });
      button.className='place-result';el('placeResults').append(button);
    });
    el('placeSelected').textContent='Выбери вариант. Если нужен стадион или парк, добавь это слово к названию.';
  }catch(err){el('placeSelected').textContent='Не удалось связаться с приложением. Проверь, что сервер запущен.'}finally{el('findPlace').disabled=false}
};
el('appendPlace').onclick=()=>{
  el('placeError').textContent='';if(!chosenPlace){el('placeError').textContent='Сначала найди место и выбери нужный результат или нажми на карту.';return}
  const name=chosenPlace.name||el('placeQuery').value.trim();if(!name||!el('placeDate').value){el('placeError').textContent='Укажи название и дату визита.';return}
  const draft={id:'draft-'+Date.now()+'-'+Math.random().toString(36).slice(2),placeId:chosenPlace.id,name,lat:chosenPlace.lat,lng:chosenPlace.lng,date:el('placeDate').value,note:el('placeNote').value.trim()};
  draftVisits.push(draft);tripOrder.push(draft.id);chosenPlace=null;el('placeQuery').value='';el('placeNote').value='';el('placePreviewWrap').hidden=true;el('placeResults').replaceChildren();el('placeSelected').textContent='Визит добавлен. Можно добавить следующее место.';renderTripChoices();
};
el('clearTripMap').onclick=()=>{selectedTrip=null;tripLayer?.clearLayers();el('clearTripMap').hidden=true};
el('addTrip').onclick=()=>openTrip();el('cancelTrip').onclick=()=>el('tripDialog').close();el('closeDetails').onclick=()=>el('tripDetails').close();el('showTripMap').onclick=()=>{el('tripDetails').close();if(!map){announce('Карта не загрузилась');return}drawTrip(selectedTrip,true)};
el('tripForm').onsubmit=async e=>{e.preventDefault();el('tripError').textContent='';try{await api('trips/save',{id:editingTrip?.id,title:el('tripName').value,startDate:el('tripStart').value,endDate:el('tripEnd').value,description:el('tripDescription').value,shared:el('tripShared').checked,visitIds:tripOrder.map(id=>draftVisits.find(v=>v.id===id) || id)});el('tripDialog').close();await refresh();selectTab('trips');announce('Поездка сохранена')}catch(err){el('tripError').textContent=err.message}};

showAccount().catch(e=>announce(e.message));
setInterval(()=>{if(user)refresh().catch(()=>{})},10000);
