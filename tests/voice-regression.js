/* Run actual app.js event handlers with scripted Web Speech events and a deterministic clock.
   No browser, network, or microphone needed. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');

function fixture() {
  let now = 10000, next = 1;
  const timers = new Map(), elements = new Map(), storage = new Map(), recognizers = [];
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  function element() {
    const classes = new Set(), children = new Map(), listeners = new Map();
    return { value: '', textContent: '', innerHTML: '', style: {}, dataset: {}, disabled: false,
      classList: { add: (...xs) => xs.forEach(x => classes.add(x)),
        remove: (...xs) => xs.forEach(x => classes.delete(x)),
        toggle: (x, on) => on ? classes.add(x) : classes.delete(x),
        contains: x => classes.has(x) },
      querySelector(sel) { if (!children.has(sel)) children.set(sel, element()); return children.get(sel); },
      addEventListener(type, f) { listeners.set(type, f); },
      click() { listeners.get('click')?.({target: this}); }
    };
  }
  function el(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }
  class FakeRecognition {
    constructor() { recognizers.push(this); }
    start() { this.onstart?.(); }
    abort() { this.onend?.(); }
  }
  const ctx = { console, Date: FakeDate, navigator: {}, SpeechRecognition: FakeRecognition,
    document: {getElementById: el, addEventListener() {}, hidden: false, activeElement: null},
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v)},
    addEventListener() {}, setTimeout(f, ms) { const id = next++; timers.set(id, {f, at: now + ms}); return id; },
    clearTimeout(id) { timers.delete(id); }, confirm: () => true };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['parser.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, {filename: f});
  const app = ctx.SOBUN;
  app.startListening();
  function advance(ms) {
    const end = now + ms;
    while (true) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a,b) => a[1].at-b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].f();
    }
    now = end;
  }
  function result(transcript, confidence = .9, isFinal = true, alternatives = []) {
    return Object.assign([{transcript, confidence}, ...alternatives], {isFinal});
  }
  function feed(results, resultIndex = 0) {
    recognizers.at(-1).onresult?.({results, resultIndex});
  }
  function weights() { return Array.from(app.state.boxes, b => b.w); }
  return {app, advance, result, feed, weights, el, recognizers, storage};
}
let n = 0;
function test(label, f) { f(fixture()); n++; console.log('PASS', label); }

test('reported sequence: 7.5, 9.8, partial 7, complete 7.4 = three boxes, 24.7kg', ({feed,result,advance,weights,app}) => {
  const a = result('7.5'), b = result('9.8'), c = result('7'), d = result('7.4');
  feed([a]); advance(900); feed([a,b],1); advance(900);
  feed([a,b,c],2); assert.deepEqual(weights(), [7.5,9.8]); advance(4500); assert.deepEqual(weights(), [7.5,9.8]);
  feed([a,b,c,d],3); advance(700);
  assert.deepEqual(weights(), [7.5,9.8,7.4]); assert.equal(app.total(),24.7);
});
test('same-event split final', ({feed,result,advance,weights}) => {
  feed([result('칠'), result('칠점사')]); advance(700); assert.deepEqual(weights(),[7.4]);
});
test('interim, low confidence and chatter with numeric alternatives rejected', ({feed,result,advance,weights}) => {
  feed([result('7',.9,false)]); advance(100);
  feed([result('7',.30)],0);
  feed([result('7',.30),result('박스 가져와',.95,true,[{transcript:'7',confidence:.5}])],1);
  feed([result('7',.30),result('박스 가져와'),result('저기 7 박스')],2);
  advance(700); assert.deepEqual(weights(),[]);
});
test('near-equal alternative weights require repeat', ({feed,result,weights,el}) => {
  feed([result('7.4',.91,true,[{transcript:'7.0',confidence:.87}])]);
  assert.deepEqual(weights(),[]); assert.match(el('lastVal').innerHTML,/불확실/);
});
test('bare integer stays unregistered even after long delay; explicit integer supported', ({feed,result,advance,weights}) => {
  const a=result('칠'); feed([a]); feed([a]); advance(15000); assert.deepEqual(weights(),[]);
  feed([a,result('칠킬로')],1); assert.deepEqual(weights(),[7]); advance(800);
  feed([a,result('칠킬로'),result('7.0')],2); assert.deepEqual(weights(),[7,7]);
});
test('two truncated decimal utterances never create integer boxes', ({feed,result,advance,weights}) => {
  const a=result('8!'), b=result('7,');
  feed([a]); advance(8000); feed([a,b],1); advance(8000); assert.deepEqual(weights(),[]);
  feed([a,b,result('8.3'),result('7.4')],2); assert.deepEqual(weights(),[8.3,7.4]);
});
test('integer and equivalent full 7.0 only adds the complete result', ({feed,result,advance,weights}) => {
  feed([result('7'),result('7.0')]); advance(700); assert.deepEqual(weights(),[7]);
});
test('stale events after pausing cannot register', ({app,feed,result,weights,recognizers}) => {
  const stale=recognizers.at(-1).onresult; app.pauseListening(); stale({results:[result('7.4')],resultIndex:0});
  assert.deepEqual(weights(),[]);
});
test('truncated integer never enters saved records', ({app,feed,result,advance,weights}) => {
  feed([result('9.8'),result('7')]); app.save(); advance(15000);
  assert.deepEqual(weights(),[]); assert.equal(app.records()[0].sum,9.8);
});
test('reset cannot create delayed ghost', ({app,feed,result,advance,weights,el}) => {
  app.setBase(50,null,null); feed([result('7')]); el('resetBtn').click(); advance(15000);
  assert.deepEqual(weights(),[]);
});
test('pound candidates require user choice; kg does not become lb', ({app,feed,result,advance,weights}) => {
  feed([result('7.4',.95,true,[{transcript:'7.4 파운드',confidence:.5}])]);
  assert.deepEqual(weights(),[7.4]); advance(900);
  feed([result('7.4'),result('1.6 파운드',.9,true,[{transcript:'1.5 파운드',confidence:.89}])],1);
  assert.equal(app.poundState().open,true); assert.deepEqual(weights(),[7.4]);
  app.choosePound(0); assert.deepEqual(weights(),[7.4,.73]);
});
test('normal Korean numeric forms and direct same-weight additions', ({app,feed,result,advance,weights}) => {
  feed([result('이십오점사'),result('25키로 400'),result('3키로 200그램')]);
  assert.deepEqual(weights(),[25.4,3.2]); app.addManual(3.2); app.addManual(3.2);
  assert.deepEqual(weights(),[25.4,3.2,3.2,3.2]);
});
console.log(n + ' regression cases passed');
