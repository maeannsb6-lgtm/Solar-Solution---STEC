const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function setup() {
  const events = {}, scripts = [], timers = new Set();
  const window = {STEC_GOOGLE_MAPS_API_KEY:'test-key',
    addEventListener(n,f){events[n]=f;}, removeEventListener(n){delete events[n];},
    dispatchEvent(e){events[e.type]?.();}};
  const document = {getElementById:()=>null,querySelector:()=>true,
    createElement:()=>({}),head:{appendChild:s=>scripts.push(s)}};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../google-maps-loader.js'),'utf8'),
    {window,document,Promise,Event:class {constructor(type){this.type=type;}},
     setTimeout:f=>{timers.add(f);return f;},clearTimeout:f=>timers.delete(f)});
  return {window,scripts,timers};
}
test('Maps loader waits for the async callback and usable constructors',async()=>{
  const {window,scripts}=setup();
  let settled=false;
  const result=window.STECMaps.load().then(ok=>{settled=true;return ok;});
  window.google={maps:{}};
  await Promise.resolve();
  assert.equal(settled,false);
  assert.match(scripts[0].src,/callback=__stecMapsReady/);
  window.google.maps={Map:function(){},Marker:function(){},Geocoder:function(){},places:{Autocomplete:function(){}}};
  window.__stecMapsReady();
  assert.equal(await result,true);
});
test('Maps authorization failure and timeout resolve false',async()=>{
  const a=setup(), first=a.window.STECMaps.load();
  a.window.gm_authFailure();
  assert.equal(await first,false);
  assert.equal(a.window.STECMaps.hasAuthFailed(),true);
  const b=setup(), second=b.window.STECMaps.load();
  [...b.timers][0]();
  assert.equal(await second,false);
});
