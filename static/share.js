// Карточка создаётся локально и никуда не отправляется автоматически.
let shareTripSnapshot = null;
const shareCanvas = document.getElementById('shareCanvas');
const shareContext = shareCanvas.getContext('2d');
const shareFields = ['shareDates','sharePlaces','shareDescription','shareNotes'];
function shareWrap(text, maxWidth) {
  const result=[];
  for(const paragraph of String(text).split('\n')){
    const words=paragraph.split(/\s+/).filter(Boolean);
    if(!words.length){result.push('');continue}
    let line='';
    for(const word of words){
      const candidate=line ? line+' '+word : word;
      if(shareContext.measureText(candidate).width<=maxWidth){line=candidate;continue}
      if(line){result.push(line);line=''}
      for(const ch of word){if(line && shareContext.measureText(line+ch).width>maxWidth){result.push(line);line=''}line+=ch}
    }
    if(line)result.push(line);
  }
  return result;
}
function shareDraw() {
  if(!shareTripSnapshot)return;
  const t=shareTripSnapshot, items=[];
  const enabled=id=>document.getElementById(id).checked;
  const add=(value,font,color,spacing,after=0)=>{items.push({value,font,color,spacing,after})};
  add('СЛЕДЫ  •  ПОЕЗДОК','700 22px Manrope, sans-serif','#975c77',34,26);
  add(t.title,'700 64px Caveat, cursive','#b85d89',68,8);
  if(enabled('shareDates')) add(formatDate(t.start_date)+' — '+formatDate(t.end_date),'400 23px Manrope, sans-serif','#59636a',34,20);
  if(enabled('shareDescription') && t.description) {add('О ПОЕЗДКЕ','700 18px Manrope, sans-serif','#9b647e',29,5);add(t.description,'400 23px Manrope, sans-serif','#34434b',34,21)}
  if(enabled('sharePlaces') && t.visits.length){
    add('ПОСЕЩЁННЫЕ МЕСТА','700 18px Manrope, sans-serif','#9b647e',29,6);
    t.visits.forEach(v=>add('•  '+v.name,'600 23px Manrope, sans-serif','#34434b',34,4));
  }
  if(enabled('shareNotes')){
    const notes=t.visits.filter(v=>v.note&&v.note.trim());
    if(notes.length){add('ЗАМЕТКИ О МЕСТАХ','700 18px Manrope, sans-serif','#9b647e',29,6);for(const v of notes){add(v.name,'700 21px Manrope, sans-serif','#34434b',31,2);add(v.note,'400 22px Manrope, sans-serif','#59636a',33,12)}}
  }
  const padding=64, width=900, max=width-padding*2, lines=[];let height=padding;
  // Измерения выполняются до изменения размеров canvas, чтобы не потерять настройки.
  for(const item of items){shareContext.font=item.font;const wrapped=shareWrap(item.value,max);for(const value of wrapped){lines.push({...item,value,y:height});height+=item.spacing}height+=item.after}
  height+=72;shareCanvas.width=width;shareCanvas.height=height;
  shareContext.fillStyle='#fff8fb';shareContext.fillRect(0,0,width,height);
  shareContext.fillStyle='#f7dce7';shareContext.fillRect(0,0,14,height);
  shareContext.textBaseline='top';
  for(const line of lines){shareContext.font=line.font;shareContext.fillStyle=line.color;shareContext.fillText(line.value,padding,line.y)}
  shareContext.font='400 17px Manrope, sans-serif';shareContext.fillStyle='#a78494';shareContext.fillText('МЕСТА, ИСТОРИИ И ВОСПОМИНАНИЯ',padding,height-42);
}
const shareDialog=document.getElementById('shareDialog');
document.getElementById('shareTrip').onclick=async()=>{
  if(!selectedTrip || !user || selectedTrip.user_id!==user.id)return;
  shareTripSnapshot=JSON.parse(JSON.stringify(selectedTrip));
  document.getElementById('shareDates').checked=true;document.getElementById('sharePlaces').checked=true;
  document.getElementById('shareDescription').checked=false;document.getElementById('shareNotes').checked=false;
  document.getElementById('shareError').textContent='';
  document.getElementById('tripDetails').close();shareDialog.showModal();
  try{await Promise.all([document.fonts.load('700 64px Caveat'),document.fonts.load('400 23px Manrope'),document.fonts.load('700 22px Manrope')]);shareDraw()}catch(e){document.getElementById('shareError').textContent='Не удалось подготовить карточку.'}
};
for(const id of shareFields)document.getElementById(id).addEventListener('change',shareDraw);
function closeShare(){shareDialog.close();if(shareTripSnapshot)showTrip(shareTripSnapshot)}
document.getElementById('cancelShare').onclick=closeShare;
shareDialog.addEventListener('cancel',e=>{e.preventDefault();closeShare()});
document.getElementById('downloadShare').onclick=()=>{
  if(!shareTripSnapshot)return;
  shareCanvas.toBlob(blob=>{
    if(!blob){document.getElementById('shareError').textContent='Не получилось создать изображение. Попробуй ещё раз.';return}
    const link=document.createElement('a'),url=URL.createObjectURL(blob);link.href=url;link.download='итоги-поездки.png';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  },'image/png');
};
