(function(){
'use strict';
const P=window.CameraWeights,M=window.CameraMotion,$=id=>document.getElementById(id);
const DRAFT='camera-weight-test-v1',HISTORY='camera-weight-test-history-v1';
const OCR_DIR=new URL('vendor/ocr/',location.href).href;
const BARCODE_DIR=new URL('vendor/barcode/',location.href).href;
let ocrMode='',ocrLastProgress=null,ocrProgressStarted=false,ocrInitializing=false;
const simdSupported=()=>{try{return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]))}catch(e){return false}};
function ocrStatus(m){
  if(m.status==='recognizing text'){ocrProgressStarted=true;ocrLastProgress=Math.round((m.progress||0)*100);if(busy)status('kg · lb 중량 인식 중 '+ocrLastProgress+'% ('+ocrMode+')')}
  else if(busy&&ocrInitializing){const label={'loading tesseract core':'엔진 로딩','initializing tesseract':'엔진 초기화','loading language traineddata':'언어 모델 준비','initializing api':'문자 인식 초기화'}[m.status];if(label)status(label+' '+Math.round((m.progress||0)*100)+'%')}
}
let audioContext=null;
function unlockSound(){try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;if(!audioContext)audioContext=new Audio();if(audioContext.state==='suspended')audioContext.resume().catch(()=>{});}catch(e){}}
function registeredSound(){try{if(!audioContext||audioContext.state!=='running')return;const t=audioContext.currentTime;for(const [offset,hz] of [[0,880],[.115,1318]]){const osc=audioContext.createOscillator(),gain=audioContext.createGain(),at=t+offset;osc.type='sine';osc.frequency.value=hz;gain.gain.setValueAtTime(.001,at);gain.gain.exponentialRampToValueAtTime(.28,at+.012);gain.gain.exponentialRampToValueAtTime(.001,at+.105);osc.connect(gain);gain.connect(audioContext.destination);osc.start(at);osc.stop(at+.11);}}catch(e){}}
document.addEventListener('pointerdown',unlockSound,{passive:true});document.addEventListener('keydown',unlockSound);
const $video=$('video'),$preview=$('preview');
let data=load(DRAFT,{name:'',initial:'',unit:'kg',boxes:[]}),history=load(HISTORY,[]);
if(!Array.isArray(data.boxes))data.boxes=[];if(!Array.isArray(history))history=[];
data.boxes=data.boxes.filter(b=>Number.isInteger(b.g)&&b.g>0&&b.g<=500000);
let originalPhoto=null,cropping=false,cropStart=null;
const gate=new M.Gate(),thumb=document.createElement('canvas');thumb.width=128;thumb.height=96;
const thumbCtx=thumb.getContext('2d',{willReadFrequently:true});thumbCtx.imageSmoothingQuality='high';
let bestCapture=null,frozenSample=null,registeredMessage='',lastGateState='';
let camera=null,epoch=0,busy=false,timer=null,pending=null,hold=false,torch=false,workerPromise=null,worker=null,nativeDetector=null,detectorTried=false,zxingPromise=null,scripts={},lastRaw=null;
const num=grams=>Number(grams/1000).toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:3});
function load(k,fallback){try{return JSON.parse(localStorage.getItem(k))||fallback}catch(e){return fallback}}
function persist(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){status('이 브라우저에 저장하지 못했습니다. 현재 화면은 유지됩니다.',true);return false}}
function status(s,bad=false){$('scanStatus').textContent=s;$('scanStatus').classList.toggle('error',bad)}
function total(){return data.boxes.reduce((s,b)=>s+b.g,0)}
function initial(){if(data.initial===''||data.initial==null)return null;const n=Number(data.initial);return Number.isFinite(n)&&n>=0?Math.round(n*(data.unit==='t'?1000000:1000)):null}
function textEl(tag,text,cls){const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e}
function render(){
  const g=total(),base=initial(),n=data.boxes.length;
  $('used').textContent=num(g)+' kg';$('remaining').textContent=base===null?'—':num(base-g)+' kg';
  $('remaining').style.color=base!==null&&base<g?'#a43a3c':'';
  $('count').textContent=n+' 개';$('listMeta').textContent=n+'개 · '+num(g)+'kg';
  $('save').disabled=n===0;$('reset').disabled=n===0&&!data.name&&!data.initial;
  $('list').replaceChildren();
  if(!n)$('list').append(textEl('p','등록된 박스가 없습니다.','muted emptyList'));
  for(let i=n-1;i>=0;i--){
    const b=data.boxes[i],row=textEl('div','','record'),info=textEl('div','','grow');
    info.append(textEl('strong',num(b.g)+' kg'),textEl('small',b.source+' · '+new Date(b.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'})));
    const del=textEl('button','삭제','danger');del.type='button';
    del.onclick=()=>{if(!confirm(num(b.g)+' kg 기록을 삭제할까요?'))return;data.boxes.splice(i,1);persist(DRAFT,data);render();status('기록을 삭제했습니다.')};
    row.append(textEl('span','#'+(i+1),'num'),info,del);$('list').append(row);
  }
}
function sync(){data.name=$('job').value;data.initial=$('initial').value;data.unit=$('unit').value;persist(DRAFT,data);render()}
for(const id of ['job','initial','unit'])$(id).addEventListener('input',sync);
$('job').value=data.name||'';$('initial').value=data.initial??'';$('unit').value=data.unit==='t'?'t':'kg';
function uniqueSet(){return new Set(data.boxes.map(b=>b.unique).filter(Boolean))}
function add(g,source,unique=null,raw=[]){
  if(!Number.isInteger(g)||g<=0||g>500000){status('유효한 중량을 확인하세요.',true);return false}
  if(unique&&uniqueSet().has(unique)){status('등록된 박스입니다.',true);return false}
  const b={g,source,unique,raw:raw.slice(0,8),at:Date.now()};
  data.boxes.push(b);if(!persist(DRAFT,data)){data.boxes.pop();render();return false}
  render();registeredSound();if(navigator.vibrate)try{navigator.vibrate(40)}catch(e){}
  return true;
}
$('manualForm').onsubmit=e=>{e.preventDefault();unlockSound();const g=P.grams($('manualWeight').value);if(g===null||g<=0)return; if(add(g,'직접 입력')){$('manualWeight').value='';status('직접 입력 '+num(g)+'kg 등록 완료')}};
function updateControls(){
  $('cameraBtn').textContent=camera?'카메라 종료':'카메라 시작';
  $('captureBtn').disabled=!camera||busy||hold;
  $('photo').disabled=busy;
  $('nextBtn').disabled=busy;
  $('confirmBtn').disabled=busy;
  $('diagnoseBtn').disabled=busy||!!camera;
  $('cropBtn').hidden=!originalPhoto||!!camera;$('wholeBtn').hidden=!originalPhoto||!!camera;
  $('cropBtn').disabled=busy;$('wholeBtn').disabled=busy;
}
function clearResult(){pending=null;$('result').hidden=true}
function showResult(decision,ocrText){
  lastRaw=decision;const box=$('result');box.hidden=false;box.classList.toggle('conflict',decision.kind==='conflict'||!!decision.warning);
  $('resultKind').textContent={auto:'자동 등록 완료',review:'등록 확인 필요',conflict:'인식 불일치',duplicate:'중복 차단',none:'인식 실패'}[decision.kind]||'인식 확인';
  $('resultWeight').textContent=decision.g!=null?num(decision.g)+' kg':'—';
  $('barcodeVal').textContent=decision.bar?num(decision.bar.g)+' kg':decision.raw.length?'코드만 인식':'미인식';
  $('ocrVal').textContent=decision.ocr.length?decision.ocr.map(g=>num(g)+' kg').join(' / '):'미인식';
  $('lbVal').textContent=decision.lb?.length?decision.lb.map(w=>w.value.toLocaleString('ko-KR',{maximumFractionDigits:3})+' lb\n'+num(w.g)+' kg').join(' / '):'미인식';
  $('resultReason').textContent=decision.reason;
  $('rawBarcode').textContent=decision.raw.length?decision.raw.join('\n'):'바코드 없음';
  $('rawOCR').textContent=ocrText||'문자 없음';
  $('confirmBtn').hidden=decision.kind!=='review';$('confirmBtn').textContent='등록';$('nextBtn').hidden=false;
  if(decision.kind==='review'){
    const same=decision.raw.some(r=>data.boxes.some(b=>b.raw?.includes(r)));
    if(same&&!decision.unique){$('resultReason').textContent+=' · 동일 코드가 이미 있습니다. 실제로 다른 박스일 때만 등록하세요.';$('confirmBtn').textContent='다른 박스 등록';}
    pending={decision,same};
  }else pending=null;
  $('nextBtn').textContent=camera?'다시 인식':'닫기';
}
$('confirmBtn').onclick=()=>{
  if(!pending||busy)return;unlockSound();const {decision}=pending;
  // One affirmative tap after seeing the exact frozen weight. For repeated
  // non-unique codes the visible button explicitly says "다른 박스 등록".
  if(add(decision.g,decision.bar?'바코드 확인':decision.source==='lb'?'lb 환산 확인':'kg 문자 확인',decision.unique,decision.raw)){
    pending=null;$('confirmBtn').hidden=true;$('resultKind').textContent='등록 완료';
    $('resultReason').textContent=camera?'다음 박스를 비추면 자동으로 인식합니다.':'등록 완료 · 다음 사진을 선택하세요.';
    if(camera)registeredNext(decision.g);
    else{status(num(decision.g)+'kg 등록 완료');hold=false;updateControls()}
  }
};
$('nextBtn').onclick=()=>{
  clearResult();hold=false;
  if(camera){gate.resetStability();bestCapture=null;resumePreview();registeredMessage='';status('다시 라벨을 비춰 주세요.');schedule(100)}
  else status('사진을 선택하거나 카메라를 시작하세요.');
  updateControls();
};
function loadScript(name,url,check){
  if(check())return Promise.resolve();
  if(scripts[name])return scripts[name];
  scripts[name]=new Promise((resolve,reject)=>{
    const tag=document.createElement('script');let done=false;
    const finish=(e)=>{if(done)return;done=true;clearTimeout(timeout);if(e){tag.remove();delete scripts[name];reject(e)}else resolve()};
    const timeout=setTimeout(()=>finish(Error(name+' 로딩 시간 초과')),20000);
    tag.src=url;tag.async=true;
    tag.onload=()=>finish(check()?null:Error(name+' 초기화 실패'));
    tag.onerror=()=>finish(Error(name+' 다운로드 실패'));document.head.append(tag);
  });
  return scripts[name];
}
function deadline(p,ms,reason){let timeout;return Promise.race([p,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error(reason)),ms)})]).finally(()=>clearTimeout(timeout))}
async function startOCR(mode){
  ocrMode=mode==='simd'?'고속':'호환';ocrInitializing=true;
  let fail;const failure=new Promise((_,reject)=>{fail=reject});
  const created=window.Tesseract.createWorker('eng',1,{
    workerPath:OCR_DIR+'worker.min.js',
    corePath:OCR_DIR+(mode==='simd'?'tesseract-core-simd-lstm.js':'tesseract-core-lstm.js'),
    langPath:OCR_DIR.slice(0,-1),
    workerBlobURL:false,cacheMethod:'write',cachePath:'camera-eng-v2',
    logger:ocrStatus,
    errorHandler:e=>fail(Error('문자 인식 엔진: '+String(e).slice(0,120)))
  });
  try{return await deadline(Promise.race([created,failure]),35000,'문자 인식 엔진 준비 시간 초과 ('+ocrMode+')')}
  catch(e){created.then(w=>w.terminate()).catch(()=>{});throw e}
  finally{ocrInitializing=false}
}
async function getOCR(){
  if(worker)return worker;
  if(!workerPromise)workerPromise=(async()=>{
    await loadScript('문자 인식',OCR_DIR+'tesseract.min.js',()=>!!window.Tesseract);
    if(simdSupported()){try{worker=await startOCR('simd');return worker}catch(e){if(busy)status('고속 엔진 준비 실패 · 호환 엔진으로 전환 중…')}}
    worker=await startOCR('basic');return worker;
  })().catch(e=>{workerPromise=null;worker=null;throw e});
  return workerPromise;
}
function resetOCR(w){if(worker===w){worker=null;workerPromise=null;w.terminate().catch(()=>{})}}
function rasterBytes(canvas){
  // Do not pass a canvas to Tesseract: its browser adapter waits for toBlob
  // and FileReader callbacks, which may stall in mobile embedded browsers.
  const encoded=canvas.toDataURL('image/png');
  if(!/^data:image\/png;base64,/.test(encoded))throw Error('카메라 이미지 변환 실패');
  const str=atob(encoded.slice(encoded.indexOf(',')+1));
  const bytes=new Uint8Array(str.length);for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
  if(!bytes.length)throw Error('빈 카메라 영상');
  return bytes;
}
async function recognizeRaster(w,canvas,mode,limit=25000,whitelist=''){
  ocrProgressStarted=false;ocrLastProgress=null;
  await deadline(w.setParameters({tessedit_pageseg_mode:String(mode),user_defined_dpi:'300',tessedit_char_whitelist:whitelist}),6000,'문자 인식 설정 시간 초과');
  if(busy)status('중량 이미지 변환 중… ('+canvas.width+'×'+canvas.height+')');
  const payload=rasterBytes(canvas);
  if(busy)status('중량 문자 분석 시작 ('+ocrMode+' 엔진)');
  try{return await deadline(w.recognize(payload,{}, {text:true,tsv:true,hocr:false,blocks:false}),limit,'문자 인식 시간 초과')}
  catch(e){if(String(e.message).includes('시간 초과'))throw Error('문자 인식 시간 초과 ('+ocrMode+' 엔진 · '+(ocrProgressStarted?'진행 '+ocrLastProgress+'%':'진행 신호 없음')+')');throw e}
}
async function getZXing(){
  if(!zxingPromise)zxingPromise=(async()=>{
    await loadScript('바코드',BARCODE_DIR+'zxing-browser.min.js',()=>!!window.ZXingBrowser?.BrowserMultiFormatReader);
    const Z=window.ZXingBrowser,F=Z.BarcodeFormat;
    // ZXing DecodeHintType POSSIBLE_FORMATS=2, TRY_HARDER=3.
    return new Z.BrowserMultiFormatReader(new Map([[2,[F.CODE_128,F.CODE_39,F.ITF,F.EAN_13,F.EAN_8,F.QR_CODE,F.DATA_MATRIX]],[3,true]]));
  })().catch(e=>{zxingPromise=null;throw e});
  return zxingPromise;
}
async function nativeDecode(canvas){
  if(!detectorTried){detectorTried=true;try{if('BarcodeDetector'in window){const supported=await deadline(BarcodeDetector.getSupportedFormats(),1500,'바코드 준비 시간 초과');const formats=['code_128','code_39','itf','ean_13','ean_8','qr_code','data_matrix'].filter(f=>supported.includes(f));if(formats.length)nativeDetector=new BarcodeDetector({formats})}}catch(e){}}
  return nativeDetector?(await deadline(nativeDetector.detect(canvas),1800,'기본 바코드 인식 시간 초과')).map(x=>x.rawValue).filter(Boolean):[];
}
function rotate90(canvas){
  const out=document.createElement('canvas');out.width=canvas.height;out.height=canvas.width;
  const ctx=out.getContext('2d',{willReadFrequently:true});ctx.translate(out.width/2,out.height/2);ctx.rotate(Math.PI/2);ctx.drawImage(canvas,-canvas.width/2,-canvas.height/2);return out;
}
async function localDecode(canvas){
  const reader=await deadline(getZXing(),4500,'바코드 엔진 준비 시간 초과'),codes=[],start=performance.now();
  // Separate crop searches recover a barcode even if the center of the
  // full image is text, a shadow, or a second non-weight barcode.
  const attempts=[
    ()=>canvas,
    ()=>region(canvas,.04,.23,.92,.48),
    ()=>region(canvas,.02,.02,.96,.46),
    ()=>region(canvas,.02,.50,.96,.48),
    ()=>rotate90(region(canvas,.53,.04,.45,.92)),
    ()=>enhance(region(canvas,.02,.06,.96,.44),2000,1.6)
  ];
  for(const image of attempts){
    if(performance.now()-start>1400)break;
    try{const r=reader.decodeFromCanvas(image());const code=r?.getText?.();if(code&&!codes.includes(code))codes.push(code)}catch(e){}
    if(codes.some(P.parseGs1))break;
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  return codes;
}
async function decode(canvas){
  const [native,local]=await Promise.allSettled([nativeDecode(canvas),localDecode(canvas)]);
  const codes=[...new Set([...(native.status==='fulfilled'?native.value:[]),...(local.status==='fulfilled'?local.value:[])])];
  return {codes,errors:!codes.length&&local.status==='rejected'?['바코드 보조 엔진 준비 실패']:[]};
}
function canvasFrom(source,sw,sh,sx=0,sy=0,cw=sw,ch=sh){
  const out=document.createElement('canvas');const scale=Math.min(1,2200/Math.max(cw,ch));
  out.width=Math.max(1,Math.round(cw*scale));out.height=Math.max(1,Math.round(ch*scale));
  const ctx=out.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,sx,sy,cw,ch,0,0,out.width,out.height);return out;
}
function captureBounds(){
  const w=$video.videoWidth,h=$video.videoHeight;if(!w||!h||$video.readyState<2)return null;
  const visibleRatio=$('stage').clientWidth/$('stage').clientHeight;
  if(!visibleRatio)return null;
  let cropW=w,cropH=h;if(w/h>visibleRatio)cropW=h*visibleRatio;else cropH=w/visibleRatio;
  const cw=cropW*.98,ch=cropH*.96;
  return {w,h,x:(w-cw)/2,y:(h-ch)/2,cw,ch};
}
function capture(){
  const b=captureBounds();return b?canvasFrom($video,b.w,b.h,b.x,b.y,b.cw,b.ch):null;
}
function frameSample(){
  const b=captureBounds();if(!b)return null;
  thumbCtx.drawImage($video,b.x,b.y,b.cw,b.ch,0,0,thumb.width,thumb.height);
  const d=thumbCtx.getImageData(0,0,thumb.width,thumb.height).data,pixels=new Uint8Array(thumb.width*thumb.height);
  for(let i=0,j=0;i<d.length;i+=4,j++)pixels[j]=Math.round(.299*d[i]+.587*d[i+1]+.114*d[i+2]);
  return M.statistics(pixels,thumb.width,thumb.height);
}
function paint(canvas){
  $preview.width=canvas.width;$preview.height=canvas.height;$preview.getContext('2d').drawImage(canvas,0,0);
  $('cameraEmpty').hidden=true;$video.hidden=true;$preview.hidden=false;$('guide').hidden=true;
}
function freezePreview(canvas){
  paint(canvas);$('freezeBadge').hidden=false;$('stage').classList.add('frozen');
}
function resumePreview(){
  $('freezeBadge').hidden=true;$('stage').classList.remove('frozen');
  if(camera){$video.hidden=false;$preview.hidden=true;$('guide').hidden=false;$('cameraEmpty').hidden=true;
    if($video.paused)$video.play().catch(()=>{});
  }
}
function registeredNext(g,duplicate=false){
  if(!camera)return;
  // Re-arm only after sustained departure from the accepted frame, not while
  // the same parcel is still centered in the camera.
  gate.block(frozenSample);bestCapture=null;frozenSample=null;hold=false;
  registeredMessage=duplicate?'이미 등록된 박스 · 다른 박스를 비춰 주세요.':num(g)+'kg 등록 완료 · 다음 박스를 비춰 주세요.';
  $('nextBtn').hidden=true;
  resumePreview();status(registeredMessage);updateControls();schedule(150);
}
function schedule(delay=150){
  clearTimeout(timer);
  if(!camera||!$('auto').checked||hold||busy)return;
  timer=setTimeout(()=>{
    if(!camera||hold||busy||!$('auto').checked)return;
    try{
      const sample=frameSample();if(!sample){schedule(150);return}
      const result=gate.observe(sample,performance.now());
      if(result.reset)bestCapture=null;
      if(result.take){const c=capture();if(c)bestCapture={canvas:c,sample}}
      if(result.state==='ready'){
        const c=bestCapture||{canvas:capture(),sample};bestCapture=null;gate.resetStability();
        if(c.canvas){process(c.canvas,'live',c.sample);return}
      }
      if(lastGateState!==result.state){
        lastGateState=result.state;
        if(result.state==='next')status(registeredMessage||'다음 박스로 카메라를 옮겨 주세요.');
        else if(result.state==='focus')status('라벨이 선명하게 보이도록 초점을 맞춰 주세요.');
        else status('중량과 kg를 가운데 맞추고 잠시 멈춰 주세요.');
      }
      schedule(130);
    }catch(e){bestCapture=null;gate.resetStability();status('카메라 화면을 읽지 못했습니다. 잠시 후 다시 시도합니다.',true);schedule(500)}
  },delay);
}
function enhance(canvas,maxSide=2200,maxScale=2){
  // Luminance stretch + modest upscaling help cold-room labels and small type.
  const c=document.createElement('canvas'),scale=Math.min(maxScale,maxSide/Math.max(canvas.width,canvas.height));
  c.width=Math.max(1,Math.round(canvas.width*scale));c.height=Math.max(1,Math.round(canvas.height*scale));
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,c.width,c.height);
  const im=ctx.getImageData(0,0,c.width,c.height),d=im.data,hist=new Uint32Array(256);
  for(let i=0;i<d.length;i+=4){const l=Math.round(.299*d[i]+.587*d[i+1]+.114*d[i+2]);hist[l]++;d[i]=d[i+1]=d[i+2]=l}
  const clip=c.width*c.height*.01;let low=0,hi=255,n=0;
  while(low<255&&(n+=hist[low])<clip)low++;
  n=0;while(hi>0&&(n+=hist[hi])<clip)hi--;
  if(hi-low>15){const ratio=255/(hi-low);for(let i=0;i<d.length;i+=4){const l=Math.max(0,Math.min(255,(d[i]-low)*ratio));d[i]=d[i+1]=d[i+2]=l}}
  ctx.putImageData(im,0,0);return c;
}
function scaleColor(canvas,maxSide=2400,maxScale=2.3){const c=document.createElement('canvas'),s=Math.min(maxScale,maxSide/Math.max(canvas.width,canvas.height));c.width=Math.round(canvas.width*s);c.height=Math.round(canvas.height*s);const ctx=c.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,c.width,c.height);return c}
function region(canvas,x,y,w,h){return canvasFrom(canvas,canvas.width,canvas.height,canvas.width*x,canvas.height*y,canvas.width*w,canvas.height*h)}
function companionCrop(image,tsv,unit){
  const words=String(tsv||'').split(/\r?\n/).slice(1).map(line=>{const a=line.split('\t');return {level:a[0],x:+a[6],y:+a[7],w:+a[8],h:+a[9],text:a.slice(11).join('\t')} }).filter(w=>w.level==='5'&&w.w>0&&w.h>0);
  const marker=unit==='kg'?/kg/i:/(?:lb|1b|ib)/i;
  for(const anchor of words.filter(w=>marker.test(w.text))){
    const other=words.filter(w=>{
      const delta=unit==='kg'?w.x-(anchor.x+anchor.w):anchor.x-(w.x+w.w);
      return delta>=-anchor.h*.25&&delta<=anchor.h*8&&Math.abs(w.y+w.h/2-anchor.y-anchor.h/2)<anchor.h*.75&&/\d{1,4}[.,]\d{1,4}/.test(w.text)&&!marker.test(w.text);
    }).sort((a,b)=>Math.abs(a.x-anchor.x)-Math.abs(b.x-anchor.x))[0];
    if(!other)continue;
    const x=Math.max(0,other.x-other.h*.17),y=Math.max(0,other.y-other.h*.15);
    const x2=Math.min(image.width,other.x+other.w+other.h*.7),y2=Math.min(image.height,other.y+other.h*1.20);
    if(x2-x<20||y2-y<10)continue;
    const cut=canvasFrom(image,image.width,image.height,x,y,x2-x,y2-y);
    return enhance(cut,1500,4);
  }
  return null;
}
async function scanOCR(canvas,source='photo'){
  const w=await getOCR();let out=[],raw='',targeted=false;
  // Each OCR pass independently extracts both printed kg and lb. A second
  // pass can recover the other unit even when the first found one.
  const attempts=source==='live'?[
    {mode:6,image:()=>enhance(region(canvas,.025,.26,.95,.48),1250,1.5)},
    {mode:6,image:()=>enhance(canvas,1650,1.5)},
    {mode:11,image:()=>enhance(canvas,2400,2.3)},
    {mode:11,image:()=>scaleColor(canvas,2400,2.3)},
    {mode:6,image:()=>enhance(region(canvas,.06,.12,.88,.52),1900,2)}
  ]:[
    {mode:6,image:()=>enhance(canvas,2000,2)},
    {mode:6,image:()=>enhance(region(canvas,.06,.24,.88,.48),2200,2)},
    {mode:11,image:()=>enhance(canvas,2600,2)},
    {mode:6,image:()=>enhance(region(canvas,.025,.48,.95,.48),2200,2)}
  ];
  try{
    for(const [i,attempt] of attempts.entries()){
      const image=attempt.image();const r=await recognizeRaster(w,image,attempt.mode);
      const d=r.data||{};raw+=(raw?'\n——\n':'')+(d.text||'');
      const found=P.parseOCR(d.text,d.tsv,d.confidence);
      for(const f of found){const prior=out.find(x=>x.g===f.g&&x.unit===f.unit);if(prior){prior.confidence=Math.max(prior.confidence,f.confidence);prior.votes=(prior.votes||1)+1}else out.push({...f,votes:1})}
      let hasKg=out.some(x=>x.unit==='kg'),hasLb=out.some(x=>x.unit==='lb');
      if(hasKg&&hasLb&&out.some(k=>k.unit==='kg'&&out.some(l=>l.unit==='lb'&&P.agrees(k,l))))break;
      // An adjacent decimal that lost its unit in full-frame OCR is not a
      // weight yet. Re-read its actual glyphs in a small high-resolution
      // crop; never infer the unit or amount just from the expected value.
      if(!targeted&&(hasKg!==hasLb)){
        const unit=hasKg?'kg':'lb',crop=companionCrop(image,d.tsv,unit);
        if(crop){
          targeted=true;const opposite=unit==='kg'?'lb':'kg',candidates=[];
          for(const mode of [7,8]){
            const rr=await recognizeRaster(w,crop,mode,12000,'0123456789.,kKgGlLbBiIsS ');
            const dd=rr.data||{};raw+='\n——\n'+(dd.text||'');candidates.push(...P.parseOCR(dd.text,dd.tsv,dd.confidence).filter(x=>x.unit===opposite));
            if(candidates.some(x=>out.some(o=>o.unit===unit&&P.agrees(o,x))))break;
          }
          const matching=candidates.filter(x=>out.some(o=>o.unit===unit&&P.agrees(o,x)));
          const selected=matching.length?matching:candidates.filter(x=>x.confidence>=55);
          for(const f of selected){if(!out.some(x=>x.unit===f.unit&&x.g===f.g))out.push({...f,votes:1})}
          hasKg=out.some(x=>x.unit==='kg');hasLb=out.some(x=>x.unit==='lb');
          if(hasKg&&hasLb&&out.some(k=>k.unit==='kg'&&out.some(l=>l.unit==='lb'&&P.agrees(k,l))))break;
        }
      }
      // Do not wait for all heavyweight variants when a domestic kg-only
      // label has already been read in two different image regions.
      const hasDecimalKg=out.some(x=>x.unit==='kg'&&x.precision>0);
      if(i>=1&&hasDecimalKg&&!/(?:\blbs?\b|pounds?|파운드|net\s*weight)/i.test(raw))break;
      if(i>=2&&(hasDecimalKg||hasLb))break;
    }
    return {out,raw};
  }catch(e){resetOCR(w);if(out.length)return {out,raw,error:String(e.message||e)};throw e}
}
async function process(canvas,source,sample=null){
  if(busy||hold)return;const token=epoch;busy=true;clearResult();updateControls();
  status('화면 고정 · 바코드 / kg / lb 동시 인식 중…');
  let decoded={codes:[],errors:[]};let ocr={out:[],raw:''},errors=[];
  try{
    if(source==='live'&&camera){frozenSample=sample||frameSample();freezePreview(canvas);}
    // Barcode and OCR run concurrently on the same frozen frame; OCR extracts both kg and lb together.
    const [barResult,ocrResult]=await Promise.allSettled([decode(canvas),scanOCR(canvas,source)]);
    if(token!==epoch)return;
    if(barResult.status==='fulfilled'){decoded=barResult.value;errors.push(...decoded.errors)}
    else errors.push('바코드 인식 오류');
    if(ocrResult.status==='fulfilled'){ocr=ocrResult.value;if(ocr.error)errors.push(ocr.error)}
    else errors.push(String(ocrResult.reason?.message||'문자 인식 엔진 오류').slice(0,150));
    let d=P.reconcile(decoded.codes,ocr.out,uniqueSet());
    if(d.kind==='auto'){
      if(add(d.g,'바코드+문자',d.unique,d.raw)){showResult(d,ocr.raw);if(source==='live'&&camera)registeredNext(d.g);else status(num(d.g)+'kg 자동 등록 완료')}
    }else if(d.kind==='duplicate'){if(source==='live'&&camera)registeredNext(null,true);else status(d.reason)}
    else if(d.kind==='review'||d.kind==='conflict'){
      hold=true;showResult(d,ocr.raw);status(d.reason+(errors.length?' · '+errors.join(' · '):''),d.kind==='conflict'||!!d.warning);
    }else{
      if(source==='photo'||(errors.length&&ocrResult.status==='rejected')){hold=true;showResult(d,ocr.raw)}
      else if(camera){gate.resetStability();bestCapture=null;resumePreview();lastGateState='';}
      status(errors.length?errors.join(' · ')+' · 라벨 중량을 가까이 비춰 주세요.':'중량 숫자와 kg 또는 lb를 가운데 크게 비춰 주세요.',errors.length>0);
    }
  }catch(e){if(token===epoch){hold=false;gate.resetStability();bestCapture=null;status('인식 중 오류가 발생했습니다. 다시 시도하거나 사진을 선택하세요.',true)}}
  finally{busy=false;updateControls();if(token===epoch){if(camera&&!hold)resumePreview();schedule(300)}}
}
$('diagnoseBtn').onclick=async()=>{
  if(busy||camera)return;busy=true;updateControls();clearResult();status('인식 엔진을 점검하는 중…');
  let w;
  try{
    // A tiny single-line image checks the actual recognition path, not a
    // hard-coded answer or a heavyweight full-frame scan.
    const c=document.createElement('canvas');c.width=950;c.height=130;const ctx=c.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';ctx.font='bold 48px Arial';ctx.fillText('NET WEIGHT 22.65 kg 49.93 lb',15,84);
    const start=performance.now();w=await getOCR();
    const {data:d}=await recognizeRaster(w,c,7,25000);
    const got=P.parseOCR(d.text,d.tsv,d.confidence),ok=got.some(x=>x.unit==='kg'&&x.g===22650)&&got.some(x=>x.unit==='lb'&&x.g===22648);
    status(ok?'문자 인식 점검 성공 · 22.65 kg / 49.93 lb ('+ocrMode+' 엔진, '+((performance.now()-start)/1000).toFixed(1)+'초) · 기록에 추가되지 않았습니다.':'문자 인식 점검 실패 · '+(d.text.trim().slice(0,120)||'중량 미인식'),!ok);
  }catch(e){if(w)resetOCR(w);status('문자 인식 점검 실패 · '+String(e.message||e),true)}
  finally{busy=false;updateControls()}
};
function stopCamera(message='카메라를 종료했습니다.'){
  epoch++;clearTimeout(timer);gate.reset();bestCapture=null;frozenSample=null;registeredMessage='';lastGateState='';$('freezeBadge').hidden=true;$('stage').classList.remove('frozen');originalPhoto=null;endCrop();if(camera){camera.getTracks().forEach(t=>t.stop());camera=null}
  $video.srcObject=null;$video.hidden=true;$preview.hidden=true;$('guide').hidden=true;$('cameraEmpty').hidden=false;
  $('torchBtn').hidden=true;torch=false;hold=false;clearResult();status(message);updateControls();
}
$('cameraBtn').onclick=async()=>{
  unlockSound();
  if(camera){stopCamera();return}
  if(busy){status('이전 인식이 끝난 뒤 다시 시작하세요.');return}
  if(!navigator.mediaDevices?.getUserMedia){status('카메라 사용이 지원되지 않습니다. 크롬 또는 삼성인터넷에서 열거나 사진을 선택하세요.',true);return}
  originalPhoto=null;endCrop();gate.reset();bestCapture=null;frozenSample=null;registeredMessage='';lastGateState='';const token=++epoch;clearResult();hold=false;status('카메라를 연결하는 중…');$('cameraBtn').disabled=true;getOCR().catch(()=>{});getZXing().catch(()=>{});
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}}});
    if(token!==epoch){stream.getTracks().forEach(t=>t.stop());return}
    camera=stream;$video.srcObject=stream;$video.hidden=false;$preview.hidden=true;$('guide').hidden=false;$('cameraEmpty').hidden=true;
    await $video.play();if(token!==epoch)return;
    let cap={};try{cap=camera.getVideoTracks()[0].getCapabilities?.()||{}}catch(e){}$('torchBtn').hidden=!cap.torch;
    if(cap.focusMode?.includes('continuous'))try{await camera.getVideoTracks()[0].applyConstraints({advanced:[{focusMode:'continuous'}]})}catch(e){}
    status('중량과 kg를 가운데 맞추고 잠시 멈춰 주세요.');schedule(500);
  }catch(e){stopCamera();status('카메라를 열 수 없습니다. 카메라 권한을 확인하거나 사진을 선택하세요.',true)}
  finally{$('cameraBtn').disabled=false;updateControls()}
};
$('torchBtn').onclick=async()=>{if(!camera)return;try{await camera.getVideoTracks()[0].applyConstraints({advanced:[{torch:!torch}]});torch=!torch;$('torchBtn').textContent=torch?'조명 끄기':'조명 켜기'}catch(e){status('이 기기에서는 조명 조절을 지원하지 않습니다.',true)}};
$('captureBtn').onclick=()=>{if(!camera||busy||hold)return;clearTimeout(timer);const sample=frameSample(),c=capture();gate.resetStability();bestCapture=null;if(c)process(c,'live',sample)};
$('auto').onchange=()=>{clearTimeout(timer);gate.resetStability();bestCapture=null;if($('auto').checked)schedule(100)};
$('photo').onchange=async()=>{
  unlockSound();const file=$('photo').files?.[0];$('photo').value='';if(!file||busy)return;
  if(camera)stopCamera();else{epoch++;clearResult();hold=false}
  const token=epoch;const url=URL.createObjectURL(file);status('사진을 불러오는 중…');
  try{
    const img=new Image();await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url});if(token!==epoch)return;
    const c=canvasFrom(img,img.naturalWidth,img.naturalHeight);originalPhoto=c;paint(c);updateControls();await process(c,'photo');
  }catch(e){status('사진을 열지 못했습니다. JPG 또는 PNG 사진을 선택하세요.',true)}finally{URL.revokeObjectURL(url)}
};
function endCrop(){cropping=false;cropStart=null;$('cropRect').hidden=true;$('stage').classList.remove('cropping');$('cropBtn').textContent='사진에서 라벨 선택'}
function cropPoint(e){
  const r=$preview.getBoundingClientRect(),scale=Math.min(r.width/$preview.width,r.height/$preview.height);
  const x0=r.left+(r.width-$preview.width*scale)/2,y0=r.top+(r.height-$preview.height*scale)/2;
  return{x:Math.min($preview.width,Math.max(0,(e.clientX-x0)/scale)),y:Math.min($preview.height,Math.max(0,(e.clientY-y0)/scale)),scale,x0:x0-r.left,y0:y0-r.top};
}
$('cropBtn').onclick=()=>{
  if(!originalPhoto||busy)return;
  if(cropping){endCrop();status('라벨 선택을 취소했습니다.');return}
  clearResult();paint(originalPhoto);hold=true;cropping=true;$('stage').classList.add('cropping');$('cropBtn').textContent='라벨 선택 취소';
  status('사진에서 라벨 전체를 손가락으로 드래그해 둘러싸세요.');
};
$preview.addEventListener('pointerdown',e=>{if(!cropping)return;e.preventDefault();cropStart=cropPoint(e);$preview.setPointerCapture?.(e.pointerId)});
$preview.addEventListener('pointermove',e=>{
  if(!cropping||!cropStart)return;e.preventDefault();const p=cropPoint(e),r=$('cropRect');r.hidden=false;
  Object.assign(r.style,{left:Math.min(p.x,cropStart.x)*p.scale+p.x0+'px',top:Math.min(p.y,cropStart.y)*p.scale+p.y0+'px',width:Math.abs(p.x-cropStart.x)*p.scale+'px',height:Math.abs(p.y-cropStart.y)*p.scale+'px'});
});
$preview.addEventListener('pointercancel',()=>{cropStart=null;$('cropRect').hidden=true});
$preview.addEventListener('pointerup',e=>{
  if(!cropping||!cropStart)return;e.preventDefault();const p=cropPoint(e),x=Math.min(p.x,cropStart.x),y=Math.min(p.y,cropStart.y),w=Math.abs(p.x-cropStart.x),h=Math.abs(p.y-cropStart.y);
  cropStart=null;$('cropRect').hidden=true;
  if(w<60||h<40){status('라벨 전체가 포함되도록 더 넓게 선택해 주세요.',true);return}
  const c=canvasFrom(originalPhoto,originalPhoto.width,originalPhoto.height,x,y,w,h);endCrop();hold=false;clearResult();paint(c);process(c,'photo');
});
$('wholeBtn').onclick=()=>{if(!originalPhoto||busy)return;endCrop();hold=false;clearResult();paint(originalPhoto);process(originalPhoto,'photo')};
$('reset').onclick=()=>{if(!confirm('현재 집계만 초기화할까요? 저장 내역은 유지됩니다.'))return;stopCamera();data={name:'',initial:'',unit:'kg',boxes:[]};$('job').value='';$('initial').value='';$('unit').value='kg';persist(DRAFT,data);render();status('화면을 초기화했습니다.')};
$('save').onclick=()=>{
  if(!data.boxes.length)return;if(!confirm('현재 '+data.boxes.length+'박스 · '+num(total())+'kg을 저장할까요?'))return;
  stopCamera();sync();const rec={...data,boxes:data.boxes.slice(),at:Date.now(),sum:total()};
  const next=[rec,...history];if(!persist(HISTORY,next))return;history=next;
  // Keep work name and remaining quantity for next use, but never touch existing calculator's storage.
  const base=initial(),remain=base===null?null:base-rec.sum;
  data={name:data.name,initial:remain===null||remain<0?'':String(remain/1000),unit:'kg',boxes:[]};
  $('initial').value=data.initial;$('unit').value='kg';persist(DRAFT,data);render();status('집계 저장 완료 · 다음 작업을 시작할 수 있습니다.');
};
function renderSaved(){
  const root=$('savedList');root.replaceChildren();
  if(!history.length)root.append(textEl('p','저장 내역이 없습니다.','muted'));
  for(const rec of history){const row=textEl('div','','savedRow');row.append(textEl('h3',rec.name||'작업'),textEl('p',new Date(rec.at).toLocaleString('ko-KR')),textEl('p',rec.boxes.length+'개 · '+num(rec.sum)+' kg'));const csv=textEl('button','CSV 내보내기');csv.type='button';csv.onclick=()=>exportCSV(rec);row.append(csv);root.append(row)}
}
function exportCSV(rec){
  const q=x=>'"'+String(x??'').replace(/"/g,'""')+'"';
  const rows=[['작업명','번호','중량(kg)','인식방식','시간','바코드'],...rec.boxes.map((b,i)=>[rec.name,i+1,b.g/1000,b.source,new Date(b.at).toISOString(),(b.raw||[]).join(' / ')])];
  const blob=new Blob(['\ufeff'+rows.map(r=>r.map(q).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='카메라중량_'+new Date(rec.at).toISOString().slice(0,10)+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('historyOpen').onclick=()=>{renderSaved();$('historyDialog').showModal()};$('historyClose').onclick=()=>$('historyDialog').close();
document.addEventListener('visibilitychange',()=>{if(document.hidden&&camera)stopCamera('화면이 바뀌어 카메라를 종료했습니다.')});
window.addEventListener('pagehide',()=>{if(camera)camera.getTracks().forEach(t=>t.stop());epoch++;clearTimeout(timer)});
render();updateControls();
// Recognition engines are prepared only when the user starts a scan.
// Opening the calculator never triggers a multi-megabyte engine download.
})();
