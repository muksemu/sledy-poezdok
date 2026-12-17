const el = id => document.getElementById(id);
async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить действие');
  return result;
}
function message(id, text, success=false) {
  const element = el(id); element.textContent = text; element.classList.toggle('success', success);
}
function action(label, handler) {
  const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
  button.addEventListener('click', handler); return button;
}
async function loadFriends() {
  const {friends} = await api('friends');
  const list = el('friends'); list.replaceChildren();
  if (!friends.length) {
    const empty = document.createElement('div'); empty.className = 'empty';
    empty.textContent = 'Здесь появятся твои друзья и заявки.'; list.append(empty); return;
  }
  friends.forEach(friend => {
    const card = document.createElement('article'); card.className = 'item';
    const title = document.createElement('strong'); title.textContent = '@' + friend.username;
    const status = document.createElement('p'); status.textContent = {friend:'Вы друзья', incoming:'Входящая заявка', outgoing:'Заявка отправлена'}[friend.status];
    const actions = document.createElement('div'); actions.className = 'item-actions';
    if (friend.status === 'incoming') actions.append(action('Принять', async () => {
      try { await api('friends/accept', {id:friend.id}); await loadFriends(); message('friendMessage', 'Заявка принята', true); }
      catch (e) { message('friendMessage', e.message); }
    }));
    const label = friend.status === 'friend' ? 'Удалить из друзей' : friend.status === 'incoming' ? 'Отклонить' : 'Отменить заявку';
    actions.append(action(label, async () => {
      if (friend.status === 'friend' && !confirm('Удалить пользователя из друзей?')) return;
      try { await api('friends/remove', {id:friend.id}); await loadFriends(); message('friendMessage', 'Готово', true); }
      catch (e) { message('friendMessage', e.message); }
    }));
    card.append(title, status, actions); list.append(card);
  });
}
async function init() {
  try {
    const {user} = await api('me');
    if (!user) { location.href='/'; return; }
    el('profileUsername').value=user.username; el('profileEmail').value=user.email;
    el('avatarInitial').textContent=user.username[0].toUpperCase();
    showPhoto(user.hasPhoto);
    await loadFriends();
  } catch (e) { message('friendMessage', e.message); }
}

function showPhoto(hasPhoto) {
  el('avatarInitial').hidden=hasPhoto; el('avatarImage').hidden=!hasPhoto;
  if (hasPhoto) el('avatarImage').src='/api/profile/photo?t='+Date.now();
  else el('avatarImage').removeAttribute('src');
  el('removePhoto').hidden=!hasPhoto;
}
el('photoForm').onsubmit=async e=>{
  e.preventDefault(); const file=el('photoInput').files[0];
  if(!file) return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)){message('photoMessage','Выбери JPG, PNG или WebP');return}
  if(file.size>12*1024*1024){message('photoMessage','Файл больше 12 МБ');return}
  const button=e.submitter; button.disabled=true; message('photoMessage','Сохраняем фотографию…');
  let objectUrl;
  try {
    objectUrl=URL.createObjectURL(file); const img=new Image(); img.src=objectUrl; await img.decode();
    const scale=Math.min(1,1200/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(img,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/jpeg',0.8).split(',')[1];await api('profile/photo',{image:data});
    showPhoto(true);el('photoForm').reset();message('photoMessage','Фото сохранено! Оно появится на главной странице.',true);
  }catch(error){message('photoMessage',error.message||'Не удалось загрузить фото. Попробуй другое изображение.')}
  finally {if(objectUrl)URL.revokeObjectURL(objectUrl);button.disabled=false}
};
el('removePhoto').onclick=async()=>{try{await api('profile/photo',{image:null});showPhoto(false);el('photoForm').reset();message('photoMessage','Фотография удалена',true)}catch(error){message('photoMessage',error.message)}};
el('usernameForm').onsubmit = async e => {
  e.preventDefault();
  try { await api('profile/username', {username:el('profileUsername').value}); el('avatarInitial').textContent=el('profileUsername').value.trim()[0].toUpperCase(); message('usernameMessage','Логин сохранён',true); }
  catch (error) { message('usernameMessage',error.message); }
};
el('passwordForm').onsubmit = async e => {
  e.preventDefault();
  if (el('newPassword').value !== el('confirmPassword').value) { message('passwordMessage','Новые пароли не совпадают'); return; }
  try { await api('profile/password',{currentPassword:el('currentPassword').value,newPassword:el('newPassword').value}); el('passwordForm').reset(); message('passwordMessage','Пароль изменён. На других устройствах потребуется войти снова.',true); }
  catch (error) { message('passwordMessage',error.message); }
};
el('friendForm').onsubmit = async e => {
  e.preventDefault();
  try { await api('friends/request',{username:el('friendLogin').value});el('friendLogin').value='';await loadFriends();message('friendMessage','Заявка отправлена',true); }
  catch (error) { message('friendMessage',error.message); }
};
el('logout').onclick=async()=>{try{await api('logout',{});location.href='/'}catch(e){message('friendMessage',e.message)}};
init();
