'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function harness({failRender=false}={}) {
  const handlers={}, events=[], notices=[], calls=[];
  const element={dataset:{},addEventListener:(name,handler)=>handlers[name]=handler};
  const context={t:{domElement:element,shadowMap:{}},e:element,
    contextLost:false,me:42,re:{autoRotate:true},p:{setEnvSize:()=>calls.push('environment'),sun:{shadow:{map:{dispose(){calls.push('shadow');}}}}},
    r:()=>({envSize:128}),c:{renderTarget1:{dispose(){calls.push('target1');}},renderTarget2:{dispose(){calls.push('target2');}}},
    renderSize:{width:1440},U:{last:0},performance:{now:()=>123},h:()=>calls.push('resize'),
    ie:()=>{calls.push('render');if(failRender)throw Error('GPU unavailable');},
    Se:false,Te(){},requestAnimationFrame:()=>{calls.push('start');return 43;},
    cancelAnimationFrame:id=>calls.push('cancel:'+id),window:{dispatchEvent:e=>events.push(e.type)},
    CustomEvent:class {constructor(type){this.type=type;}},Po:s=>notices.push(s),console:{error(){}}};
  const start=html.indexOf('t.domElement.addEventListener("webglcontextlost"');
  const end=html.indexOf('addEventListener("pagehide"',start);
  assert(start>=0&&end>start);
  vm.runInNewContext(html.slice(start,end).replace(/,\s*$/,';'),context);
  return {handlers,context,events,notices,calls};
}
test('context loss disables the explorer and restoration rebuilds resources before resuming once',()=>{
  const h=harness();
  let prevented=false;
  h.handlers.webglcontextlost({preventDefault(){prevented=true;}});
  assert(prevented);
  assert.equal(h.context.contextLost,true);
  assert.equal(h.context.e.dataset.graphicsState,'lost');
  assert.equal(h.context.re.autoRotate,false);
  assert.deepEqual(h.events,['stec:house-error']);
  h.handlers.webglcontextrestored();
  assert.equal(h.context.contextLost,false);
  assert.equal(h.context.e.dataset.graphicsState,'ready');
  assert.deepEqual(h.events,['stec:house-error','stec:house-ready']);
  assert(h.calls.indexOf('environment')<h.calls.indexOf('render'));
  assert(h.calls.indexOf('render')<h.calls.indexOf('start'));
  h.handlers.webglcontextrestored();
  assert.equal(h.calls.filter(c=>c==='start').length,1);
});
test('a failed graphics restoration keeps controls unavailable and does not restart the loop',()=>{
  const h=harness({failRender:true});
  h.handlers.webglcontextlost({preventDefault(){}});
  h.handlers.webglcontextrestored();
  assert.equal(h.context.contextLost,true);
  assert(!h.events.includes('stec:house-ready'));
  assert(!h.calls.includes('start'));
  assert.match(h.notices.at(-1),/Reload/);
});
test('adaptive quality tuning does not resize an unchanged canvas or composer',()=>{
  const calls=[];
  const c={setPixelRatio:()=>calls.push('composerRatio'),setSize:()=>calls.push('composerSize')};
  const context={innerWidth:1440,innerHeight:900,devicePixelRatio:1,o:()=>2,s:{scale:1},
    t:{setPixelRatio:()=>calls.push('ratio'),setSize:()=>calls.push('size')},
    l:{},c:null,updateFraming(){}};
  const start=html.indexOf('  let renderSize =');
  const end=html.indexOf('  i.set(.12, "Building materials")',start);
  assert(start>=0&&end>start);
  vm.createContext(context);
  vm.runInContext(html.slice(start,end),context);
  context.h();context.h();
  assert.equal(calls.filter(c=>c==='size').length,1);
  context.c=c;context.h();context.h();
  assert.equal(calls.filter(c=>c==='composerSize').length,1);
  context.innerWidth=1200;context.h();
  assert.equal(calls.filter(c=>c==='size').length,2);
  assert.equal(calls.filter(c=>c==='composerSize').length,2);
});
