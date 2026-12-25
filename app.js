'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const on=(s,fn)=>$(s).addEventListener('click',fn),icon=n=>'<svg class="ico" aria-hidden="true"><use href="#i-'+n+'"/></svg>';
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)), mix=(a,b,t)=>a+(b-a)*t;
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
$$('video').forEach(video=>{
 video.draggable=false;
 video.addEventListener('dragstart',e=>e.preventDefault());
 video.addEventListener('contextmenu',e=>e.preventDefault());
});
document.addEventListener('dragstart',e=>{
 if(e.target instanceof Element&&e.target.closest('img'))e.preventDefault();
});
document.addEventListener('contextmenu',e=>{
 if(e.target instanceof Element&&e.target.closest('img'))e.preventDefault();
});
function choose(key,val){$$('[data-'+key+']').forEach(b=>b.setAttribute('aria-pressed',b.dataset[key]===String(val)))}
function action(key,fn){$$('[data-'+key+']').forEach(b=>b.addEventListener('click',()=>fn(b.dataset[key],b)))}
function player(b,on,name){let v=on?'pause':'play';if(b.dataset.icon===v)return;b.dataset.icon=v;b.innerHTML=icon(v);b.setAttribute('aria-label',(on?'Pause ':'Play ')+name)}
function range(node,n){node.value=n;node.style.setProperty('--progress',n/node.max*100+'%')}
function menu(open){$('#navigation').classList.toggle('open',open);$('#menu').setAttribute('aria-expanded',open);$('#menu').innerHTML=icon(open?'close':'menu')}
on('#menu',()=>menu(!$('#navigation').classList.contains('open')));
document.addEventListener('click',e=>{if(!e.target.closest('#menu'))menu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
const links=$$('nav a');
function nav(){let here=links.filter(a=>$(a.hash).getBoundingClientRect().top<=Math.min(205,innerHeight*.32)).at(-1)||links[0];
 if(innerHeight+scrollY>=document.documentElement.scrollHeight-3)here=links.at(-1);
 for(let a of links)if(a===here)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current')}
window.addEventListener('scroll',nav,{passive:true});nav();
const phaseNames=['Upstroke','Peak','Washout','Late'],colors=['#69efbe','#ffbf7b','#74b9ff','#c9a4ff'];
function signal(z){let i=aifMedian.findIndex(x=>x[0]>=z);if(i<=0)return i===0?aifMedian[0][1]:aifMedian.at(-1)[1];let [a,b]=aifMedian[i-1],[c,d]=aifMedian[i];return mix(b,d,(z-a)/(c-a))}
function setup(canvas){
 const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(2,window.devicePixelRatio||1);
 if(!w||!h)return null;
 if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)}
 const c=canvas.getContext('2d');c.setTransform(d,0,0,d,0,0);c.clearRect(0,0,w,h);c.lineJoin='round';c.lineCap='round';
 return {w,h,c}
}
function path(c,pts,col,wd=1,fill=false){c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));if(fill){c.fillStyle=col;c.fill()}else{c.strokeStyle=col;c.lineWidth=wd;c.stroke()}}
function dot(c,x,y,r,col){c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
function shine(c,x,y,r,col){let a=c.createRadialGradient(x,y,0,x,y,r);a.addColorStop(0,col+'93');a.addColorStop(1,col+'00');dot(c,x,y,r,a)}
function label(c,s,x,y,size,col,align='left',wt=500){c.font=wt+' '+size+'px DM, sans-serif';c.fillStyle=col;c.textAlign=align;c.textBaseline='middle';c.fillText(s,x,y)}
function gradient(c,x1,x2){let gr=c.createLinearGradient(x1,0,x2,0);colors.forEach((v,i)=>gr.addColorStop(i/3,v));return gr}
function plotSignal(c,at,ht,start,z,mini=false){
 let data=aifMedian.filter(([x])=>x>start);data.unshift([start,signal(start)]);
 const pts=data.map(([x,y])=>[at(x),ht(y)]),a=at(z),b=ht(signal(z));
 let fill=c.createLinearGradient(0,ht(1),0,ht(0));fill.addColorStop(0,'#4ecfef30');fill.addColorStop(1,'#52cdff00');
 path(c,[...pts,[at(3),ht(0)],[at(start),ht(0)]],fill,0,true);
 let grad=gradient(c,at(0),at(3));c.globalAlpha=mini?.79:.7;path(c,pts,grad,mini?1.8:2.2);c.globalAlpha=1;
 let lit=pts.filter(p=>p[0]<a);lit.push([a,b]);c.shadowColor='#56dbff';c.shadowBlur=7;path(c,lit,grad,mini?2:2.9);c.shadowBlur=0
 for(let j=0;j<4;j++){
  const x=at(j),y=ht(signal(j)),r=mini?4:5.4;
  c.setLineDash([2,4]);path(c,[[x,y],[x,ht(0)+1]],colors[j]+'88');c.setLineDash([]);
  dot(c,x,y,r+1.2,colors[j]);dot(c,x,y,r-.3,'#102440');dot(c,x,y,r-2,colors[j])
 }
 path(c,[[a,b],[a,ht(0)+2]],'#c6eafa9a',1.25);shine(c,a,b,17,'#71eeff');dot(c,a,b,4.2,'#fff')
}
const hero=$('#heroViz'),flow=$('#flow'),film=$('#film'),theater=$('#theater');
let viewHero=true,wantHero=!reduce,heroPos=1,heroStart=false;
for(let n=0;n<132;n++){
 let e=document.createElement('i'),r=n%8===0?2:1;
 e.style.cssText='left:'+((n*39.915+Math.sin(n)*6)%100)+'%;top:'+((n*73.177)%100)+'%;width:'+r+'px;height:'+r+'px;opacity:'+(0.12+.35*(n%7)/6);
 $('.space').append(e)
}
function heroDraw(){
 const cvs=$('#mini'),s=setup(cvs);if(!s)return;const {w,h,c}=s;
 let z=heroPos;plotSignal(c,x=>7+(w-14)*x/3,y=>h-5-(h-15)*y,0,z,true);
 $('#heroRange').value=z;$('#heroRange').setAttribute('aria-valuetext',phaseNames[Math.round(z)]);choose('hero',Math.round(z));
}
function heroSeek(z){wantHero=false;flow.pause();heroPos=z;heroStart=true;flow.currentTime=z*3.2;heroDraw();player($('#flowPlay'),false,'animation')}
function syncFlow(){
 if(!document.hidden&&wantHero&&(theater.open||viewHero&&!$('dialog[open]'))){
  flow.play().catch(()=>player($('#flowPlay'),false,'animation'))
 }else flow.pause()
}
flow.addEventListener('loadedmetadata',()=>{if(!heroStart){flow.currentTime=3.2;heroStart=true}syncFlow()});
flow.onplay=()=>player($('#flowPlay'),true,'animation');flow.onpause=()=>player($('#flowPlay'),false,'animation');
on('#flowPlay',()=>{wantHero=flow.paused;syncFlow()});
action('hero',n=>heroSeek(+n));$('#heroRange').oninput=e=>heroSeek(+e.target.value);
function show(id){stopCase();stopWorld();$('#'+id).showModal();syncFlow()}
on('#expand',()=>{
 if(theater.open){theater.close();return}
 theater.append(hero);$('#expand').innerHTML=icon('close');$('#expand').setAttribute('aria-label','Close expanded view');show('theater');heroDraw()
});
theater.onclose=()=>{$('#heroSlot').append(hero);$('#expand').innerHTML=icon('zoom');$('#expand').setAttribute('aria-label','Expand animation');heroDraw();syncFlow();$('#expand').focus({preventScroll:true})}
action('open',show);
$$('[data-dismiss]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$$('dialog').forEach(d=>{
 d.addEventListener('close',syncFlow);
 d.addEventListener('click',e=>{const r=d.getBoundingClientRect();if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close()})
});
const figureNames={transfer:'Segmentation and functional outcome',screening:'EVT screening and mortality',architecture:'CPKWorld architecture',landmarks:'Landmark alignment'};
function figure(key){
 let pic=$('#figure img');pic.src='assets/paper/'+key+'.png';pic.classList.remove('large');
 $('#figure h3').textContent=pic.alt=figureNames[key];$('#figure a').href=pic.src;show('figure')
}
action('figure',figure);on('#figure img',e=>e.target.classList.toggle('large'));
function seekVideo(n){
 if(!film.getAttribute('src'))film.src='assets/media/cpkworld-50.mp4';
 film.currentTime=+n;film.play().catch(()=>{})
}
action('video',n=>{show('movie');seekVideo(n)});action('seek',seekVideo);
$('#movie').addEventListener('close',()=>film.pause());
film.ontimeupdate=()=>{const on=$$('[data-seek]').filter(e=>+e.dataset.seek<=film.currentTime+.01).at(-1);if(on)choose('seek',on.dataset.seek)};
function observe(node,fn){new IntersectionObserver(([e])=>fn(e.isIntersecting),{threshold:0}).observe(node)}
observe($('#heroSlot'),v=>{viewHero=v;syncFlow()});
function preload(src){let i=new Image();i.src=src;return i}
const frameSrc=(key,n)=>'assets/case/'+key+'-'+(typeof n==='number'?String(n).padStart(2,'0'):n)+'.png';
const sprites=colors.map((_,i)=>preload('assets/media/state'+i+'.webp')),slices=Array.from({length:13},(_,i)=>preload(frameSrc('cpk',i)));
const time=$('#worldTime'),plot=$('#rollout'),marks=$$('[data-world]');
let z=1,dense=true,running=false,worldSeen=false,worldClock=0,firstRun=true,worldDrag=false,worldNeed=true;
function stopWorld(){if(running){z=dense?Math.round(z*4)/4:Math.round(z);worldUI()}running=false;player($('#worldPlay'),false,'trajectory')}
function worldUI(){
 let i=Math.round(z*4),key=Math.round(z),v=dense?i:key*4;
 range(time,v);choose('world',v%4===0?key:-1);
 $('#worldOut').textContent='Phase '+(v/4).toFixed(2);time.setAttribute('aria-valuetext',(v/4).toFixed(2)+' of 3');
 let msg=['Upstroke. NCCT features from both hemispheres establish the initial state.','Peak. The shared transition model predicts the state at peak arterial enhancement.','Washout. Arterial contrast falls, while tissue enhancement can persist.','Late phase. The fourth state captures residual enhancement after the bolus passes.'];
 $('#stateText').textContent=(i%4&&dense)?'Between landmarks. A neural ODE completes the latent trajectory while keeping all four landmark states fixed.':msg[key];worldNeed=true
}
function goWorld(n){firstRun=false;stopWorld();z=clamp(dense?Math.round(n*4)/4:Math.round(n),0,3);worldUI();drawWorld()}
action('sample',n=>{dense=n==='dense';choose('sample',n);time.step=dense?1:4;goWorld(z)});
action('world',n=>goWorld(+n));time.oninput=()=>goWorld(+time.value/4);
on('#worldPlay',()=>{if(running)return stopWorld();stopCase();running=true;if(firstRun||z>=2.999)z=0;firstRun=false;worldClock=0;player($('#worldPlay'),true,'trajectory');worldUI()});
let navX=[0,0];
function scrubCanvas(e){let x=e.clientX-plot.getBoundingClientRect().left;goWorld((x-navX[0])/navX[1])}
plot.onpointerdown=e=>{if(e.button!==0)return;worldDrag=true;plot.setPointerCapture(e.pointerId);scrubCanvas(e)};
plot.onpointermove=e=>{if(worldDrag)scrubCanvas(e)};plot.onpointercancel=plot.onpointerup=()=>worldDrag=false;
function drawWorld(){
 const s=setup(plot);if(!s)return;
 const {w,h,c}=s,compact=w<670,small=w<480;
 const x0=compact?w*.125:w*.23,dx=(w-x0-(compact?w*.125:w*.091))/3,X=p=>x0+dx*p;
 navX=[x0,dx];let chartY=h*.23, titleY=h*.302, y=h*.48, base=h*.63, ct=h*.803;
 const t=worldClock/1000,m=dense?Math.round(z*4):Math.round(z)*4,here=dense?z:Math.round(z);
 let hh=Math.min(dx*.58,h*.302),rad=hh*.5;
 const labelW=small?12:14;
 if(!compact){
  for(let [k,a,b]of [[.132,'AIF reference','Shared timing'],[.475,'Latent states','Shared transition'],[.795,'Predicted CTP','Shared decoder']]){
   label(c,a,0,h*k-8,Math.min(19,w*.0215),'#f0f7ff','left',620);
   label(c,b,0,h*k+16,Math.min(15,w*.018),'#9bb6ce','left',440)
  }
 }else{
  label(c,'AIF reference',3,13,labelW,'#c8e4ff');
  label(c,'Latent states',3,h*.373,labelW,'#c8e4ff');
  label(c,'Predicted CTP',3,h*.68,labelW,'#c8e4ff');
  y=h*.503;hh=Math.min(h*.235,dx*.76);ct=h*.848;rad=hh*.5;
 }
 let start=compact?-.33:-.275
 for(let i of [0,.5,1])path(c,[[X(start),chartY-h*.166*i],[X(3),chartY-h*.166*i]],'#a1ccff1b');
 plotSignal(c,X,v=>chartY-v*h*.166,start,here);
 let col=gradient(c,X(0),X(3)),topCone=y+rad*.83;
 if(dense){
  const trail=h*.603;
  for(let l=0;l<11;l++){
   const pts=[];
   for(let i=0;i<=108;i++){
    let p=i/36;pts.push([X(p),trail+Math.sin(p*Math.PI)*(Math.cos(p*4+l*.29-t*1.63)*h*.028+Math.sin(p*6-t)*3)])
   }
   c.globalAlpha=.14;path(c,pts,col,1)
  }
  c.globalAlpha=1;
  for(let j=0;j<13;j++)dot(c,X(j/4),trail,j%4?2.1:4, j%4?'#7394a9':colors[j/4]);
  shine(c,X(z),trail,12,'#69efff');dot(c,X(z),trail,3.4,'white')
 }
 for(let j=0;j<3;j++){
  let l=X(j)+rad*.84,r=X(j+1)-rad*.85,mid=(r+l)/2,hot=clamp(1-Math.abs(z-j-.5)*2),clr=colors[j+1];
  path(c,[[l,y],[r,y]],'#58718e',1.2);
  for(let n=0;n<9;n++){let a=(n*.234+t*.37)%1;
    dot(c,mix(l,r,a),y+Math.sin(Math.PI*a)*Math.sin(5*a+n+t*2)*4,(1.15+hot*1.2),clr+'cb')}
  const R=compact?Math.min(dx*.124,12):Math.min(17,dx*.088);
  dot(c,mid,y,R+1,hot>.15?'#69edee':'#537b98');dot(c,mid,y,R,'#102c46');
  label(c,'T',mid-1.5,y-.5,R*.93,'#fff','center',670);label(c,'θ',mid+R*.37,y+3,R*.63,'#8ceaff','center',650);
 }
 const f=Math.round(Math.abs((t*5.9)%22-11)),sampler=compact?4:dense?13:4;
 for(let j=0;j<4;j++){
  let x=X(j),b=marks[j],live=Math.exp(-5*(here-j)**2),color=colors[j];
  b.style.left=x+'px';b.style.top=titleY+'px';b.style.color=color;b.style.opacity=(.72+.28*live);
  let txt=(compact?'':'S'+['₀','₁','₂','₃'][j]+'  ')+phaseNames[j];if(b.textContent!==txt)b.textContent=txt;
  const brain=sprites[j];c.save();c.globalAlpha=.17+.43*live;shine(c,x,y,hh*.74,color);c.restore()
  c.save();c.globalCompositeOperation='screen';c.globalAlpha=.69+.31*live;
  if(brain.naturalWidth)c.drawImage(brain,(f%4)*416,Math.floor(f/4)*416,416,416,x-rad,y-rad,hh,hh);
  c.restore()
 }
 let imageH=compact?Math.min(h*.235,dx*.72):Math.min(h*.272,dense?dx*.242:dx*.55);
 if(compact&&dense&&m%4){imageH=Math.min(h*.24,dx*.8)}
 for(let k=0;k<sampler;k++){
  let n=sampler===4?k*4:k, px=X(n/4), active=m===n,main=n%4===0;
  if(compact&&dense&&m%4&&Math.abs(m-n)<3)continue;
  drawSlice(n,px,active,main)
 }
 if(compact&&dense&&m%4)drawSlice(m,X(m/4),true,false)
 function drawSlice(n,px,active,main){
  const clr=main?colors[n/4]:'#82e5ff',pic=slices[n];
  let ih=imageH*(active?1.05:main?1:.89),iw=ih*.818;
  const sy=dense?h*.606:topCone,ey=ct-ih*.5-6;
  if(ey>sy){
   let glow=c.createLinearGradient(px,sy,px,ey);glow.addColorStop(0,clr+(active?'99':'45'));glow.addColorStop(1,clr+(active?'21':'0d'));
   path(c,[[px-2,sy],[px+2,sy],[px+iw*.48,ey],[px-iw*.48,ey]],glow,0,true)
   path(c,[[px-iw*.48,ey],[px+iw*.48,ey]],clr+(active?'ff':'65'),1.3)
   if(active)for(let l=0;l<8;l++){let u=(l*.381+t*.74)%1;dot(c,px+Math.sin(l*3.1)*iw*.31*u,mix(sy,ey,u),1,'#ddffff')}
  }
  c.save();c.globalCompositeOperation='screen';c.globalAlpha=active?1:main?.86:.69;
  if(pic.naturalWidth)c.drawImage(pic,px-iw/2,ct-ih/2,iw,ih);c.restore();
  if(active){
   let w2=iw*.5+3,h2=ih*.5+3;
   for(let l of [-1,1])for(let k of [-1,1])path(c,[[px+l*(w2-6),ct+k*h2],[px+l*w2,ct+k*h2],[px+l*w2,ct+k*(h2-7)]],clr,1.9)
  }
 }
 if(!compact&&dense)label(c,'Frame '+String(m+1).padStart(2,'0')+' / 13',w,h-14,13,'#bbd5eb','right');
 worldNeed=false;
}
observe($('#machine'),v=>{worldSeen=v;if(!v)stopWorld();else worldNeed=true});
[...sprites,...slices].forEach(img=>img.addEventListener('load',()=>worldNeed=true));worldUI();
let lastPaint=0,worldMoment=0;
function tick(now){
 const dt=Math.min(280,now-worldMoment);
 if(!document.hidden&&now-lastPaint>=32){
  lastPaint=now;worldMoment=now;
  if(!flow.paused&&(viewHero||theater.open)){heroPos=Math.min(3,flow.currentTime/3.2);heroDraw()}
  if(worldSeen){
   if(running){
    let old=Math.round(dense?z*4:z);z=Math.min(3,z+dt/3400);worldClock+=dt;
    if(old!==Math.round(dense?z*4:z))worldUI();
    if(z>=3){stopWorld();worldUI()}
    worldNeed=true
   }
   if(worldNeed)drawWorld()
  }
 }
 requestAnimationFrame(tick)
}
function alignChart(){
 const s=setup($('#align'));if(!s)return;
 const {c,w,h}=s,v=+$('#alignRange').value/100;range($('#alignRange'),v*100);
 const X=n=>18+(w-51)*n,Y=n=>h-36-(h-63)*n;
 path(c,[[X(0),Y(0)],[X(1),Y(0)]],'#b6c8df');
 for(let [j,[native,b,e]]of traces.entries()){
  const pts=native.map((x,i)=>[X(mix(x/69,i/60,v)),Y(mix(b[i],e[i],v))]);
  path(c,pts,j%24?'#347ac619':'#397ee59f',j%24?1:1.5);
  for(let k=0;k<4;k++)dot(c,...pts[12+16*k],1.55,colors[k]+'99')
 }
 if(v>.65){
  c.globalAlpha=(v-.65)/.35;
  path(c,aifMedian.map(([x,y])=>[X((x+.75)/3.75),Y(y)]),'#0b60ad',2.4);
  for(let k=0;k<4;k++)label(c,phaseNames[k],X(.2+k*4/15),h-14,w<365?11:13,'#2f4e72','center');
  c.globalAlpha=1
 }else label(c,'Acquisition frame',w/2,h-14,14,'#4f6276','center');
}
let animID=0;
function replay(){
 cancelAnimationFrame(animID);let base=performance.now();
 function move(t){let v=clamp((t-base-460)/2150);$('#alignRange').value=100*v*v*(3-2*v);alignChart();if(v<1&&$('#clockDetails').open)animID=requestAnimationFrame(move)}
 animID=requestAnimationFrame(move)
}
$('#clockDetails').ontoggle=()=>{if($('#clockDetails').open)reduce?alignChart():replay()};
$('#alignRange').oninput=()=>{cancelAnimationFrame(animID);alignChart()};on('#replay',replay);


// The case viewer uses only the 60 images from the four rows of the same manuscript case.
let mode='seq',layout='pair',model='cpk',frame=4,timer=0;
const modelNames={ref:'Reference',cpk:'CPKWorld',ldm:'ControlNet-LDM',cek:'CEKWorld'},cache={};
const cases=$('#viewer'),scans=$('#scans'),track=$('#caseTime');
function stopCase(){clearInterval(timer);timer=0;player($('#casePlay'),false,'sequence')}
function warm(k){cache[k]??=Array.from({length:13},(_,j)=>preload(frameSrc(k,j)))}
const polygon=outline.map(([x,y])=>(x*294).toFixed(2)+','+(y*359).toFixed(2)).join(' ');
const roi='<svg class="contour" viewBox="0 0 294 359" aria-hidden="true"><polygon points="'+polygon+'" fill="none" stroke="#54eeee" stroke-width="2.2"/></svg><i class="roi"></i><i class="roi other"></i>';
function caseLayout(){
 const seq=mode==='seq';
 cases.classList.toggle('maps',!seq);cases.classList.toggle('single',layout==='wipe');cases.classList.toggle('many',layout==='all');
 choose('view',layout);choose('mode',mode);
 $('#model').parentElement.hidden=layout==='all';$('#seqGraph').hidden=!seq;$('#mapGraph').hidden=seq;
 const title=k=>k==='ref'?(seq?'Measured CTP':'Reference '+(mode==='cbf'?'CBF':'Tmax')):modelNames[k];
 const pic=k=>'<img data-source="'+k+'" width="294" height="359" alt="'+title(k)+'">';
 if(layout==='wipe'){
  scans.innerHTML='<div class="scanCol"><div class="scanTitle">'+title('ref')+' &nbsp; | &nbsp; '+title(model)+'</div><div class="scan">'+pic('ref')+'<div class="wipeLayer">'+pic(model)+'</div>'+roi+'<div class="wipeLine"></div><input type="range" id="wipeControl" aria-label="Wipe between reference (left) and prediction (right)" value="50" min="0" max="100"></div></div>';
  const el=$('#wipeControl');el.oninput=()=>el.parentElement.style.setProperty('--wipe',el.value+'%');
 }else{
  scans.innerHTML=(layout==='all'?Object.keys(modelNames):['ref',model]).map(k=>'<div class="scanCol '+(k==='cpk'?'focus':'')+'"><div class="scanTitle">'+title(k)+'</div><div class="scan">'+pic(k)+roi+'</div></div>').join('')
 }
 if(!seq){
  const cbf=mode==='cbf';$('#mapGraph h3').textContent=cbf?'Cerebral blood flow':'Time to maximum';
  $('#mapGraph p').textContent=cbf?'CBF estimates the volume of blood reaching a given mass of tissue per minute. Cooler colors indicate lower flow.':'Tmax measures the delay to the peak of the deconvolved tissue residue function. Warmer colors indicate longer delays.';
  $('#mapUnit').innerHTML=cbf?'<span>0</span><span>mL/100 g/min</span><span>100</span>':'<span>−5</span><span>seconds</span><span>20</span>';
 }
 drawCase()
}
function drawCase(){
 for(let img of $$('[data-source]')){
  const k=img.dataset.source;img.src=frameSrc(k,mode==='seq'?frame:mode);
  img.alt=(k==='ref'?'Measured reference':modelNames[k])+' · '+(mode==='seq'?'phase '+(frame/4).toFixed(2):mode==='cbf'?'CBF':'Tmax')
 }
 if(mode!=='seq')return;
 $('#frameNum').textContent='Frame '+String(frame+1).padStart(2,'0')+' / 13';
 range(track,frame);choose('frame',frame);track.setAttribute('aria-valuetext','Frame '+(frame+1)+' of 13');
 if(layout==='all')return;
 const X=i=>29+26*i,Y=v=>149-v*1.37;
 let svg='';
 for(let n of [0,25,50,75,100])svg+='<path d="M29 '+Y(n)+'h312" stroke="#d8e1ed"/><text x="23" y="'+(Y(n)+4)+'" text-anchor="end">'+n+'</text>';
 for(let n=0;n<4;n++)svg+='<text x="'+X(n*4)+'" y="170" text-anchor="middle">'+n+'</text>';
 svg+='<path d="M'+X(frame)+' 11V149" stroke="#889bb5" stroke-width="1.5"/>';
 for(let k of ['ref',model])for(let r of ['delayed','opposite']){
  const values=regions[k][r],clr=r==='delayed'?'#e57520':'#087fc5';
  svg+='<polyline fill="none" stroke="'+clr+'" '+(k==='ref'?'stroke-dasharray="5 4" stroke-width="2"':'stroke-width="2.6"')+' points="'+values.map((v,i)=>[X(i),Y(v)].join(',')).join(' ')+'"/>';
  svg+='<circle cx="'+X(frame)+'" cy="'+Y(values[frame])+'" r="4.5" fill="'+(k==='ref'?'white':clr)+'" stroke="'+(k==='ref'?clr:'white')+'" stroke-width="2"/>'
 }
 $('#plot').innerHTML=svg;$('#graphModel').textContent=modelNames[model]
}
function setFrame(n){stopCase();frame=clamp(n,0,12);drawCase()}
action('view',v=>{layout=v;caseLayout();if(layout==='all')Object.keys(modelNames).forEach(warm)});
action('mode',v=>{stopCase();mode=v;caseLayout()});
$('#model').onchange=e=>{model=e.target.value;warm(model);caseLayout()};
$('#outline').onchange=e=>cases.classList.toggle('outlined',e.target.checked);
track.oninput=()=>setFrame(+track.value);action('frame',v=>setFrame(+v));
on('#prev',()=>setFrame((frame+12)%13));on('#next',()=>setFrame((frame+1)%13));
on('#casePlay',()=>{if(timer)return stopCase();stopWorld();timer=setInterval(()=>{frame=(frame+1)%13;drawCase()},525);player($('#casePlay'),true,'sequence')});
on('#toCase',()=>{stopWorld();stopCase();mode='seq';model='cpk';$('#model').value=model;layout='pair';frame=dense?Math.round(4*z):Math.round(z)*4;caseLayout();$('#demo').scrollIntoView()});
observe(cases,v=>{if(!v)stopCase();else warm('ref')});caseLayout();
// Map metrics and selected downstream comparisons (manuscript v7).
let offset=4,stat=1;
const metricNames=['Mean absolute error','Concordance correlation coefficient','Structural similarity','Pearson correlation'];
const order=['Lower values mean smaller absolute errors.','Higher values indicate closer agreement with the reference maps.','Higher values indicate greater structural similarity.','Higher values indicate a stronger linear association.'];
function report(){
 choose('stat',stat);choose('map',offset);let map=offset?'Tmax':'CBF',k=stat+offset;
 $('#metricTitle').textContent=metricNames[stat];$('#metricInfo').textContent=order[stat]+(stat===0?(offset?' Units are seconds.':' Units are mL/100 g/min.'):'');
 $('#metricCap').textContent=map+' reconstruction · Five-fold mean ± SD';
 const ids=[5,7,9,11,12],names=['U-Net','ControlNet-LDM','MRI-CEKWorld','TC-AR','CPKWorld'];
 const mx=stat===0?Math.max(...ids.map(j=>metrics[j][k][0])):1;
 $('#bars').innerHTML=ids.map((idx,j)=>{
  const [v,s]=metrics[idx][k];return '<div class="metricRow '+(idx===12?'hi':'')+'"><span>'+names[j]+'</span><span class="barbg"><i style="width:'+(v*100/mx)+'%"></i></span><b>'+v.toFixed(2)+' ± '+s.toFixed(2)+'</b></div>'
 }).join('');
 const best=[0,1,2,3].map(n=>(n?Math.max:Math.min)(...metrics.map(row=>row[offset+n][0])));
 $('#metrics').innerHTML=models.map((name,j)=>'<tr><td>'+name+'</td>'+metrics[j].slice(offset,offset+4).map(([v,s],i)=>{
  let txt=v.toFixed(2)+' ± '+s.toFixed(2)+(j===12?'<sup>'+((offset===4&&i%2===0)?'†':'*†')+'</sup>':'');
  return '<td>'+(v===best[i]?'<strong>'+txt+'</strong>':txt)+'</td>'
 }).join('')+'</tr>').join('')
}
action('map',v=>{offset=+v;report()});action('stat',v=>{stat=+v;report()});report();
const tasks=[
 [['Core and penumbra segmentation','CPAISD · Cl-SegNet · Penumbra HD95 ↓','67.62 mm','60.87 mm','transfer'],['EVT target mismatch screening','CPAISD · Tree · AUC ↑','0.51','0.64','screening']],
 [['Final infarct segmentation','ISLES24 · nnU-Net · Median Dice ↑','0.10','0.21','transfer'],['Ischemic lesion segmentation','AISD · SwinUNETR · HD95 ↓','36.61 mm','26.73 mm','transfer']],
 [['Mortality after thrombectomy','CPAISD · Linear · AUC ↑','0.77','0.85','screening'],['90-day functional outcome','ISLES24 · nnU-Net · Balanced accuracy ↑','0.62','0.67','transfer']]
];
function selectTask(k){
 choose('task',k);
 $('#taskDetail').innerHTML=tasks[k].map(([name,sub,v1,v2,key])=>'<div class="taskrow"><div>'+name+'<small>'+sub+'</small></div><div><small>Baseline</small><strong>'+v1+'</strong></div><div><small>+ CPKWorld</small><b>'+v2+'</b></div><button class="link" data-result="'+key+'" aria-label="Open plot for '+name+'">Plot '+icon('zoom')+'</button></div>').join('');
 action('result',figure)
}
action('task',selectTask);selectTask(0);
function method(m){
 const train=m==='train';choose('method',m);
 let items=train?[
 ['Paired NCCT and 4D CTP','The encoder uses NCCT, its mirror image and their difference. Training uses measured enhancement to align the latent representation with perfusion features.'],
 ['Four physiological landmarks','A pseudo-AIF from each training scan identifies upstroke, peak, washout and late enhancement. Training-fold medians define shared landmark times.'],
 ['Dynamics between landmarks','A shared model learns the change between consecutive states. An anchor-preserving neural ODE completes the intervals without moving the four endpoints.'],
 ['Tracer-kinetic consistency','During training, a convolution with the arterial input couples the estimated maps to measured tissue enhancement.']
 ]:[
 ['Infer the initial state','The model compares the two hemispheres of a single NCCT volume to capture subtle anatomical asymmetries.'],
 ['Advance the system','Each update uses the current state, the initial state and timing information from the shared clock. The same transition rule applies across the three intervals.'],
 ['Complete the trajectory','A neural ODE models the dynamics between landmark states. A shared decoder can render the enhancement pattern at an intermediate phase.'],
 ['Read out perfusion','The map decoder combines the trajectory embedding with shallow NCCT features to estimate CBF and Tmax. The frozen embedding also supports separate downstream models.']
 ];
 const nodes=train?[['Paired training scans','NCCT + measured 4D CTP'],['Landmark supervision','Pseudo-AIF and enhancement frames'],['State transitions and neural ODE','Continuous latent trajectory'],['Training targets','Enhancement, maps and lesion masks']]:[['Single NCCT','No measured AIF or CTP required'],['Initial latent state','Bilateral anatomical context'],['Continuous latent trajectory','Four states and neural ODE'],['Shared representation','Predicted frames, maps and task features']];
 $('#flowNodes').innerHTML=nodes.map(([n,b])=>'<div class="node">'+n+'<small>'+b+'</small></div>').join('');
 $('#methodCopy').innerHTML=items.map(([t,b])=>'<article><h3>'+t+'</h3><p>'+b+'</p></article>').join('')
}
action('method',method);method('infer');
on('#copy',async()=>{
 let ok=false;
 try{await navigator.clipboard.writeText($('#bib').textContent);ok=true}catch{
 const r=document.createRange();r.selectNodeContents($('#bib'));const s=window.getSelection();s.removeAllRanges();s.addRange(r);
 try{ok=document.execCommand('copy')}catch{}if(ok)s.removeAllRanges()
 }
 $('#copy').innerHTML=ok?icon('check')+'Copied':'Text selected';
 setTimeout(()=>$('#copy').innerHTML=icon('copy')+'Copy BibTeX',2200)
});
function reflow(){heroDraw();drawWorld();if($('#clockDetails').open)alignChart();nav()}
document.addEventListener('visibilitychange',()=>{if(document.hidden){stopWorld();stopCase()}syncFlow()});
window.addEventListener('resize',reflow);document.fonts.ready.then(reflow);reflow();syncFlow();requestAnimationFrame(tick);

