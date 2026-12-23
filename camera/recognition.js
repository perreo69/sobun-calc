/* Independent camera calculator — weight validation, GS1 and OCR reconciliation. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CameraWeights=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const MAX_G=500000, GS='\x1d';
const grams = value => { const n=Number(value);return Number.isFinite(n)&&n>=0.001&&n<=500?Math.round(n*1000):null; };
const key = s=>String(s??'').trim().replace(/^\][A-Za-z]\d/,'');
function gtinValid(s){if(!/^\d{14}$/.test(s))return false;let sum=0;for(let i=0;i<13;i++)sum+=Number(s[i])*(i%2===0?3:1);return (10-sum%10)%10===Number(s[13]);}
function parseGs1(raw){
  const code=key(raw), fields={}; if(!code)return null;
  if(code.startsWith('(')){
    let m;const re=/\((\d{2,4})\)([^()\x1d]+)/g;let end=0;
    while((m=re.exec(code))){if(m.index!==end||fields[m[1]]!==undefined)return null;fields[m[1]]=m[2].trim();end=re.lastIndex;}
    if(end!==code.length)return null;
  }else{
    let p=0;
    while(p<code.length){
      if(code[p]===GS){p++;continue}
      const four=code.slice(p,p+4),two=code.slice(p,p+2);let ai,len;
      if(/^310[0-5]$/.test(four)){ai=four;len=6}
      else if(['00','01','02','11','12','13','15','16','17'].includes(two)){ai=two;len=two==='00'?18:['01','02'].includes(two)?14:6;}
      else if(['10','21'].includes(two)){ai=two;len=null;}
      else return null;
      if(fields[ai]!==undefined)return null;
      p+=ai.length;
      if(len===null){const e=code.indexOf(GS,p);const until=e<0?code.length:e;fields[ai]=code.slice(p,until);p=until}
      else{fields[ai]=code.slice(p,p+len);if(fields[ai].length!==len||!/^[0-9]+$/.test(fields[ai]))return null;p+=len}
    }
  }
  const gtin=fields['01']||fields['02'];if(!gtinValid(gtin||''))return null;
  for(const [ai,v] of Object.entries(fields)){
    if(/^310[0-5]$/.test(ai)&&!/^\d{6}$/.test(v))return null;
    if(['00'].includes(ai)&&!/^\d{18}$/.test(v))return null;
    if(['11','12','13','15','16','17'].includes(ai)&&!/^\d{6}$/.test(v))return null;
    if(['10','21'].includes(ai)&&(!v||v.length>20||!/^[!-~]+$/.test(v)))return null;
  }
  const ws=Object.keys(fields).filter(x=>/^310[0-5]$/.test(x));if(ws.length!==1)return null;
  const g=grams(Number(fields[ws[0]])/10**Number(ws[0][3]));
  if(g===null)return null;
  const serial=fields['21']||'';
  return {g,gtin,serial,unique:serial?'gs1:'+gtin+':'+serial:null,raw:code};
}
function num(s){const clean=String(s).trim().replace(/\s+/g,'').replace(',','.');if(!/^\d{1,3}(?:\.\d{1,3})?$/.test(clean))return null;return grams(clean);}
function parseOCR(text,tsv='',overall=0){
  const candidates=new Map();
  function add(g,conf=0){if(g===null)return;candidates.set(g,Math.max(candidates.get(g)||0,Number(conf)||0))}
  // Only numbers explicitly attached to kg or a weight label. Never use arbitrary numbers.
  const x=String(text||'').normalize('NFKC');
  const amount='(\\d{1,3}(?:[ \\t]*[.,][ \\t]*\\d{1,3})?)';
  const re=new RegExp('(?<![0-9.,+\\-])'+amount+'[ \\t]*(?:kg|킬로그램|킬로|키로)(?![a-z])','gi');
  for(const m of x.matchAll(re))add(num(m[1]),overall);
  // Sparse OCR often splits “9.4” and “Kg” as separate lines even on the same row.
  const words=String(tsv||'').split(/\r?\n/).slice(1).map(l=>{
    const a=l.split('\t');return{level:a[0],line:a.slice(1,5).join(':'),x:+a[6],y:+a[7],w:+a[8],h:+a[9],conf:+a[10],s:a.slice(11).join('\t').trim().normalize('NFKC')}
  }).filter(w=>w.level==='5'&&w.s&&w.w>0&&w.h>0);
  const units=words.filter(w=>/^(?:kg|킬로그램|킬로|키로)[.,]?$/i.test(w.s));
  for(const unit of units){
    const nearby=words.filter(w=>{
      const gap=unit.x-(w.x+w.w);const cy=Math.abs((w.y+w.h/2)-(unit.y+unit.h/2));
      return w!==unit&&gap>=-Math.max(w.h,unit.h)*.25&&gap<=Math.max(35,Math.max(w.h,unit.h)*7)&&cy<=Math.max(w.h,unit.h)*.65&&num(w.s)!==null;
    }).sort((a,b)=>Math.abs(unit.x-a.x-a.w)-Math.abs(unit.x-b.x-b.w));
    if(nearby.length){
      const n=nearby[0];
      // Tesseract sometimes emits 6, '.', 4 as three words. Reconstruct the
      // decimal before considering the nearest integer, or 6.4 becomes 4.
      const before=words.filter(w=>w.line===n.line&&w.x<n.x)
        .sort((a,b)=>b.x-a.x);
      const close=(a,b)=>b.x-a.x-a.w>=-Math.max(a.h,b.h)*.25&&b.x-a.x-a.w<=Math.max(a.h,b.h)*1.25;
      const prev=before[0],first=before[1];let combined=null,confidence=Math.min(n.conf,unit.conf);
      if(/^\d{1,3}$/.test(n.s)&&prev&&close(prev,n)){
        if(/^[.,]$/.test(prev.s)&&first&&/^\d{1,3}$/.test(first.s)&&close(first,prev)){
          combined=num(first.s+prev.s+n.s);confidence=Math.min(confidence,prev.conf,first.conf);
        }else if(/^\d{1,3}[.,]$/.test(prev.s)){
          combined=num(prev.s+n.s);confidence=Math.min(confidence,prev.conf);
        }
      }
      add(combined??num(n.s),confidence);
    }
  }
  // OCR may split kg directly from a neighboring unit across new lines.
  // Only allow exact line-pair with decimals and an isolated kg token, for review (not automatic).
  for(const m of x.matchAll(/(?:^|\n)\s*(\d{1,3}[.,]\d{1,3})\s*\n\s*(?:kg|킬로그램|킬로|키로)(?:\s|$)/gi))add(num(m[1]),0);
  return [...candidates].map(([g,confidence])=>({g,confidence})).sort((a,b)=>b.confidence-a.confidence);
}
function reconcile(codes,ocr,recorded=new Set()){
  const raw=[...new Set((codes||[]).map(key).filter(Boolean))];
  const gs=raw.map(parseGs1).filter(Boolean);
  const groups=new Map();for(const g of gs)groups.set(g.unique||g.raw,g);
  const bars=[...groups.values()];
  const allWeights=[...new Set((ocr||[]).map(x=>x.g).filter(g=>Number.isInteger(g)&&g>0&&g<=MAX_G))];
  const bar=bars.length===1?bars[0]:null;
  const details={raw,bar,bars,ocr:allWeights};
  if(bars.length>1)return {...details,kind:'conflict',reason:'여러 박스의 바코드가 보입니다. 하나만 비춰 주세요.'};
  if(bar?.unique&&recorded.has(bar.unique))return {...details,kind:'duplicate',reason:'이미 등록된 박스입니다.'};
  if(allWeights.length>1)return {...details,kind:'conflict',reason:'여러 중량이 보입니다. 라벨 하나만 비춰 주세요.'};
  if(bar&&allWeights.length===1&&bar.g!==allWeights[0])return {...details,kind:'conflict',reason:'바코드와 라벨의 중량이 다릅니다. 재촬영해 주세요.'};
  if(bar&&allWeights.length===1&&bar.g===allWeights[0]&&bar.unique){
    // Auto only for exact two-source agreement + verified GS1 individual identity.
    return {...details,kind:'auto',g:bar.g,unique:bar.unique,reason:'바코드 · 문자 중량 일치'};
  }
  if(bar||allWeights.length===1){
    return {...details,kind:'review',g:bar?.g??allWeights[0],unique:bar?.unique??null,reason:bar?(allWeights.length?'박스 고유번호 미확인':'문자 중량 미확인'):'문자 중량 인식 · 바코드 중량 규격 미확인'};
  }
  return {...details,kind:'none',reason:'중량을 찾지 못했어요. 라벨을 크게 비춰 주세요.'};
}
return {grams,gtinValid,parseGs1,parseOCR,reconcile};
});
