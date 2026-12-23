/* Independent camera calculator — weight validation, GS1 and OCR reconciliation. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CameraWeights=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const MAX_G=500000, GS='\x1d', LB_G=453.59237;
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
      if(/^3[12]0[0-5]$/.test(four)){ai=four;len=6}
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
    if(/^3[12]0[0-5]$/.test(ai)&&!/^\d{6}$/.test(v))return null;
    if(['00'].includes(ai)&&!/^\d{18}$/.test(v))return null;
    if(['11','12','13','15','16','17'].includes(ai)&&!/^\d{6}$/.test(v))return null;
    if(['10','21'].includes(ai)&&(!v||v.length>20||!/^[!-~]+$/.test(v)))return null;
  }
  const ws=Object.keys(fields).filter(x=>/^3[12]0[0-5]$/.test(x));
  if(!ws.length||ws.length>2||new Set(ws.map(x=>x.slice(0,3))).size!==ws.length)return null;
  const weights=ws.map(ai=>weight(Number(fields[ai])/10**Number(ai[3]),ai.startsWith('310')?'kg':'lb',+ai[3],100)).filter(Boolean);
  if(weights.length!==ws.length||weights.length===2&&!agrees(weights[0],weights[1]))return null;
  const selected=weights.find(w=>w.unit==='kg')||weights[0];
  const serial=fields['21']||'';
  return {...selected,weights,gtin,serial,unique:serial?'gs1:'+gtin+':'+serial:null,raw:code};
}
function weight(value,unit,precision=3,confidence=0){
  const g=Math.round(value*(unit==='lb'?LB_G:1000));
  if(!Number.isFinite(value)||!Number.isInteger(g)||g<=0||g>MAX_G)return null;
  return {g,unit,value,precision,confidence:Number(confidence)||0};
}
function parseAmount(s,unit,conf=0){
  const clean=String(s).trim().replace(/\s+/g,'').replace(',','.');
  if(!/^\d{1,4}(?:\.\d{1,3})?$/.test(clean))return null;
  return weight(Number(clean),unit,(clean.split('.')[1]||'').length,conf);
}
const UNIT='(?:k[ \\t]*g|킬로그램|킬로|키로|l[ \\t]*bs?|pounds?|파운드|[1i][ \\t]*bs?)';
function unitType(s){const k=String(s).replace(/[\s.,_:;]+/g,'').toLowerCase();return /^(?:kg|킬로그램|킬로|키로)$/.test(k)?'kg':/^(?:lbs?|pounds?|파운드|[1i]bs?)$/.test(k)?'lb':null}
function addParsed(candidates,w){if(!w)return;const key=w.unit+':'+w.g,old=candidates.get(key);if(!old||w.confidence>old.confidence||w.precision>old.precision)candidates.set(key,w)}
function parseOCR(text,tsv='',overall=0){
  const candidates=new Map();
  const x=String(text||'').normalize('NFKC');
  const amount='(\\d{1,4}(?:[ \\t]*[.,][ \\t]*\\d{1,3})?)';
  const re=new RegExp('(?<![0-9.,+\\-])'+amount+'[ \\t]*('+UNIT+')(?![a-z0-9])','gi');
  for(const m of x.matchAll(re)){
    const unit=unitType(m[2]);if(!unit)continue;
    // OCR commonly reads the letter l in lb as 1 or I. Require a decimal
    // or explicit weight context for this weaker spelling.
    if(/^[1i]/i.test(m[2])&&!/[.,]/.test(m[1])&&!/\b(?:net\s*)?weight\b|중\s*량/i.test(x))continue;
    addParsed(candidates,parseAmount(m[1],unit,overall));
  }
  const words=String(tsv||'').split(/\r?\n/).slice(1).map(l=>{
    const a=l.split('\t');return {level:a[0],line:a.slice(1,5).join(':'),x:+a[6],y:+a[7],w:+a[8],h:+a[9],conf:+a[10],s:a.slice(11).join('\t').trim().normalize('NFKC')};
  }).filter(w=>w.level==='5'&&w.s&&w.w>0&&w.h>0);
  const units=words.map(w=>({...w,unit:unitType(w.s)})).filter(w=>w.unit);
  for(const unit of units){
    const nearby=words.filter(w=>{
      const gap=unit.x-(w.x+w.w),cy=Math.abs((w.y+w.h/2)-(unit.y+unit.h/2));
      return gap>=-Math.max(w.h,unit.h)*.25&&gap<=Math.max(35,Math.max(w.h,unit.h)*7)&&cy<=Math.max(w.h,unit.h)*.65&&parseAmount(w.s,unit.unit)!==null;
    }).sort((a,b)=>Math.abs(unit.x-a.x-a.w)-Math.abs(unit.x-b.x-b.w));
    if(nearby.length){
      const n=nearby[0],before=words.filter(w=>w.line===n.line&&w.x<n.x).sort((a,b)=>b.x-a.x);
      const close=(a,b)=>b.x-a.x-a.w>=-Math.max(a.h,b.h)*.25&&b.x-a.x-a.w<=Math.max(a.h,b.h)*1.25;
      const prev=before[0],first=before[1];let combined=n.s,confidence=Math.min(n.conf,unit.conf);
      if(/^\d{1,3}$/.test(n.s)&&prev&&close(prev,n)){
        if(/^[.,]$/.test(prev.s)&&first&&/^\d{1,4}$/.test(first.s)&&close(first,prev)){
          combined=first.s+prev.s+n.s;confidence=Math.min(confidence,prev.conf,first.conf);
        }else if(/^\d{1,4}[.,]$/.test(prev.s)){combined=prev.s+n.s;confidence=Math.min(confidence,prev.conf);}
      }
      if(/^[1i]/i.test(unit.s)&&!/[.,]/.test(combined)&&!/\b(?:net\s*)?weight\b|중\s*량/i.test(x))continue;
      addParsed(candidates,parseAmount(combined,unit.unit,confidence));
    }
  }
  const lines=new RegExp('(?:^|\\n)[ \\t]*(\\d{1,4}[.,]\\d{1,3})[ \\t]*\\n[ \\t]*('+UNIT+')(?:[ \\t]|$|\\n)','gi');
  for(const m of x.matchAll(lines))addParsed(candidates,parseAmount(m[1],unitType(m[2]),0));
  return [...candidates.values()].sort((a,b)=>b.confidence-a.confidence);
}
function agrees(a,b){
  if(!a||!b)return false;
  // Same unit must agree exactly. Cross-unit labels have print rounding:
  // use combined half-unit precision, capped at 20 g so missing decimal
  // digits cannot become a loose automatic match.
  if(a.unit===b.unit)return a.g===b.g;
  const error=w=>(w.unit==='lb'?LB_G:1000)*10**(-Math.max(0,w.precision??3))/2;
  return Math.abs(a.g-b.g)<=Math.min(20,Math.ceil(error(a)+error(b)+1));
}
function reconcile(codes,ocr,recorded=new Set()){
  const raw=[...new Set((codes||[]).map(key).filter(Boolean))];
  const gs=raw.map(parseGs1).filter(Boolean);
  const groups=new Map();for(const g of gs){
    const k=g.unique||g.raw,prior=groups.get(k);
    if(prior&&!agrees(prior,g))groups.set(k+':'+g.g,g);else groups.set(k,g);
  }
  const bars=[...groups.values()];
  const clean=(ocr||[]).filter(w=>Number.isInteger(w.g)&&w.g>0&&w.g<=MAX_G).map(w=>({...w,unit:w.unit==='lb'?'lb':'kg',precision:w.precision??3,value:w.value??w.g/1000}));
  const kg=[...new Map(clean.filter(x=>x.unit==='kg').map(w=>[w.g,w])).values()];
  const lb=[...new Map(clean.filter(x=>x.unit==='lb').map(w=>[w.g,w])).values()];
  const bar=bars.length===1?bars[0]:null;
  const details={raw,bar,bars,ocr:kg.map(w=>w.g),lb,kg};
  if(bars.length>1)return {...details,kind:'conflict',reason:'여러 박스의 바코드가 보입니다. 하나만 비춰 주세요.'};
  if(bar?.unique&&recorded.has(bar.unique))return {...details,kind:'duplicate',reason:'이미 등록된 박스입니다.'};
  if(kg.length>1||lb.length>1){
    // Repeated OCR passes can disagree about a decimal. A candidate that is
    // independently corroborated may be offered for explicit review only.
    const matches=kg.filter(k=>(bar&&agrees(bar,k))||lb.some(l=>agrees(k,l)));
    const matchedLb=lb.filter(l=>bar&&agrees(bar,l));
    if(matches.length===1||(!kg.length&&matchedLb.length===1)){
      const chosen=matches[0]||matchedLb[0];
      return {...details,kind:'review',g:chosen.g,unique:bar?.unique??null,source:chosen.unit,warning:true,reason:'여러 인식 값 중 일치하는 중량입니다. 실제 라벨을 확인하세요.'};
    }
    if(!bar&&!lb.length&&kg.length===2){
      const decimal=kg.find(k=>k.precision>0),integer=kg.find(k=>k.precision===0);
      if(decimal&&integer&&(decimal.confidence>=65||decimal.votes>=2)&&[10,100,1000].some(f=>decimal.g*f===integer.g)){
        return {...details,kind:'review',g:decimal.g,unique:null,source:'kg',warning:true,reason:'소수점 인식 불일치 · 라벨의 실제 숫자를 확인하세요.'};
      }
    }
    return {...details,kind:'conflict',reason:'여러 중량이 보입니다. 라벨 하나만 비춰 주세요.'};
  }
  const k=kg[0],l=lb[0];
  const textMatch=k&&l?agrees(k,l):true;
  const km=bar&&k&&agrees(bar,k),lm=bar&&l&&agrees(bar,l);
  const conflicting=(!textMatch)||(bar&&k&&!km)||(bar&&l&&!lm);
  const corroborated=bar&&(km||lm);
  // Printed metric weight is preferred. A verified metric barcode is next;
  // converted pounds are used only if neither metric source is available.
  const selected=k||((bar?.unit==='kg')?bar:null)||bar||l;
  if(conflicting){
    // If a uniquely identified barcode and one text unit agree, a mismatched
    // third reading needs review, never hands-free registration.
    if(corroborated){
      const chosen=km?k:bar;
      return {...details,kind:'review',g:chosen.g,unique:bar.unique,source:chosen.unit==='lb'?'lb':'kg',warning:true,reason:'중량 일부 불일치 · 일치하는 값 '+(chosen.g/1000).toFixed(3)+' kg을 실제 라벨과 확인하세요.'};
    }
    return {...details,kind:'conflict',reason:'바코드·kg·lb 중량이 일치하지 않습니다. 재촬영해 주세요.'};
  }
  if(corroborated&&bar.unique){
    return {...details,kind:'auto',g:selected.g,unique:bar.unique,source:selected.unit,reason:km&&lm?'바코드 · kg · lb 환산 일치':km?'바코드 · kg 일치':'바코드 · lb 환산 일치'};
  }
  if(selected){
    return {...details,kind:'review',g:selected.g,unique:bar?.unique??null,source:selected.unit,
      reason:k&&l?'kg · lb 환산 일치 · 등록 확인':bar?(k||l?'박스 고유번호 미확인':'바코드 중량 인식 · 등록 확인'):k?'kg 문자 인식 · 등록 확인':'lb를 kg으로 환산 · 등록 확인'};
  }
  return {...details,kind:'none',reason:'중량을 찾지 못했어요. kg 또는 lb 표기를 크게 비춰 주세요.'};
}
return {grams,gtinValid,parseGs1,parseOCR,reconcile,agrees,LB_G};
});
