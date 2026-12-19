'use strict';
const streamCache=new Map();
function asset(s){return window.localAssets?.[s] || streamCache.get(s) || s}
const $=q=>document.querySelector(q);
const all=q=>[...document.querySelectorAll(q)];
const click=(id,fn)=>$(id).addEventListener('click',fn);
const svgIcon=name=>'<svg class="icon '+name+'" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
const langParam = new URLSearchParams(location.search).get('lang');
let zh=langParam==='zh'||langParam==='zh-CN';
function tx(en,cn){return zh?cn:en}
function label(el,en,cn){el.setAttribute('aria-label',tx(en,cn));el.title=tx(en,cn)}
function selectGroup(key,value){
  all('[data-'+key+']').forEach(b=>b.setAttribute('aria-pressed', b.dataset[key]===String(value)));
}
function setMenu(isOpen){
  $('#nav').classList.toggle('visible',isOpen);
  $('#menu').setAttribute('aria-expanded',isOpen);
  $('#menu').innerHTML=svgIcon(isOpen?'x':'menu');
}
click('#menu',()=>setMenu(!$('#nav').classList.contains('visible')));
document.addEventListener('click',e=>{if(!e.composedPath().includes($('#menu'))&&$('#nav').classList.contains('visible'))setMenu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')setMenu(false)});
const links=all('nav a');
function updateSection(){
  let current=links[0];
  links.forEach(link=>{if($(link.hash).getBoundingClientRect().top<130)current=link});
  if(window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-4)current=links.at(-1);
  links.forEach(link=>link===current ? link.setAttribute('aria-current','location') : link.removeAttribute('aria-current'));
}
window.addEventListener('scroll',updateSection,{passive:true});
window.addEventListener('resize',updateSection);

// Keep the full film and the illustrated loop separate from the Figure 5 explorer.
const flow=$('#flow'),stage=$('#stage'),theater=$('#theater'),movie=$('#movie'),film=$('#film');
const phaseSecs=[0,1.77,4.2,6.56];
let wantFlow=!matchMedia('(prefers-reduced-motion: reduce)').matches, flowVisible=true;
const safePlay=el=>{const p=el.play();if(p)p.catch(()=>{})};
function syncFlow(){
  if(wantFlow&&(flowVisible||theater.open)&&!document.hidden&&!$('dialog[open]:not(#theater)'))safePlay(flow);
  else flow.pause();
}
function flowControl(){
  $('#flowPlay').innerHTML=svgIcon(flow.paused?'play':'pause');
  if(flow.paused)label($('#flowPlay'),'Play animation','播放动画');
  else label($('#flowPlay'),'Pause animation','暂停动画');
}
function phaseTime(){
  const s=flow.currentTime;
  const k=phaseSecs.reduce((a,b,j)=>Math.abs(b-s)<Math.abs(phaseSecs[a]-s)?j:a,0);
  selectGroup('phase',k);
  const dots=all('[data-phase]'), rail=$('.flowTicks');
  const positions=[4,...dots.slice(1,3).map(b=>b.offsetLeft+b.offsetWidth/2),rail.clientWidth-4];
  let n=0;
  while(n<2 && s>phaseSecs[n+1])n++;
  const progress=Math.min((s-phaseSecs[n])/(phaseSecs[n+1]-phaseSecs[n]),1);
  stage.style.setProperty('--pct',(positions[n]+progress*(positions[n+1]-positions[n]))+'px');
}
// Some static preview servers return the whole MP4 without byte-range support.
// Use an object URL only if the browser cannot seek on the original resource.
const pendingSeek=new WeakMap();
function seekMedia(el,seconds){
  const path=el.getAttribute('src');
  const previous=pendingSeek.get(el);
  if(previous?.path===path){previous.seconds=seconds;return}
  if(el.readyState===0){
    el.addEventListener('loadedmetadata',()=>{
      if(el.getAttribute('src')===path)seekMedia(el,seconds);
    },{once:true});
    return;
  }
  if(!seconds||!/^https?:/.test(el.currentSrc)||(el.seekable.length&&el.seekable.end(0)>0)){
    el.currentTime=seconds;return;
  }
  const request={path,seconds};
  pendingSeek.set(el,request);
  fetch(el.currentSrc).then(res=>{if(!res.ok)throw Error();return res.blob()}).then(blob=>{
    if(el.getAttribute('src')!==path)return;
    const url=URL.createObjectURL(blob);
    streamCache.set(path,url);
    const playing=!el.paused;
    el.addEventListener('loadedmetadata',()=>{
      if(el.getAttribute('src')!==url)return;
      el.currentTime=request.seconds;
      if(el===flow)syncFlow();
    },{once:true});
    el.src=url;
    if(playing)safePlay(el);
  }).catch(()=>{if(el.getAttribute('src')===path)el.currentTime=request.seconds})
  .finally(()=>{if(pendingSeek.get(el)===request)pendingSeek.delete(el)});
}
flow.muted=true;
flow.playbackRate=0.78;
seekMedia(flow,1.32);syncFlow();
flow.addEventListener('play',flowControl);
flow.addEventListener('pause',flowControl);
flow.addEventListener('timeupdate',phaseTime);
window.addEventListener('resize',phaseTime);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopSeq();syncFlow()});
new IntersectionObserver(([entry])=>{flowVisible=entry.isIntersecting;syncFlow()}).observe(stage);
click('#flowPlay',()=>{wantFlow=flow.paused;syncFlow()});
all('[data-phase]').forEach((b,n)=>b.onclick=()=>{wantFlow=false;flow.pause();seekMedia(flow,phaseSecs[n]);phaseTime()});
function stageExpand(){
  if(theater.open){theater.close();return}
  theater.appendChild(stage);
  theater.showModal();
  $('#expand').innerHTML=svgIcon('x');
  label($('#expand'),'Close expanded view','关闭放大视图');
  syncFlow();phaseTime();
}
click('#expand',stageExpand);
theater.addEventListener('close',()=>{
  $('.hero').appendChild(stage);
  $('#expand').innerHTML=svgIcon('expand');
  label($('#expand'),'Expand illustration','放大示意动画');
  syncFlow();phaseTime();$('#expand').focus({preventScroll:true});
});
function openDialog(id){stopSeq();flow.pause();$('#'+id).showModal()}
all('[data-open]').forEach(b=>b.onclick=()=>openDialog(b.dataset.open));
all('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
all('dialog').forEach(d=>{
  d.addEventListener('close',syncFlow);
  d.addEventListener('click',e=>{
    if(e.target!==d)return;
    const r=d.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()
  });
});
click('#watch',()=>{
  const path='assets/media/overview-'+(zh?'CN':'EN');
  if(film.getAttribute('src')!==asset(path+'.mp4')){
    film.poster=asset(path+'.webp');film.src=asset(path+'.mp4');
  }
  film.currentTime=0;openDialog('movie');safePlay(film);
});
movie.addEventListener('close',()=>film.pause());
const chapters=all('[data-time]');
chapters.forEach(b=>b.onclick=()=>{seekMedia(film,Number(b.dataset.time));safePlay(film)});
film.addEventListener('timeupdate',()=>{
  const on=chapters.filter(b=>Number(b.dataset.time)<=film.currentTime+.005).at(-1);
  chapters.forEach(b=>b.setAttribute('aria-pressed',b===on));
});

// Figure 5. Each phase is a lossless extract of the corresponding raster in the manuscript.
const seqName=id=>String(id).padStart(2,'0');
const model=$('#model'),track=$('#track'),plot=$('#lines');
let frame=4,mode='seq',timer=0;
function caseSrc(prefix,suffix){return asset('assets/case/'+prefix+'-'+suffix+'.webp')}
const preloaded=new Map();
function preload(key){
  if(preloaded.has(key))return;
  preloaded.set(key,Array.from({length:13},(_,n)=>{
    const image=new Image();image.src=caseSrc(key,seqName(n));return image;
  }));
}
new IntersectionObserver(([entry],observer)=>{
  if(entry.isIntersecting){preload('ref');preload(model.value);observer.disconnect()}
},{rootMargin:'450px'}).observe($('.viewer'));
new IntersectionObserver(([entry])=>{if(!entry.isIntersecting)stopSeq()}).observe($('.viewer'));
const px=j=>27+27.5*j, py=v=>153-1.43*v;
function drawCurves(){
  let html='';
  for(const v of [0,25,50,75,100]){
    html+='<path d="M27 '+py(v)+'h330" stroke="#d9e3ee"/><text x="20" y="'+(py(v)+4)+'" text-anchor="end">'+v+'</text>';
  }
  for(let j=0;j<=12;j+=4){
    html+='<text x="'+px(j)+'" y="173" text-anchor="middle">'+j/4+'</text>';
  }
  html+='<path d="M'+px(frame)+' 9V154" stroke="#889bb4" stroke-width="1.5"/>';
  for(const k of ['ref',model.value]){
    for(const r of ['delayed','contralateral']){
      const color=r==='delayed'?'#ef7626':'#058fda',data=signals[k][r];
      const points=data.map((v,j)=>px(j)+','+py(v)).join(' ');
      html+='<polyline points="'+points+'" fill="none" stroke="'+color+'" stroke-linecap="round" stroke-linejoin="round" '+(k==='ref'?'stroke-width="1.9" stroke-dasharray="4 4" opacity=".8"':'stroke-width="2.5"')+'/>';
      html+='<circle cx="'+px(frame)+'" cy="'+py(data[frame])+'" r="4" fill="'+(k==='ref'?'white':color)+'" stroke="'+(k==='ref'?color:'white')+'" stroke-width="1.8"/>';
    }
  }
  plot.innerHTML=html;
}
function drawCase(){
  const isSeq=mode==='seq',key=model.value,n=isSeq?seqName(frame):mode;
  const name=model.selectedOptions[0].textContent;
  $('.viewer').classList.toggle('maps',!isSeq);
  $('#modelName').textContent=name;
  $('#ref').src=caseSrc('ref',n);
  $('#pred').src=caseSrc(key,n);
  const alt=isSeq?tx('phase ','时相 ')+(frame/4).toFixed(2):mode==='cbf'?'CBF':'Tmax';
  $('#ref').alt=tx('Measured reference','实测参考')+' · '+alt;
  $('#pred').alt=name+' · '+alt;
  $('.scanTitle').textContent=isSeq?tx('Measured CTP','实测 CTP'):tx('CTP reference','CTP 参考图');
  $('#plot').hidden=!isSeq;
  $('#scrub').hidden=!isSeq;
  $('#mapDetail').hidden=isSeq;
  if(isSeq){
    track.value=frame;track.style.setProperty('--pos',frame/12*100+'%');
    $('#clock').textContent='φ '+(frame/4).toFixed(2);
    $('#counter').textContent=seqName(frame+1)+' / 13';
    track.setAttribute('aria-valuetext',(frame+1)+' / 13 · '+alt);
    selectGroup('frame',frame/4);
    drawCurves();
  }else{
    const cbf=mode==='cbf';
    $('#cbfCopy').hidden=!cbf;$('#tmaxCopy').hidden=cbf;
    $('#unit').innerHTML=cbf?'<span>0</span><span>mL/100 g/min</span><span>100</span>':'<span>−5</span><span>'+tx('seconds','秒')+'</span><span>20</span>';
  }
}
function seqControl(){
  $('#play').innerHTML=svgIcon(timer?'pause':'play');
  if(timer)label($('#play'),'Pause sequence','暂停序列');else label($('#play'),'Play sequence','播放序列');
}
function stopSeq(){if(timer){clearInterval(timer);timer=0;seqControl()}}
function seekFrame(n){stopSeq();frame=(n+13)%13;drawCase()}
track.oninput=()=>seekFrame(Number(track.value));
click('#back',()=>seekFrame(frame-1));click('#next',()=>seekFrame(frame+1));
click('#play',()=>{
  if(timer){stopSeq();return}
  if(frame===12){frame=0;drawCase()}
  timer=setInterval(()=>{frame=(frame+1)%13;drawCase()},380);
  seqControl();
});
all('[data-frame]').forEach((b,n)=>b.onclick=()=>seekFrame(n*4));
all('[data-mode]').forEach(b=>b.onclick=()=>{
  stopSeq();mode=b.dataset.mode;selectGroup('mode',mode);drawCase();
});
model.onchange=()=>{preload(model.value);drawCase()};
function pickPoint(e){
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(plot.getScreenCTM().inverse());
  seekFrame(Math.max(0,Math.min(12,Math.round((p.x-27)/27.5))));
}
plot.addEventListener('pointerdown',e=>{plot.setPointerCapture(e.pointerId);pickPoint(e)});
plot.addEventListener('pointermove',e=>{if(plot.hasPointerCapture(e.pointerId)&&e.buttons)pickPoint(e)});

// Table II. Rankings reflect the manuscript's unrounded means.
let offset=0;
function drawTable(){
  const direct=tx('Direct','直接预测'),indirect=tx('Keyframes','关键帧'),trajectory=tx('Latent trajectory','潜在轨迹');
  const order=[12,5,4,0,1,2,3,6,11,10,9,8,7];
  $('#values').innerHTML=order.map(k=>{
    const row=metrics[k].slice(offset,offset+4).map(([mean,sd],j)=>{
      let s=mean.toFixed(2).replace('-','−');
      if(k===(offset+j===6?5:12))s='<strong>'+s+'</strong>';
      return '<td>'+s+' <span class="sd">± '+sd.toFixed(2)+'</span></td>';
    }).join('');
    return '<tr class="'+(k===12?'ours':'')+'"><td>'+models[k]+'</td><td>'+(k===12?trajectory:k<7?direct:indirect)+'</td>'+row+'</tr>';
  }).join('');
  $('#numbers').setAttribute('aria-label',(offset?'Tmax':'CBF')+tx(' reconstruction',' 重建指标'));
}
all('[data-metric]').forEach(b=>b.onclick=()=>{
  offset=Number(b.dataset.metric);selectGroup('metric',offset);drawTable();
});

// Local, zoomable paper figures.
const figure=$('#largeFigure'),scroller=$('#figureScroll');
let zoom=1;
function applyZoom(value){
  zoom=Math.min(4,Math.max(1,value));
  const width=figure.naturalWidth||1200, height=figure.naturalHeight||560;
  const base=Math.min(scroller.clientWidth-34, (innerHeight*.86-80)*width/height);
  figure.style.width=Math.round(Math.max(150,base)*zoom)+'px';
  figure.style.cursor=zoom===1?'zoom-in':'zoom-out';
  $('#smaller').disabled=zoom===1;$('#larger').disabled=zoom===4;
}
all('[data-fig]').forEach(b=>b.onclick=()=>{
  $('#figTitle').textContent=b.querySelector(zh?'.zh':'.en').textContent;
  figure.alt=$('#figTitle').textContent;
  figure.onload=()=>{applyZoom(1);scroller.scrollTo(0,0)};
  figure.src=asset('assets/paper/'+b.dataset.fig+'.webp');
  openDialog('lightbox');applyZoom(1);
});
click('#smaller',()=>applyZoom(zoom-.5));click('#larger',()=>applyZoom(zoom+.5));
figure.onclick=e=>{
  const x=e.offsetX/figure.clientWidth,y=e.offsetY/figure.clientHeight;
  applyZoom(zoom===1?2.5:1);
  scroller.scrollTo(x*figure.clientWidth-scroller.clientWidth/2,y*figure.clientHeight-scroller.clientHeight/2);
};
window.addEventListener('resize',()=>{if($('#lightbox').open)applyZoom(zoom)});

let copyTimer;
function copyLabel(){ $('#copy').innerHTML=svgIcon('clip')+tx('Copy BibTeX','复制 BibTeX') }
click('#copy',async()=>{
  let ok=false;
  try{await navigator.clipboard.writeText($('#bib').textContent);ok=true}
  catch{
    const sel=window.getSelection(),range=document.createRange();range.selectNodeContents($('#bib'));sel.removeAllRanges();sel.addRange(range);
    try{ok=document.execCommand('copy')}catch{}
    if(ok)sel.removeAllRanges();
  }
  $('#copy').innerHTML=ok?svgIcon('check')+tx('Copied','已复制'):tx('Selected · Ctrl/Cmd+C','已选中，请按 Ctrl/Cmd+C');
  clearTimeout(copyTimer);copyTimer=setTimeout(copyLabel,2300);
});
function translate(){
  document.documentElement.lang=zh?'zh-CN':'en';
  document.title='CPKWorld — '+$('.subtitle '+(zh?'.zh':'.en')).innerText.replace(/\n/g,'');
  all('[data-en]').forEach(el=>label(el,el.dataset.en,el.dataset.zh));
  flowControl();seqControl();drawCase();drawTable();copyLabel();phaseTime();updateSection();
}
click('#lang',()=>{
  zh=!zh;translate();
  const u=new URL(location.href);u.searchParams.set('lang',zh?'zh':'en');
  try{history.replaceState(null,'',u)}catch{}
});
translate();

// A file:// page and a neighboring .bib file may have different security origins.
if(location.protocol==='file:' && !window.localAssets){
  const citation=new Blob([$('#bib').textContent+'\n'],{type:'text/plain;charset=utf-8'});
  $('[download]').href=URL.createObjectURL(citation);
}
