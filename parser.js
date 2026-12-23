/* 소분 음성 중량계산기 — 한국어 중량 발화 파서
   브라우저와 테스트 페이지 양쪽에서 쓰는 순수 함수 모음. */
(function (global) {
  'use strict';

  var DIGIT = { '영': 0, '공': 0, '일': 1, '이': 2, '삼': 3, '사': 4, '오': 5, '육': 6, '칠': 7, '팔': 8, '구': 9 };
  var SMALL = { '십': 10, '백': 100, '천': 1000 };
  var KOR_NUM = /^[영공일이삼사오육칠팔구십백천만]+$/;
  var KG_WORD = /^(kg|kgs|킬로|키로|킬로그램|키로그램|킬로그람|케이지|킬로가|키로가|킬로야|키로야)$/;
  var G_WORD = /^(g|그램|그람|그램이|그람이)$/;
  var LB_WORD = /^(lb|lbs|파운드|파운드가|파운드야|파운드요|파운드로|폰드|pound|pounds)$/;

  /* ---- 파운드 → kg (1 lb = 0.45359237 kg, 둘째 자리 반올림) ---- */
  var LB_TO_KG = 0.45359237;
  function lbToKg(lb) {
    var v = Number(lb) * LB_TO_KG;
    if (!isFinite(v)) return null;
    return Math.round(v * 100) / 100;
  }

  /* 후보가 하나뿐일 때 두 번째 후보: 끝자리 .6 → .5, .5 → .6, 그 외 +0.1 lb */
  function poundNeighbor(lb) {
    var t = Math.round(Number(lb) * 10);
    if (!isFinite(t)) return null;
    var d = ((t % 10) + 10) % 10;
    if (d === 6) return (t - 1) / 10;
    return (t + 1) / 10;
  }

  /* ---- 한글 수사 → 수 ---- */
  function koreanToNumber(s) {
    if (!s) return null;
    var hasUnit = /[십백천만]/.test(s);
    if (!hasUnit) {
      var out = '';
      for (var i = 0; i < s.length; i++) {
        var d = DIGIT[s[i]];
        if (d === undefined) return null;
        out += d;
      }
      return out === '' ? null : Number(out);
    }
    var total = 0, section = 0, cur = 0, hasDigit = false;
    for (var j = 0; j < s.length; j++) {
      var ch = s[j];
      if (DIGIT[ch] !== undefined) { cur = DIGIT[ch]; hasDigit = true; }
      else if (SMALL[ch]) { section += (cur || 1) * SMALL[ch]; cur = 0; }
      else if (ch === '만') { total += (section + cur || 1) * 10000; section = 0; cur = 0; }
      else return null;
    }
    if (!hasDigit && !section && !total && !cur) return null;
    return total + section + cur;
  }

  /* ---- 발화 정규화 ---- */
  var UNIT_ALT = '(?:킬로그램|키로그램|킬로그람|키로그람|킬로|키로|케이지|kg|파운드|pounds|pound|lbs|lb|그램|그람|g)';

  function normalize(raw) {
    var t = String(raw == null ? '' : raw).toLowerCase();
    // 전각 숫자
    t = t.replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); });
    t = t.replace(/[·・]/g, ' ');
    t = t.replace(/(\d)\s*[,，]\s*(\d)/g, '$1.$2'); // 25,4 → 25.4
    t = t.replace(/[,，]/g, ' ');
    // 소수점 말버전
    t = t.replace(/소수점/g, ' . ').replace(/[점쩜]/g, ' . ');
    // 붙여 말한 숫자+단위 분리: "25키로", "24.85킬로", "400그램", "이십오키로사백"
    t = t.replace(new RegExp('((?:\\d+\\.\\d+)|(?:\\d+))\\s*(' + UNIT_ALT + ')', 'g'), '$1 $2');
    t = t.replace(new RegExp('([영공일이삼사오육칠팔구십백천만]+)\\s*(' + UNIT_ALT + ')', 'g'), '$1 $2');
    t = t.replace(new RegExp('(' + UNIT_ALT + ')\\s*((?:\\d+\\.\\d+)|(?:\\d+))', 'g'), '$1 $2');
    t = t.replace(new RegExp('(' + UNIT_ALT + ')\\s*([영공일이삼사오육칠팔구십백천만]+)', 'g'), '$1 $2');
    // 남은 기호 제거(마침표는 숫자에 쓰이므로 유지)
    t = t.replace(/[^0-9a-z가-힣.\s]/g, ' ');
    return t;
  }

  /* ---- 토큰 분류 ---- */
  function classify(raw) {
    var text = normalize(raw);
    var parts = text.split(/\s+/);
    var items = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p) continue;
      if (p === '.') { items.push({ t: 'dot' }); continue; }
      if (/^\d+\.\d+$/.test(p)) { items.push({ t: 'num', v: parseFloat(p), dec: true }); continue; }
      if (/^\d+\.$/.test(p)) { items.push({ t: 'num', v: parseFloat(p), dec: false }); continue; }
      if (/^\.\d+$/.test(p)) { items.push({ t: 'dot' }); items.push({ t: 'num', v: parseFloat(p.slice(1)), dec: false }); continue; }
      if (/^\d+$/.test(p)) { items.push({ t: 'num', v: parseInt(p, 10), dec: false }); continue; }
      if (KOR_NUM.test(p)) {
        var n = koreanToNumber(p);
        if (n !== null && isFinite(n)) items.push({ t: 'num', v: n, dec: false });
        continue;
      }
      if (KG_WORD.test(p)) { items.push({ t: 'kg' }); continue; }
      if (G_WORD.test(p)) { items.push({ t: 'g' }); continue; }
      if (LB_WORD.test(p)) { items.push({ t: 'lb' }); continue; }
      // 낱말에 붙은 수사(예: "삼겹살이십오") — 단위(십/백/천)가 든 꼬리만 인정
      var tail = p.match(/([영공일이삼사오육칠팔구십백천만]{2,})$/);
      if (tail && /[십백천만]/.test(tail[1])) {
        var tn = koreanToNumber(tail[1]);
        if (tn !== null && isFinite(tn)) { items.push({ t: 'num', v: tn, dec: false }); continue; }
      }
      // 그 외 단어는 무시 (잡음/추임새)
    }
    return { items: items, wordCount: parts.length };
  }

  /* ---- "25 . 4" 같은 조각 합치기 ---- */
  function mergeDecimals(items) {
    var seq = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var prev = seq[seq.length - 1];
      if (it.t === 'dot' && items[i + 1] && items[i + 1].t === 'num' && !items[i + 1].dec) {
        var frac = items[i + 1].v;
        if (prev && prev.t === 'num') {
          seq.pop();
          seq.push({ t: 'num', v: Number(String(prev.v) + '.' + String(frac)), dec: true });
        } else {
          seq.push({ t: 'num', v: frac / 1000, dec: true }); // ".4" 단독 → 0.4kg
        }
        i += 1;
        continue;
      }
      if (it.t === 'num' && prev && prev.t === 'num') {
        // 숫자 두 개가 붙어 있으면 뒤엣것 유지(노이즈 방지)
        seq.push(it);
        continue;
      }
      seq.push(it);
    }
    return seq;
  }

  /* ---- 단위 뒤 잔여 숫자 → kg ---- */
  function tailToKg(tail, hasGramWord) {
    if (!tail) return 0;
    if (tail.dec) return tail.v;
    if (hasGramWord) return tail.v / 1000;
    if (tail.v < 10) return tail.v / 10;   // "25키로 4" → 0.4
    return tail.v / 1000;                  // "25키로 400" → 0.4
  }

  function round3(v) { return Math.round(v * 1000) / 1000; }

  /* ---- 명령어 ---- */
  function detectCommand(raw) {
    var t = String(raw == null ? '' : raw).replace(/\s+/g, '');
    if (!t) return null;
    if (/(일시정지|정지|멈춰|멈춤|스톱|잠깐|중지|그만)/.test(t)) return { kind: 'pause' };
    if (/(직전취소|방금취소|마지막취소|취소|지워|지우|삭제|빼줘|빼)/.test(t)) return { kind: 'undo' };
    if (/^(시작|재개|계속|다시시작|다시)$/.test(t)) return { kind: 'resume' };
    return null;
  }

  /* ---- 본 파서 ---- */
  function parse(raw) {
    var cmd = detectCommand(raw);
    if (cmd) return cmd;

    var c = classify(raw);
    var items = c.items;
    var seq = mergeDecimals(items);
    var nums = seq.filter(function (x) { return x.t === 'num'; });
    var kgIdx = -1, gIdx = -1, lbIdx = -1;
    for (var i = 0; i < seq.length; i++) {
      if (seq[i].t === 'kg' && kgIdx < 0) kgIdx = i;
      if (seq[i].t === 'g' && gIdx < 0) gIdx = i;
      if (seq[i].t === 'lb' && lbIdx < 0) lbIdx = i;
    }

    /* 파운드: 가장 가까운 숫자를 lb로 보고 kg으로 환산해 돌려준다 */
    if (lbIdx >= 0 && kgIdx < 0) {
      var lbNum = null;
      for (var p1 = lbIdx - 1; p1 >= 0; p1--) { if (seq[p1].t === 'num') { lbNum = seq[p1]; break; } }
      if (!lbNum) {
        for (var p2 = lbIdx + 1; p2 < seq.length; p2++) { if (seq[p2].t === 'num') { lbNum = seq[p2]; break; } }
      }
      if (lbNum && isFinite(lbNum.v) && lbNum.v > 0) {
        var lbRounded = Math.round(lbNum.v * 100) / 100;
        return { kind: 'pound', lb: lbRounded, value: lbToKg(lbRounded) };
      }
      return { kind: 'none' };
    }

    var value = null;

    if (kgIdx >= 0) {
      var intPart = null, tail = null, gramWord = false;
      for (var a = kgIdx - 1; a >= 0; a--) { if (seq[a].t === 'num') { intPart = seq[a]; break; } }
      for (var b = kgIdx + 1; b < seq.length; b++) {
        if (seq[b].t === 'g') gramWord = true;
        if (seq[b].t === 'num' && tail === null) tail = seq[b];
      }
      if (intPart) {
        value = intPart.dec ? intPart.v : intPart.v + tailToKg(tail, gramWord);
      } else if (tail) {
        value = tailToKg(tail, true);
      }
    } else if (gIdx >= 0 && nums.length) {
      var before = null;
      for (var k = gIdx - 1; k >= 0; k--) { if (seq[k].t === 'num') { before = seq[k]; break; } }
      if (before) value = before.dec ? before.v : before.v / 1000;
    } else if (nums.length === 1) {
      value = nums[0].v;
    } else if (nums.length > 1) {
      var decs = nums.filter(function (x) { return x.dec; });
      if (decs.length === 1) value = decs[0].v;
      else value = null; // 숫자가 여럿인데 단위도 소수점도 없으면 애매 → 버림
    }

    // 잡담 방어: 단위도 소수점도 없이 길게 말한 경우 숫자 하나만 보고 더하지 않음
    if (value !== null && !(kgIdx >= 0 || gIdx >= 0)) {
      var hasDec = nums.some(function (x) { return x.dec; });
      if (!hasDec && c.wordCount > 4) value = null;
    }

    if (value === null || !isFinite(value)) return { kind: 'none' };
    return { kind: 'weight', value: round3(value) };
  }

  /* 음성 자동등록 전용: 잡담에서 숫자만 떼어 내거나, 잘린 소수점/여러 숫자를
     임의로 해석하지 않는다. 수동 입력용 parse()의 동작은 그대로 유지한다. */
  function parseVoice(raw) {
    var source = String(raw == null ? '' : raw).trim();
    var command = source.replace(/\s+/g, '').replace(/[.!?。！？]+$/, '');
    if (/^(일시정지|정지|멈춰|멈춤|스톱|잠깐|중지|그만|직전취소|방금취소|마지막취소|취소|지워|지우|삭제|빼줘|빼|시작|재개|계속|다시시작|다시)$/.test(command)) {
      return detectCommand(command);
    }
    // 부호, 문자 연결, 기호 등이 제거되어 우연히 숫자가 되는 경우도 방지.
    if (/[^0-9０-９a-zA-Z가-힣.·・,，\s!?。！？]/.test(source)) return { kind: 'none' };
    var t = normalize(source.replace(/[!?。！？]+$/, '')).trim();
    var integer = '(?:[0-9]+|[영공일이삼사오육칠팔구십백천만]+)';
    var number = integer + '(?:\\s*\\.\\s*' + integer + ')?';
    var kg = '(?:킬로그램|키로그램|킬로그람|키로그람|킬로|키로|케이지|kgs?|킬로가|키로가|킬로야|키로야)';
    var gram = '(?:그램|그람|그램이|그람이|g)';
    var lb = '(?:파운드|파운드가|파운드야|파운드요|파운드로|폰드|pounds?|lbs?)';
    var single = new RegExp('^' + number + '(?:\\s*(?:' + kg + '|' + gram + '|' + lb + '))?$');
    var compound = new RegExp('^' + integer + '\\s*' + kg + '\\s*' + integer + '(?:\\s*' + gram + ')?$');
    if (!single.test(t) && !compound.test(t)) return { kind: 'none' };
    return parse(source);
  }

  function validWeight(v) {
    return typeof v === 'number' && isFinite(v) && v > 0 && v <= 500;
  }

  var api = {
    parse: parse,
    parseVoice: parseVoice,
    koreanToNumber: koreanToNumber,
    normalize: normalize,
    validWeight: validWeight,
    round3: round3,
    lbToKg: lbToKg,
    poundNeighbor: poundNeighbor,
    LB_TO_KG: LB_TO_KG
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.SobunParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
