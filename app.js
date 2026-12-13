/* 소분 음성 중량계산기 — 앱 로직 */
(function () {
  'use strict';

  var P = window.SobunParse;
  var $ = function (id) { return document.getElementById(id); };

  var LS = { cur: 'sobun.current.v1', rec: 'sobun.records.v1', pref: 'sobun.pref.v1' };

  var state = { name: '', base: null, target: null, targetBoxes: null, boxes: [], last: null };
  var pref = { muted: false };

  /* 콘솔 에러 수집(검증용) */
  var errLog = [];
  window.addEventListener('error', function (e) { errLog.push(String(e.message || e.error)); });
  window.addEventListener('unhandledrejection', function (e) { errLog.push('promise: ' + String(e.reason)); });

  /* ---------------- 유틸 ---------------- */
  function round3(v) { return Math.round(v * 1000) / 1000; }
  function numOrNull(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }
  function fmt(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var r = round3(v);
    if (Math.abs(r - Math.round(r * 100) / 100) > 1e-9) return r.toFixed(3);
    return r.toFixed(2);
  }
  function fmtAbs(v) { return fmt(Math.abs(v)); }
  function timeOf(ts) {
    var d = new Date(ts);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function dateOf(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2) +
      ' ' + timeOf(ts);
  }
  function readNum(s) {
    if (s == null) return null;
    var t = String(s).replace(/\s/g, '');
    if (t.indexOf('.') < 0) t = t.replace(/,/g, '.');
    else t = t.replace(/,/g, '');
    t = t.replace(/[^0-9.]/g, '');
    var i = t.indexOf('.');
    if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '');
    if (t === '' || t === '.') return null;
    var v = parseFloat(t);
    return isFinite(v) ? v : null;
  }

  /* ---------------- 저장 ---------------- */
  function saveCurrent() {
    try {
      localStorage.setItem(LS.cur, JSON.stringify({
        name: state.name, base: state.base, target: state.target,
        targetBoxes: state.targetBoxes, boxes: state.boxes, last: state.last
      }));
    } catch (e) { /* 저장 공간 없음 */ }
  }
  function loadCurrent() {
    try {
      var raw = localStorage.getItem(LS.cur);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return;
      state.name = typeof d.name === 'string' ? d.name : '';
      state.base = numOrNull(d.base);
      state.target = numOrNull(d.target);
      state.targetBoxes = numOrNull(d.targetBoxes);
      state.boxes = Array.isArray(d.boxes) ? d.boxes.filter(function (b) { return b && isFinite(b.w); }) : [];
      state.last = d.last && isFinite(d.last.w) ? d.last : null;
    } catch (e) { /* 무시 */ }
  }
  function loadPref() {
    try {
      var raw = localStorage.getItem(LS.pref);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && typeof d.muted === 'boolean') pref.muted = d.muted;
    } catch (e) { /* 무시 */ }
  }
  function savePref() { try { localStorage.setItem(LS.pref, JSON.stringify(pref)); } catch (e) { } }

  function getRecords() {
    try {
      var a = JSON.parse(localStorage.getItem(LS.rec) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function setRecords(arr) { try { localStorage.setItem(LS.rec, JSON.stringify(arr)); } catch (e) { } }

  /* ---------------- 소리 / 진동 ---------------- */
  var actx = null;
  function ensureAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!actx) actx = new AC();
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  function beep(freq, delay, dur, type, vol) {
    if (!actx) return;
    try {
      var t0 = actx.currentTime + delay;
      var osc = actx.createOscillator();
      var g = actx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(actx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.04);
    } catch (e) { }
  }
  function vib(p) { if (navigator.vibrate) { try { navigator.vibrate(p); } catch (e) { } } }

  function playOk() {
    ensureAudio();
    if (!pref.muted) { beep(880, 0, 0.10, 'triangle', 0.20); beep(1318.5, 0.085, 0.17, 'triangle', 0.17); }
    vib([30]);
  }
  function playErr() {
    ensureAudio();
    if (!pref.muted) { beep(233, 0, 0.10, 'square', 0.15); beep(196, 0.13, 0.13, 'square', 0.15); }
    vib([70, 60, 70]);
  }
  function playGoal() {
    ensureAudio();
    if (!pref.muted) {
      beep(880, 0, 0.09, 'triangle', 0.18);
      beep(1108.7, 0.09, 0.09, 'triangle', 0.18);
      beep(1318.5, 0.18, 0.11, 'triangle', 0.18);
      beep(1760, 0.29, 0.34, 'triangle', 0.16);
    }
    vib([40, 60, 40, 60, 140]);
  }
  function playSoft() {
    ensureAudio();
    if (!pref.muted) beep(520, 0, 0.07, 'sine', 0.14);
    vib([18]);
  }

  /* ---------------- 계산 ---------------- */
  function total() {
    var s = 0;
    for (var i = 0; i < state.boxes.length; i++) s += state.boxes[i].w;
    return round3(s);
  }
  function goalReached(sum, count) {
    if (state.target != null && sum >= state.target) return true;
    if (state.targetBoxes != null && count >= state.targetBoxes) return true;
    return false;
  }

  /* ---------------- 렌더 ---------------- */
  function setTile(id, label, value, unit, cls) {
    var el = $(id);
    el.className = 'tile' + (cls ? ' ' + cls : '');
    el.querySelector('b').textContent = label;
    el.querySelector('.v').textContent = value === null ? '—' : value;
    el.querySelector('i').textContent = unit;
  }

  function render(flash) {
    var sum = total();
    var n = state.boxes.length;
    var remain = state.base != null ? round3(state.base - sum) : null;
    var toTarget = state.target != null ? round3(state.target - sum) : null;
    var boxesLeft = state.targetBoxes != null ? state.targetBoxes - n : null;

    $('totalVal').textContent = fmt(sum);
    var over = state.target != null && sum > state.target;
    $('readout').classList.toggle('over', over);

    setTile('tileRemain',
      remain == null ? '남은중량' : (remain < 0 ? '기존 초과' : '남은중량'),
      remain == null ? null : fmtAbs(remain), 'kg',
      remain == null ? 'empty' : (remain < 0 ? 'over' : (remain === 0 ? 'hit' : '')));

    setTile('tileTarget',
      toTarget == null ? '목표까지' : (toTarget < 0 ? '목표 초과' : '목표까지'),
      toTarget == null ? null : fmtAbs(toTarget), 'kg',
      toTarget == null ? 'empty' : (toTarget < 0 ? 'over' : (toTarget === 0 ? 'hit' : '')));

    setTile('tileBox',
      boxesLeft == null ? '남은박스' : (boxesLeft < 0 ? '박스 초과' : '남은박스'),
      boxesLeft == null ? null : String(Math.abs(boxesLeft)), '개',
      boxesLeft == null ? 'empty' : (boxesLeft < 0 ? 'over' : (boxesLeft === 0 ? 'hit' : '')));

    /* 상태 칩 */
    var chip = $('statusChip');
    if (state.target != null && sum > state.target) { chip.textContent = '목표 초과'; chip.className = 'chip over'; }
    else if (state.target != null && sum >= state.target) { chip.textContent = '목표 도달'; chip.className = 'chip ok'; }
    else if (state.targetBoxes != null && n >= state.targetBoxes) { chip.textContent = '박스 도달'; chip.className = 'chip ok'; }
    else if (n === 0) { chip.textContent = '대기'; chip.className = 'chip'; }
    else { chip.textContent = '진행 중'; chip.className = 'chip'; }

    /* 방금 인식 */
    var bar = $('lastBar');
    if (state.last && state.last.w) {
      bar.classList.remove('hidden', 'bad');
      $('lastVal').textContent = fmt(state.last.w);
      $('lastRaw').textContent = state.last.raw ? '“' + state.last.raw + '”' : '';
      $('undoBtn').classList.remove('hidden');
      $('undoBtn').style.display = '';
    } else {
      bar.classList.add('hidden');
    }

    /* 박스 목록 */
    var list = $('boxList');
    if (!n) {
      list.innerHTML = '<div class="emptyBoxes">아직 더한 박스가 없어요.<br>음성이나 직접 입력으로 더해 주세요.</div>';
    } else {
      var html = '';
      for (var i = 0; i < n; i++) {
        var b = state.boxes[i];
        html += '<li class="boxRow" data-i="' + i + '">' +
          '<div class="boxNo">#' + (i + 1) + '</div>' +
          '<div class="boxMid"><div class="boxW">' + fmt(b.w) + '<small>kg</small></div>' +
          '<div class="boxTime">' + timeOf(b.t) + '</div></div>' +
          '<button class="rowBtn" data-act="edit" aria-label="수정">✎</button>' +
          '<button class="rowBtn del" data-act="del" aria-label="삭제">✕</button>' +
          '</li>';
      }
      list.innerHTML = html;
      if (flash) {
        var last = list.lastElementChild;
        if (last) last.classList.add('new');
      }
    }
    $('listMeta').textContent = n + '개 · ' + fmt(sum) + 'kg';

    /* 기준 입력 (포커스 중이면 건드리지 않음) */
    var vals = [[$('baseInput'), state.base], [$('targetInput'), state.target], [$('tboxInput'), state.targetBoxes]];
    for (var k = 0; k < vals.length; k++) {
      var el = vals[k][0], v = vals[k][1];
      if (document.activeElement !== el) el.value = v == null ? '' : String(round3(v)).replace(/\.0+$/, '');
    }

    if (document.activeElement !== $('nameInput') && $('nameInput').value !== state.name) {
      $('nameInput').value = state.name;
    }

    $('saveBtn').disabled = n === 0;
    updateRecCount();
  }

  function updateRecCount() {
    var c = getRecords().length;
    var b = $('recCount');
    b.textContent = c > 99 ? '99+' : String(c);
    b.classList.toggle('show', c > 0);
  }

  /* ---------------- 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg, bad) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast' + (bad ? ' bad' : ''); }, 2200);
  }

  /* ---------------- 추가 / 취소 ---------------- */
  function addBox(w, raw, flash) {
    var item = { w: round3(w), t: Date.now() };
    state.boxes.push(item);
    state.last = { w: item.w, raw: raw || '', t: item.t };
    saveCurrent();
    render(flash !== false);
  }

  function tryAdd(w, raw) {
    if (!P.validWeight(w)) {
      showFail(raw, w != null && w > 500 ? '500kg이 넘어서 무시했어요' : '0보다 큰 중량이 아니에요');
      playErr();
      return false;
    }
    var before = goalReached(total(), state.boxes.length);
    addBox(w, raw, true);
    var after = goalReached(total(), state.boxes.length);
    if (!before && after) playGoal(); else playOk();
    return true;
  }

  function undoLast() {
    if (!state.boxes.length) { toast('취소할 항목이 없어요', true); return; }
    state.boxes.pop();
    state.last = null;
    saveCurrent();
    render();
    playSoft();
    toast('마지막 항목을 지웠어요');
  }

  /* ---------------- 인식 실패 표시 ---------------- */
  function showFail(raw, msg) {
    var bar = $('lastBar');
    bar.classList.remove('hidden');
    bar.classList.add('bad');
    $('lastVal').innerHTML = msg || '못 알아들었어요';
    $('lastRaw').textContent = raw ? '“' + raw + '”' : '';
    $('undoBtn').style.display = 'none';
  }
  function clearFail() {
    var bar = $('lastBar');
    bar.classList.remove('bad');
    $('undoBtn').style.display = '';
  }

  /* ---------------- 음성 인식 ---------------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null, wantListen = false, paused = false, restartTimer = null, denied = false;

  /* 안드로이드 앱(WebView)에서는 앱에 내장된 Vosk 모델로 100% 오프라인 인식 */
  function nativeSpeech() {
    try {
      var a = window.AndroidSpeech;
      return (a && typeof a.start === 'function') ? a : null;
    } catch (e) { return null; }
  }
  var NATIVE = nativeSpeech();
  var nativeState = NATIVE ? 'loading' : '';
  var nativeDetail = '';
  var lastPartial = '';

  function setMic(mode) {
    var btn = $('micBtn'), label = $('micLabel'), led = $('ledDot'), st = $('micState');
    btn.classList.remove('listening', 'paused', 'denied');
    led.classList.remove('on', 'paused');
    st.classList.remove('warn');
    if (mode === 'listening') {
      btn.classList.add('listening');
      label.textContent = '일시정지';
      led.classList.add('on');
      st.textContent = lastPartial ? ('듣는 중 · ' + lastPartial) : '듣는 중 — 숫자만 말하세요';
    } else if (mode === 'starting') {
      btn.classList.add('listening');
      label.textContent = '연결 중';
      st.textContent = '마이크 준비 중…';
    } else if (mode === 'loading') {
      label.textContent = '준비 중';
      st.textContent = nativeDetail || '음성 엔진 준비 중…';
    } else if (mode === 'paused') {
      btn.classList.add('paused');
      label.textContent = '재개';
      led.classList.add('paused');
      st.textContent = '일시정지됨 · 누르면 다시 듣습니다';
    } else if (mode === 'denied') {
      btn.classList.add('denied');
      label.textContent = '음성 시작';
      st.textContent = NATIVE ? '마이크 권한이 필요해요 · 설정 > 앱 > 소분 계산기 > 권한'
        : '마이크 권한이 필요해요 · 주소창 자물쇠에서 허용';
      st.classList.add('warn');
    } else {
      label.textContent = '음성 시작';
      st.textContent = '마이크를 눌러 시작하세요';
    }
  }

  function handleFinal(text, parsed) {
    if (parsed.kind === 'weight') { tryAdd(parsed.value, text); return; }
    if (parsed.kind === 'undo') { undoLast(); return; }
    if (parsed.kind === 'pause') { pauseListening(); toast('일시정지'); return; }
    if (parsed.kind === 'resume') { startListening(); return; }
    // 현장 잡담은 조용히 넘김 (숫자 냄새가 나는 말만 오류로 알림)
    if (!/[0-9]/.test(text) && !/(십|백|천|점|쩜)/.test(text)) return;
    showFail(text, '못 알아들었어요');
    playErr();
  }

  function onResult(e) {
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var res = e.results[i];
      if (!res.isFinal) continue;
      var picked = null;
      for (var k = 0; k < res.length; k++) {
        var t = res[k] && res[k].transcript ? res[k].transcript : '';
        var p = P.parse(t);
        if (p.kind !== 'none') { picked = { text: t, parsed: p }; break; }
      }
      if (!picked) {
        var t0 = res[0] && res[0].transcript ? res[0].transcript : '';
        picked = { text: t0, parsed: { kind: 'none' } };
      }
      if (picked.parsed.kind === 'none' && !picked.text.trim()) continue;
      clearFail();
      handleFinal(picked.text.trim(), picked.parsed);
    }
  }

  function makeRec() {
    var r = new SR();
    r.lang = 'ko-KR';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    r.onstart = function () { if (wantListen) setMic('listening'); };
    r.onresult = onResult;
    r.onerror = function (ev) {
      var err = ev && ev.error ? ev.error : '';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        denied = true; wantListen = false;
        setMic('denied');
        toast('마이크 권한을 허용해 주세요', true);
      } else if (err === 'audio-capture') {
        toast('마이크를 찾을 수 없어요', true);
      } else if (err === 'network') {
        toast('음성인식 서버 연결 실패 · 직접 입력을 써 주세요', true);
      }
      /* no-speech / aborted 는 조용히 넘어가고 onend에서 재시작 */
    };
    r.onend = function () {
      if (wantListen && !paused) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(function () {
          if (!wantListen || paused) return;
          try { r.start(); } catch (e) { /* 이미 시작됨 */ }
        }, 260);
      } else if (!wantListen) {
        setMic(paused ? 'paused' : 'idle');
      }
    };
    return r;
  }

  function startListening() {
    if (NATIVE) {
      ensureAudio();
      if (nativeState === 'loading') { toast('음성 엔진 준비 중이에요 · 잠시만요'); return; }
      if (nativeState === 'denied') toast('설정에서 마이크 권한을 허용해 주세요', true);
      wantListen = true; paused = false; denied = false; lastPartial = '';
      setMic('starting');
      keepAwake();
      try { NATIVE.start(); } catch (e) { setMic('idle'); toast('음성 엔진을 시작할 수 없어요', true); }
      return;
    }
    if (!SR) { toast('이 브라우저는 음성인식을 지원하지 않아요 · 직접 입력을 써 주세요', true); return; }
    ensureAudio();
    if (!rec) rec = makeRec();
    wantListen = true; paused = false; denied = false;
    setMic('starting');
    keepAwake();
    try { rec.start(); } catch (e) { setMic('listening'); }
  }

  function pauseListening() {
    wantListen = false; paused = true;
    clearTimeout(restartTimer);
    releaseWake();
    playSoft();
    if (NATIVE) {
      lastPartial = '';
      try { NATIVE.stop(); } catch (e) { }
      setMic('paused');
      return;
    }
    try { if (rec) rec.stop(); } catch (e) { }
    setMic('paused');
  }

  /* ---------------- 안드로이드 네이티브 인식 결과 ---------------- */
  /*
   * Vosk 한국어 모델은 숫자를 [25] 처럼 대괄호로, 소수점을 [쩜]·[점] 처럼,
   * 흔들리는 음절을 (십) 처럼 괄호로 내보낸다. 파서가 읽을 수 있게 다듬는다.
   */
  function cleanSpeech(text) {
    var t = String(text == null ? '' : text);
    t = t.replace(/[\[\(]\s*쩜\s*[\]\)]/g, ' 점 ');
    t = t.replace(/[\[\(]\s*점\s*[\]\)]/g, ' 점 ');
    t = t.replace(/[\[\(]\s*킬로\s*[\]\)]/g, ' 킬로 ');
    t = t.replace(/[\[\]]/g, ' ');
    t = t.replace(/[\(\)]/g, ' ');
    t = t.replace(/㎏|KG|Kg|kg/g, ' 킬로 ');
    t = t.replace(/\s+/g, ' ').trim();
    t = t.replace(/\s*(입니다|이에요|예요|입니다요|요)$/, '').trim();
    return t;
  }

  window.__onAndroidSpeech = function (text, isFinal) {
    text = cleanSpeech(text);
    if (!isFinal) {
      lastPartial = text;
      if (wantListen) setMic('listening');
      return;
    }
    lastPartial = '';
    if (!text) { if (wantListen) setMic('listening'); return; }
    clearFail();
    handleFinal(text, P.parse(text));
    if (wantListen) setMic('listening');
  };

  window.__onAndroidSpeechState = function (state, detail) {
    nativeState = state || 'idle';
    nativeDetail = detail || '';
    if (state === 'loading') { setMic('loading'); return; }
    if (state === 'ready') {
      if (wantListen) { setMic('starting'); try { NATIVE.start(); } catch (e) { setMic('idle'); } }
      else setMic('idle');
      return;
    }
    if (state === 'listening') { wantListen = true; paused = false; setMic('listening'); keepAwake(); return; }
    if (state === 'stopped') {
      lastPartial = '';
      if (wantListen) paused = true;
      wantListen = false;
      releaseWake();
      setMic(paused ? 'paused' : 'idle');
      return;
    }
    if (state === 'denied') { wantListen = false; denied = true; setMic('denied'); toast('마이크 권한을 허용해 주세요', true); return; }
    if (state === 'error') { wantListen = false; setMic('idle'); toast(detail || '음성 엔진에 문제가 생겼어요', true); return; }
  };

  window.addEventListener('pagehide', function () {
    if (NATIVE && wantListen) { try { NATIVE.stop(); } catch (e) { } }
  });

  /* ---------------- 화면 꺼짐 방지 ---------------- */
  var wake = null;
  function keepAwake() {
    try {
      if ('wakeLock' in navigator && !wake) {
        navigator.wakeLock.request('screen').then(function (w) {
          wake = w;
          w.addEventListener('release', function () { wake = null; });
        }).catch(function () { });
      }
    } catch (e) { }
  }
  function releaseWake() { try { if (wake) wake.release(); } catch (e) { } wake = null; }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && wantListen) keepAwake();
  });

  /* ---------------- 저장 내역 ---------------- */
  var recMode = { view: 'list', id: null };
  var pendingDelete = null;

  function openRecords() {
    recMode = { view: 'list', id: null };
    $('recordsView').classList.remove('hidden');
    renderRecords();
  }
  function closeRecords() { $('recordsView').classList.add('hidden'); }

  function renderRecords() {
    var body = $('recordsBody');
    var all = getRecords();
    pendingDelete = null;
    if (recMode.view === 'list') {
      $('recordsTitle').textContent = '저장 내역';
      $('recordsBack').textContent = '닫기';
      if (!all.length) {
        body.innerHTML = '<div class="recEmpty">저장된 집계가 아직 없어요.<br>현장에서 집계를 마치고 <b>집계 완료 저장</b>을 누르면 여기에 쌓입니다.</div>';
        return;
      }
      var html = '';
      var tSum = 0, tBox = 0;
      for (var z = 0; z < all.length; z++) { tSum += (all[z].sum != null ? all[z].sum : sumOf(all[z].boxes)); tBox += (all[z].boxes || []).length; }
      html += '<div class="recSum">총 ' + all.length + '건 · ' + fmt(tSum) + 'kg · ' + tBox + '박스</div>';
      for (var i = 0; i < all.length; i++) {
        var r = all[i];
        var sum = r.sum != null ? r.sum : sumOf(r.boxes);
        var remainTxt = r.base != null ? '남은 ' + fmt(Math.max(0, r.base - sum)) + 'kg' : '';
        html += '<button class="recCard" data-id="' + r.id + '">' +
          '<div class="recTop"><span class="recName">' + esc(r.name || '(작업명 없음)') + '</span>' +
          '<span class="recDate">' + dateOf(r.at) + '</span></div>' +
          '<div class="recMeta"><span><b>' + fmt(sum) + 'kg</b></span><span>' + r.boxes.length + '박스</span>' +
          (remainTxt ? '<span>' + remainTxt + '</span>' : '') +
          (r.target != null ? '<span>목표 ' + fmt(r.target) + 'kg</span>' : '') +
          '</div></button>';
      }
      body.innerHTML = html;
      return;
    }

    /* 상세 */
    var rec = findRecord(recMode.id);
    if (!rec) { recMode = { view: 'list', id: null }; renderRecords(); return; }
    var sum = sumOf(rec.boxes);
    $('recordsTitle').textContent = rec.name || '(작업명 없음)';
    $('recordsBack').textContent = '‹ 내역';
    var rows = '';
    for (var j = 0; j < rec.boxes.length; j++) {
      var b = rec.boxes[j];
      rows += '<li class="boxRow" data-i="' + j + '">' +
        '<div class="boxNo">#' + (j + 1) + '</div>' +
        '<div class="boxMid"><div class="boxW">' + fmt(b.w) + '<small>kg</small></div>' +
        '<div class="boxTime">' + timeOf(b.t) + '</div></div>' +
        '<button class="rowBtn" data-act="edit" aria-label="수정">✎</button>' +
        '<button class="rowBtn del" data-act="del" aria-label="삭제">✕</button></li>';
    }
    body.innerHTML =
      '<div class="detailBlock">' +
        '<h3>합계</h3>' +
        '<div class="detailSum" id="dSum">' + fmt(sum) + '<small>kg</small></div>' +
        '<div class="detailSub" id="dSub">' + detailSub(rec, sum) + '</div>' +
      '</div>' +
      '<div class="detailRow">' +
        '<label class="base"><span>기존중량</span><div class="field"><input type="text" inputmode="decimal" data-f="base" value="' + (rec.base == null ? '' : rec.base) + '"><em>kg</em></div></label>' +
        '<label class="base"><span>목표중량</span><div class="field"><input type="text" inputmode="decimal" data-f="target" value="' + (rec.target == null ? '' : rec.target) + '"><em>kg</em></div></label>' +
        '<label class="base"><span>목표박스</span><div class="field"><input type="text" inputmode="numeric" data-f="targetBoxes" value="' + (rec.targetBoxes == null ? '' : rec.targetBoxes) + '"><em>개</em></div></label>' +
      '</div>' +
      '<div class="listHead"><h2>박스</h2><span>' + rec.boxes.length + '개</span></div>' +
      '<ol class="boxes" id="recBoxList">' + rows + '</ol>' +
      '<button class="copyBtn" id="recAddBox">+ 박스 추가</button>' +
      '<button class="copyBtn" id="recCopy">요약 복사</button>' +
      '<button class="delRecBtn" id="recDelete">이 기록 삭제</button>' +
      '<div style="font-size:11px;color:#4d5c6b;margin-top:10px;text-align:center">저장 ' + dateOf(rec.at) + '</div>';

    $('recAddBox').onclick = function () { openEdit({ scope: 'record', recId: rec.id, index: null }, null); };
    $('recCopy').onclick = function () { copyText(summaryText(findRecord(rec.id)), '요약을 복사했어요'); };
    $('recDelete').onclick = function () {
      var btn = $('recDelete');
      if (pendingDelete !== rec.id) {
        pendingDelete = rec.id;
        btn.textContent = '한 번 더 누르면 삭제됩니다';
        return;
      }
      setRecords(getRecords().filter(function (x) { return x.id !== rec.id; }));
      recMode = { view: 'list', id: null };
      renderRecords();
      toast('기록을 삭제했어요');
    };
    var bodyInputs = body.querySelectorAll('input[data-f]');
    for (var q = 0; q < bodyInputs.length; q++) {
      bodyInputs[q].addEventListener('input', onRecFieldInput);
      bodyInputs[q].addEventListener('blur', function (ev) {
        var v = readNum(ev.target.value);
        ev.target.value = v == null ? '' : String(v);
      });
    }
    body.querySelector('#recBoxList').addEventListener('click', onRecBoxClick);
  }

  function detailSub(rec, sum) {
    var parts = [];
    if (rec.base != null) parts.push('남은중량 ' + fmt(Math.max(0, rec.base - sum)) + 'kg');
    if (rec.target != null) parts.push('목표까지 ' + fmt(Math.max(0, rec.target - sum)) + 'kg');
    if (rec.targetBoxes != null) parts.push('남은박스 ' + Math.max(0, rec.targetBoxes - rec.boxes.length) + '개');
    return parts.join(' · ') || '기준값 없음';
  }

  function sumOf(boxes) {
    var s = 0;
    (boxes || []).forEach(function (b) { s += b.w; });
    return round3(s);
  }
  function findRecord(id) {
    var all = getRecords();
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function onRecFieldInput(e) {
    var el = e.target;
    var rec = findRecord(recMode.id);
    if (!rec) return;
    var v = readNum(el.value);
    rec[el.dataset.f] = v;
    rec.sum = sumOf(rec.boxes);
    var all = getRecords();
    for (var i = 0; i < all.length; i++) if (all[i].id === rec.id) { all[i] = rec; break; }
    setRecords(all);
    var s = $('dSum'), sub = $('dSub');
    if (s) s.innerHTML = fmt(rec.sum) + '<small>kg</small>';
    if (sub) sub.textContent = detailSub(rec, rec.sum);
  }

  function onRecBoxClick(e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var li = btn.closest('li[data-i]');
    var i = Number(li.dataset.i);
    var rec = findRecord(recMode.id);
    if (!rec) return;
    if (btn.dataset.act === 'edit') {
      openEdit({ scope: 'record', recId: rec.id, index: i }, rec.boxes[i].w);
    } else {
      rec.boxes.splice(i, 1);
      rec.sum = sumOf(rec.boxes);
      saveRecordUpdate(rec);
      renderRecords();
      playSoft();
      toast('박스를 삭제했어요');
    }
  }

  function saveRecordUpdate(rec) {
    var all = getRecords();
    for (var i = 0; i < all.length; i++) if (all[i].id === rec.id) { all[i] = rec; break; }
    setRecords(all);
  }

  function summaryText(rec) {
    if (!rec) return '';
    var sum = sumOf(rec.boxes);
    var lines = [];
    lines.push('[소분 집계] ' + (rec.name || '작업'));
    lines.push(dateOf(rec.at));
    var head = [];
    if (rec.base != null) head.push('기존 ' + fmt(rec.base) + 'kg');
    if (rec.target != null) head.push('목표 ' + fmt(rec.target) + 'kg');
    if (rec.targetBoxes != null) head.push(rec.targetBoxes + '박스');
    if (head.length) lines.push(head.join(' / '));
    rec.boxes.forEach(function (b, i) { lines.push('#' + (i + 1) + '  ' + fmt(b.w) + 'kg'); });
    lines.push('합계 ' + fmt(sum) + 'kg · ' + rec.boxes.length + '박스');
    if (rec.base != null) lines.push('남은중량 ' + fmt(Math.max(0, rec.base - sum)) + 'kg');
    if (rec.target != null) lines.push('목표까지 ' + fmt(Math.max(0, rec.target - sum)) + 'kg');
    return lines.join('\n');
  }

  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? okMsg : '복사가 안 됐어요', !ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
    } else fallback();
  }

  /* ---------------- 수정 모달 ---------------- */
  var editCtx = null;
  function openEdit(ctx, value) {
    editCtx = ctx;
    $('editTitle').textContent = ctx.scope === 'current'
      ? ('#' + (ctx.index + 1) + ' 중량 수정')
      : (ctx.index === null ? '박스 추가' : '#' + (ctx.index + 1) + ' 중량 수정');
    var inp = $('editInput');
    inp.value = value == null ? '' : String(value);
    $('editDelete').style.display = ctx.index === null ? 'none' : '';
    $('editWrap').classList.remove('hidden');
    setTimeout(function () { inp.focus(); inp.select(); }, 60);
  }
  function closeEdit() { $('editWrap').classList.add('hidden'); editCtx = null; }

  function editApply() {
    if (!editCtx) return;
    var v = readNum($('editInput').value);
    if (v == null || !(v > 0) || v > 500) { toast('0보다 크고 500 이하로 입력해 주세요', true); return; }
    v = round3(v);
    if (editCtx.scope === 'current') {
      state.boxes[editCtx.index].w = v;
      state.last = { w: v, raw: '수정', t: state.boxes[editCtx.index].t };
      saveCurrent(); render();
    } else {
      var rec = findRecord(editCtx.recId);
      if (rec) {
        if (editCtx.index === null) rec.boxes.push({ w: v, t: Date.now() });
        else rec.boxes[editCtx.index].w = v;
        rec.sum = sumOf(rec.boxes);
        saveRecordUpdate(rec);
        renderRecords();
      }
    }
    closeEdit();
    playSoft();
    toast('저장했어요');
  }

  /* ---------------- 저장 ---------------- */
  function saveRecord() {
    if (!state.boxes.length) return;
    var sum = total();
    var rec = {
      id: 'r' + Date.now() + Math.floor(Math.random() * 1000),
      at: Date.now(),
      name: state.name || '작업',
      base: state.base, target: state.target, targetBoxes: state.targetBoxes,
      boxes: state.boxes.slice(), sum: sum
    };
    var all = getRecords();
    all.unshift(rec);
    setRecords(all.slice(0, 300));

    var remain = state.base != null ? Math.max(0, round3(state.base - sum)) : null;
    state.boxes = [];
    state.last = null;
    if (remain != null) state.base = remain;
    saveCurrent();
    render();
    playGoal();
    toast('저장 완료 · ' + rec.boxes.length + '박스 ' + fmt(sum) + 'kg' + (remain != null ? ' · 기존중량 → ' + fmt(remain) + 'kg' : ''));
  }

  /* ---------------- 이벤트 ---------------- */
  $('micBtn').addEventListener('click', function () {
    ensureAudio(); // 사용자 제스처에서 오디오 잠금 해제
    if (wantListen) pauseListening();
    else startListening();
  });

  $('undoBtn').addEventListener('click', function () { clearFail(); undoLast(); });

  $('addBtn').addEventListener('click', addManual);
  $('manualInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); addManual(); }
  });
  function addManual() {
    var el = $('manualInput');
    var raw = el.value.trim();
    if (!raw) return;
    var p = P.parse(raw);
    var w = p.kind === 'weight' ? p.value : readNum(raw);
    if (w == null) { toast('숫자를 입력해 주세요', true); return; }
    if (tryAdd(w, raw)) { el.value = ''; }
  }

  $('boxList').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    var li = btn.closest('li[data-i]');
    var i = Number(li.dataset.i);
    if (btn.dataset.act === 'edit') openEdit({ scope: 'current', index: i }, state.boxes[i].w);
    else {
      state.boxes.splice(i, 1);
      if (state.boxes.length) {
        var lastB = state.boxes[state.boxes.length - 1];
        state.last = { w: lastB.w, raw: '', t: lastB.t };
      } else state.last = null;
      saveCurrent(); render(); playSoft(); toast('박스를 삭제했어요');
    }
  });

  $('saveBtn').addEventListener('click', saveRecord);
  $('recordsBtn').addEventListener('click', openRecords);
  $('recordsBack').addEventListener('click', function () {
    if (recMode.view === 'detail') { recMode = { view: 'list', id: null }; renderRecords(); }
    else closeRecords();
  });
  $('recordsBody').addEventListener('click', function (e) {
    var card = e.target.closest('.recCard');
    if (card) {
      recMode = { view: 'detail', id: card.dataset.id };
      renderRecords();
      var b = $('recordsBody'); if (b) b.scrollTop = 0;
    }
  });

  $('editCancel').addEventListener('click', closeEdit);
  $('editSave').addEventListener('click', editApply);
  $('editDelete').addEventListener('click', function () {
    if (!editCtx) return;
    if (editCtx.scope === 'current') {
      state.boxes.splice(editCtx.index, 1);
      state.last = null;
      saveCurrent(); render();
    } else {
      var rec = findRecord(editCtx.recId);
      if (rec && editCtx.index !== null) {
        rec.boxes.splice(editCtx.index, 1);
        rec.sum = sumOf(rec.boxes);
        saveRecordUpdate(rec);
        renderRecords();
      }
    }
    closeEdit(); playSoft(); toast('삭제했어요');
  });
  $('editWrap').addEventListener('click', function (e) {
    if (e.target === $('editWrap')) closeEdit();
  });
  $('editInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); editApply(); }
  });

  $('muteBtn').addEventListener('click', function () {
    pref.muted = !pref.muted;
    savePref();
    $('muteBtn').textContent = pref.muted ? '🔇' : '🔊';
    $('muteBtn').classList.toggle('off', pref.muted);
    toast(pref.muted ? '무음' : '소리 켜짐');
  });

  /* ---------------- 화면 밝기 (라이트/다크) ---------------- */
  var LS_THEME = 'sobun.theme.v1';
  function applyTheme(t) {
    var light = t === 'light';
    document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
    var btn = $('themeBtn');
    if (btn) {
      btn.textContent = light ? '🌙' : '☀️';
      btn.setAttribute('aria-label', light ? '어두운 화면으로' : '밝은 화면으로');
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f2f5f8' : '#0a0d12');
    if (NATIVE && NATIVE.setSystemBars) { try { NATIVE.setSystemBars(light); } catch (e) { } }
    try { localStorage.setItem(LS_THEME, light ? 'light' : 'dark'); } catch (e) { }
  }
  function loadTheme() {
    var t = 'dark';
    try { t = localStorage.getItem(LS_THEME) || 'dark'; } catch (e) { }
    applyTheme(t);
  }
  if ($('themeBtn')) {
    $('themeBtn').addEventListener('click', function () {
      applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
    });
  }

  $('nameInput').addEventListener('input', function () {
    state.name = $('nameInput').value;
    saveCurrent();
  });

  ['baseInput', 'targetInput', 'tboxInput'].forEach(function (id) {
    $(id).addEventListener('input', function () {
      var v = readNum($(id).value);
      if (id === 'baseInput') state.base = v;
      else if (id === 'targetInput') state.target = v;
      else state.targetBoxes = v;
      saveCurrent();
      render();
    });
    $(id).addEventListener('blur', function () { render(); });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!$('editWrap').classList.contains('hidden')) closeEdit();
      else if (!$('recordsView').classList.contains('hidden')) { recMode = { view: 'list', id: null }; renderRecords(); closeRecords(); }
    }
  });

  /* PWA 설치 유도 */
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installEvt = e;
    if (document.getElementById('installHint')) return;
    var d = document.createElement('div');
    d.className = 'installHint';
    d.id = 'installHint';
    d.innerHTML = '<span>홈 화면에 추가하면 앱처럼 열려요</span><button id="installGo">설치</button>';
    var app = document.querySelector('.app');
    app.appendChild(d);
    d.querySelector('#installGo').addEventListener('click', function () {
      if (!installEvt) return;
      installEvt.prompt();
      installEvt = null;
      d.remove();
    });
  });

  /* 서비스 워커 */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { });
    });
  }

  /* ---------------- 시작 ---------------- */
  loadPref();
  loadCurrent();
  loadTheme();
  $('muteBtn').textContent = pref.muted ? '🔇' : '🔊';
  $('muteBtn').classList.toggle('off', pref.muted);
  $('nameInput').value = state.name;
  render();

  if (NATIVE) {
    setMic('loading');
  } else if (!SR) {
    $('micState').textContent = '이 브라우저는 음성인식 미지원 · 직접 입력 사용';
  }

  /* 검증용 훅 (마이크 없이 인식 경로를 그대로 태우기 위함) */
  window.SOBUN = {
    state: state,
    parse: P.parse,
    accept: function (text) {
      var p = P.parse(text);
      clearFail();
      handleFinal(String(text), p);
      return p;
    },
    setBase: function (b, t, tb) {
      state.base = b; state.target = t; state.targetBoxes = tb; saveCurrent(); render();
    },
    addManual: function (v) { return tryAdd(v, String(v)); },
    undo: undoLast,
    save: saveRecord,
    total: total,
    records: getRecords,
    openRecords: openRecords,
    renderRecords: renderRecords,
    recMode: function () { return recMode; },
    errors: function () { return errLog.slice(); },
    startListening: startListening,
    pauseListening: pauseListening,
    isListening: function () { return wantListen; },
    native: function () { return !!NATIVE; },
    nativeState: function () { return nativeState; },
    theme: function (t) { applyTheme(t); },
    currentTheme: function () { return document.documentElement.getAttribute('data-theme'); }
  };
})();
