'use strict';
const assert=require('node:assert/strict'),M=require('./motion');
const W=128,H=96;
function frame(shift=0,expose=0,blank=false){const pixels=new Uint8Array(W*H);for(let y=0;y<H;y++)for(let x=0;x<W;x++){const p=blank?128:(((Math.floor((x+shift)/8)+Math.floor(y/7))%2)?205:50);pixels[y*W+x]=Math.max(0,Math.min(255,p+expose));}return M.statistics(pixels,W,H)}
const a=frame(),b=frame(4),exposure=frame(0,8),blank=frame(0,0,true);
assert.equal(M.difference(a,a),0);
assert.equal(M.difference(a,exposure),0);
assert(M.difference(a,b)>12);
assert(blank.sharpness<1.5);
const g=new M.Gate();
assert.equal(g.observe(a,0).state,'steady');
assert.equal(g.observe(b,130).state,'steady'); // shake resets
assert.equal(g.observe(a,260).state,'steady');
assert.equal(g.observe(a,390).take,true);
assert.equal(g.observe(a,520).state,'ready');
g.block(a);
assert.equal(g.observe(a,650).state,'next');
assert.equal(g.observe(exposure,780).state,'next');
assert.equal(g.observe(b,910).state,'next'); // one movement is not enough
assert.equal(g.observe(a,1040).state,'next');
assert.equal(g.observe(b,1170).state,'next');
assert.equal(g.observe(b,1300).state,'steady'); // scene changed twice
assert.equal(g.observe(b,1430).state,'steady');
assert.equal(g.observe(b,1560).state,'ready');
g.reset();assert.equal(g.observe(blank,1690).state,'focus');
console.log('Stable capture, movement rejection, exposure stability, and re-arm tests passed');
