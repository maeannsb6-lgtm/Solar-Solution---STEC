'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const ORIGIN = 'https://solar-solutions-ph.vercel.app';
const out = path.resolve('artifacts/live-site');
const report = { origin: ORIGIN, startedAt: new Date().toISOString(),
  scope: 'Live public frontend in remote Chromium; writes isolated. No logged-in admin, email delivery or Google consent tested.',
  results: [], interceptedWrites: {}, pages: [], warnings: [] };
let browser;
function safeUrl(value) { try { const u = new URL(value); return u.origin + u.pathname; } catch { return String(value).slice(0,160); } }
function clean(value) { return String(value).replace(/https?:\/\/[^\s"'<>]+/g, safeUrl).slice(0,600); }
async function check(page, name, action) {
  try {
    await fs.writeFile(path.join(out,'report.json'),JSON.stringify({...report,activeCheck:name},null,2));
    const detail = await action();
    report.results.push({name,status:'passed',detail});
    console.log('STEC_RESULT '+JSON.stringify({name,status:'passed'}));
    return true;
  }
  catch(error) {
    const file = name.replace(/[^a-z0-9-]/gi,'-').toLowerCase() + '-failure.png';
    await page.screenshot({path:path.join(out,file),fullPage:false,animations:'disabled',timeout:10000}).catch(()=>{});
    report.results.push({name,status:'failed',error:clean(error.message),screenshot:file,
      visibleButtons:await page.locator('button:visible').allTextContents().catch(()=>[]),
      alerts:await page.locator('[role=alert]:visible').allTextContents().catch(()=>[]),
      scene:await page.evaluate(()=>({state:window.STECHousePreview?.getState(),graphics:document.getElementById('world')?.dataset.graphicsState,body:document.body.className,explorer:document.getElementById('solar-packages')?.getBoundingClientRect().toJSON(),closing:document.getElementById('start-with-stec')?.getBoundingClientRect().toJSON()})).catch(()=>null),
      visibleText:(await page.locator('body').innerText().catch(()=>'' )).slice(0,6000)});
    console.log('STEC_RESULT '+JSON.stringify(report.results.at(-1)));
    return false;
  }
}
const skippedScreenshots = new WeakSet();
async function shot(page, name) {
  if(skippedScreenshots.has(page))return;
  try {
    const jpeg=await page.screenshot({type:'jpeg',quality:45,fullPage:false,animations:'allow',timeout:5000});
    await fs.writeFile(path.join(out,name+'.jpg'),jpeg);
    if(['desktop-homepage','mobile-3d-controls','desktop-option-review','mobile-format-selection'].includes(name))
      console.log('STEC_SCREENSHOT '+name+' '+jpeg.toString('base64'));
  }catch(error){
    skippedScreenshots.add(page);
    report.warnings.push({name:'screenshot '+name,message:clean(error.message)});
  }
}
async function clickPackage(page,kw) {
  const selector='[data-house-package="'+kw+'"]';
  await page.locator(selector).evaluate(el=>el.scrollIntoView({behavior:'instant',block:'center'}));
  const point=await page.evaluate(selector=>{
    const el=document.querySelector(selector),r=el.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
    return {x,y,hit:hit===el||el.contains(hit)};
  },selector);
  assert(point.hit,'Package button is obscured: '+kw);
  await page.mouse.click(point.x,point.y);
}
async function overflow(page) {
  return page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
}
async function contextFor(viewport) {
  const context = await browser.newContext({viewport,reducedMotion:'reduce'});
  await context.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url()), method = req.method();
    const count = key => report.interceptedWrites[key] = (report.interceptedWrites[key]||0)+1;
    if (u.hostname.endsWith('.supabase.co') && !['GET','HEAD','OPTIONS'].includes(method)) {
      const rpc = u.pathname.match(/\/rest\/v1\/rpc\/([^/]+)/);
      if (rpc) {
        const name = rpc[1];
        if (name === 'create_project') {
          count(name);
          return route.fulfill({status:200,contentType:'application/json',
            body:JSON.stringify([{id:'00000000-0000-4000-8000-000000000001',access_token:'isolated-live-ui-audit',project_code:'QA-UI-NOT-SAVED'}])});
        }
        if (!/^(get_|engineering_config_version$|boq_snapshot_fingerprint$|is_active_admin$)/.test(name)) {
          count(name);
          return route.fulfill({status:200,contentType:'application/json',body:'true'});
        }
      }
      if (u.pathname.includes('/functions/v1/client-monitoring')) {
        let body={};try{body=req.postDataJSON();}catch{}
        if(body.mode==='sync') {
          count('monitoring-sync');
          return route.fulfill({status:200,contentType:'application/json',
            body:JSON.stringify({ok:true,queued:false,message:'Isolated frontend audit; persistence disabled.'})});
        }
      }
      if (u.pathname.includes('/functions/v1/send-proposal-email') || u.pathname.includes('/storage/v1/')) {
        count('blocked-delivery-or-upload');
        return route.fulfill({status:403,contentType:'application/json',body:'{"message":"Disabled for frontend audit"}'});
      }
    }
    return route.continue();
  });
  return context;
}
async function openPage(context) {
  const page=await context.newPage(), errors=[], badAssets=[];
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(45000);
  page.on('console',m=>{if(m.type()==='error')report.warnings.push({name:'browser console',message:clean(m.text())});});
  page.on('pageerror',e=>errors.push(clean(e.message)));
  page.on('response',r=>{
    const u=new URL(r.url());
    if(r.status()>=400 && (u.hostname.endsWith('.supabase.co')||u.hostname.endsWith('.googleapis.com')))
      report.warnings.push({name:'external HTTP '+r.status(),message:safeUrl(r.url())});
    if(u.origin===ORIGIN && r.status()>=400 && /\.(js|css|png|webp)$/.test(u.pathname))
      badAssets.push({url:safeUrl(r.url()),status:r.status()});
  });
  return {page,errors,badAssets};
}
async function publicSite(name, viewport) {
  const context=await contextFor(viewport);
  const {page,errors,badAssets}=await openPage(context);
  try {
    if(!await check(page,name+' homepage',async()=>{
      const response=await page.goto(ORIGIN+'/',{waitUntil:'domcontentloaded'});
      assert.equal(response.status(),200);
      await page.locator('#solar-packages').waitFor({state:'visible',timeout:60000});
      await page.waitForFunction(()=>document.getElementById('world')?.dataset.graphicsState==='ready',null,{timeout:120000});
      await shot(page,name+'-homepage');
      assert(await overflow(page)<=2,'Horizontal document overflow');
      const links=await page.locator('a[href]').evaluateAll(nodes=>nodes.map(a=>a.href));
      report.pages.push({viewport:name,route:'/',title:await page.title(),links:links.filter(h=>h.startsWith(ORIGIN))});
    })) return;

    await check(page,name+' hero 3D navigation',async()=>{
      await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));
      await page.locator('#orbitToggle').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.getElementById('orbitToggle').getAttribute('aria-pressed')==='true');
      for(const id of ['rotLeft','rotRight','rotUp','rotDown','zoomIn','zoomOut','overviewView','resetView']) {
        await page.locator('#'+id).focus(); await page.keyboard.press('Enter');
      }
      await page.locator('#autoOrbit').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.getElementById('autoOrbit').getAttribute('aria-pressed')==='true');
      await page.locator('#autoOrbit').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.getElementById('autoOrbit').getAttribute('aria-pressed')==='false');
      if(await page.locator('#orbitToggle').getAttribute('aria-pressed')==='true') {
        await page.locator('#orbitToggle').focus(); await page.keyboard.press('Enter');
        await page.waitForFunction(()=>document.getElementById('orbitToggle').getAttribute('aria-pressed')==='false');
      }
    });
    await check(page,name+' live 3D package keyboard controls',async()=>{
      await page.waitForFunction(()=>window.STECHousePreview && document.querySelector('#solar-packages.house-ready'),null,{timeout:60000});
      await page.locator('#solar-packages').evaluate(el=>el.scrollIntoView({behavior:'instant',block:'start'}));
      assert(await page.locator('#world').isVisible());
      for(const [kw,panels] of [[3,5],[6,10],[10,16]]) {
        await page.locator('[data-house-package="'+kw+'"]').focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(x=>{const s=window.STECHousePreview.getState();return s.kw===x.kw&&s.panelCount===x.panels;},{kw,panels});
        assert.equal(await page.locator('[data-house-package="'+kw+'"]').getAttribute('aria-pressed'),'true');
      }
      await page.locator('#package-transparency').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>window.STECHousePreview.getState().utilityOpen);
      await page.locator('[data-house-focus="wiring"]').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>window.STECHousePreview.getState().focus==='wiring');
      await page.locator('#package-auto-rotate').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>window.STECHousePreview.getState().rotating);
      await page.locator('#package-reset').focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(()=>{const s=window.STECHousePreview.getState();return !s.rotating&&!s.utilityOpen&&s.focus==='house';});
      report.pages.push({viewport:name,route:'/',stage:'3d-keyboard-controls',state:await page.evaluate(()=>window.STECHousePreview.getState())});
      assert.equal(await page.locator('#world').getAttribute('data-graphics-state'),'ready');
      await shot(page,name+'-3d-controls');
      
    });
    await check(page,name+' homepage anchor navigation',async()=>{
      for(const id of ['story','solar-packages','start-with-stec']) {
        const link=page.locator('a[href="#'+id+'"]:visible').last();
        if(await link.count()) {
          await link.focus();
          await page.keyboard.press('Enter');
          await page.waitForFunction(target=>{const el=document.getElementById(target);if(!el)return false;const r=el.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0;},id);
        }
        assert(await page.locator('#'+id).count(), 'Anchor target missing: '+id);
      }
    });
    await check(page,name+' start-assessment link',async()=>{
      await page.locator('a[href="./app.html"]:visible').last().click({noWaitAfter:true});
      await page.waitForURL('**/app.html');
      await page.locator('input[name="name"]').waitFor({state:'visible',timeout:60000});
    });
    for(const [route,heading] of [['/privacy.html',/Privacy Policy/i],['/terms.html',/Portal Terms/i]]) {
      await check(page,name+' '+route,async()=>{
        const response=await page.goto(ORIGIN+route,{waitUntil:'domcontentloaded'});
        assert.equal(response.status(),200);
        assert.match(await page.locator('h1').innerText(),heading);
        assert(await overflow(page)<=2,'Horizontal overflow on '+route);
        await shot(page,name+'-'+route.slice(1).replace('.html',''));
      });
    }
    await check(page,name+' public assets and JavaScript',async()=>{
      assert.deepEqual(badAssets,[],'Required deployed asset failed');
      assert.deepEqual(errors,[],'Uncaught browser exception');
    });
  } finally { await Promise.race([context.close(),new Promise(resolve=>setTimeout(resolve,5000))]); }
}
async function appFlow(name, viewport) {
  const context=await contextFor(viewport);
  const {page,errors,badAssets}=await openPage(context);
  try {
    if(!await check(page,name+' app initial load',async()=>{
      const response=await page.goto(ORIGIN+'/app.html',{waitUntil:'domcontentloaded'});
      assert.equal(response.status(),200);
      await page.locator('#sec-client input[name="name"]').waitFor({state:'visible',timeout:60000});
      assert(await overflow(page)<=2,'Initial app horizontal overflow');
      await shot(page,name+'-client');
      await page.waitForFunction(()=>{const a=document.getElementById('stec-location-search');return a&&!a.disabled&&document.querySelector('#stec-location-fallback-map .leaflet-pane');},null,{timeout:30000});
      report.pages.push({viewport:name,route:'/app.html',stage:'location-fallback',addressEnabled:true,interactiveFallbackMap:true});
      const dismiss=page.getByRole('button',{name:'Dismiss Sol introduction',exact:true});
      if(await dismiss.isVisible())await dismiss.click();
    }))return;
    await check(page,name+' staff sign-in boundary',async()=>{
      let staff=page.getByRole('button',{name:'Staff sign in / Engineering',exact:true});
      if(!await staff.isVisible()) {
        const menu=page.locator('button:visible').filter({hasText:/^(☰|More)$/}).first();
        await menu.click();
      }
      await staff.click();
      await page.locator('input[type="password"]:visible').waitFor({timeout:15000});
      await shot(page,name+'-staff-sign-in');
      assert.equal(await page.locator('input[type="password"]:visible').getAttribute('type'),'password');
      assert.equal(await page.getByRole('button',{name:'Clients & Proposals',exact:true}).isVisible(),false);
    });
    await page.goto(ORIGIN+'/app.html',{waitUntil:'domcontentloaded'});
    await page.locator('#sec-client').waitFor({state:'visible',timeout:60000});
    const dismiss=page.getByRole('button',{name:'Dismiss Sol introduction',exact:true});
    await dismiss.waitFor({state:'visible',timeout:10000}).then(()=>dismiss.click()).catch(()=>{});
    if(!await check(page,name+' required contact validation',async()=>{
      await page.getByRole('button',{name:'Continue to Energy Profile →',exact:true}).click();
      await page.getByText('Enter a valid 11-digit mobile number.',{exact:true}).waitFor({state:'visible'});
      await page.waitForFunction(()=>{const t=document.querySelector('#sec-client').innerText;return /Email is required\.|Enter a valid email address\./.test(t);});
      if(process.env.GITHUB_REF==='refs/heads/main') {
        assert.equal(await page.locator('#client-field-phone').getAttribute('aria-invalid'),'true');
        assert.equal(await page.locator('#client-field-email').getAttribute('aria-invalid'),'true');
      }
      await page.locator('#client-field-phone').fill('123');
      await page.locator('#client-field-email').fill('invalid');
      await page.getByRole('button',{name:'Continue to Energy Profile →',exact:true}).click();
      await page.getByText('Enter a valid 11-digit mobile number.',{exact:true}).waitFor({state:'visible'});
      await page.waitForFunction(()=>{const t=document.querySelector('#sec-client').innerText;return /Email is required\.|Enter a valid email address\./.test(t);});
      if(process.env.GITHUB_REF==='refs/heads/main') {
        assert.equal(await page.locator('#client-field-phone').getAttribute('aria-invalid'),'true');
        assert.equal(await page.locator('#client-field-email').getAttribute('aria-invalid'),'true');
      }
      await shot(page,name+'-contact-validation');
    }))return;
    if(!await check(page,name+' client to energy',async()=>{
      await page.locator('input[name="name"]').fill('STEC isolated UI audit');
      await page.locator('input[name="project"]').fill('Automated test - not saved');
      await page.locator('#client-field-phone').fill('09000000000');
      await page.locator('#client-field-email').fill('stec-live-audit@example.invalid');
      await page.locator('#client-field-email').press('Tab');
      await page.getByRole('button',{name:'Continue to Energy Profile →',exact:true}).click();
      await page.locator('#sec-energy').waitFor({state:'visible',timeout:15000});
      const bills=page.locator('#sec-energy input[type="number"][data-index]');
      assert(await bills.count()>0,'Monthly-bill controls missing');
      for(let i=0;i<await bills.count();i++)await bills.nth(i).fill('4000');
      await bills.last().press('Tab');
      const load=page.locator('input[aria-describedby="backup-load-help backup-load-error"]:visible');
      if(await load.count())await load.fill('2');
      await shot(page,name+'-energy');
      assert(await overflow(page)<=2,'Energy Profile horizontal overflow');
    }))return;
    if(!await check(page,name+' optional technical inspection',async()=>{
      await page.getByRole('button',{name:'Continue to Technical Inspection →',exact:true}).click();
      await page.locator('#sec-technical').waitFor({state:'visible',timeout:15000});
      await shot(page,name+'-technical');
      await page.getByRole('button',{name:'Skip Technical Inspection',exact:true}).click();
      await page.locator('#sec-configuration').waitFor({state:'visible',timeout:15000});
    }))return;
    await check(page,name+' configuration editor',async()=>{
      await shot(page,name+'-configuration');
      const recommended=page.getByRole('button',{name:'+ Add Recommended Option',exact:true});
      assert(await recommended.isVisible(),'Recommended option is unavailable with valid bill inputs');
      await recommended.click();
      await shot(page,name+'-option-editor');
      report.pages.push({viewport:name,route:'/app.html',stage:'configuration-editor',
        text:(await page.locator('#sec-configuration').innerText()).slice(0,5000),
        buttons:await page.locator('#sec-configuration button:visible').allTextContents()});
      const critical=page.getByRole('radiogroup',{name:'Critical loads',exact:true});
      if(await critical.isVisible())await critical.getByRole('radio',{name:/^No\b/}).click();
      await page.getByRole('button',{name:'Next: Choose Capacity →',exact:true}).click();
      const useRecommended=page.getByRole('button',{name:'Use Recommended System',exact:true});
      if(await useRecommended.isVisible())await useRecommended.click();
      await page.getByRole('button',{name:'Next: Configure Components →',exact:true}).click();
      const acknowledge=page.getByRole('button',{name:'I understand — continue',exact:true});
      if(await acknowledge.isVisible())await acknowledge.click();
      const intro=page.getByRole('button',{name:'Dismiss Sol introduction',exact:true});
      if(await intro.isVisible())await intro.click();
      await page.getByRole('button',{name:'Next: Review Option →',exact:true}).click();
      await page.getByRole('button',{name:'Save & Continue to Proposal',exact:true}).waitFor({state:'visible',timeout:30000});
      await shot(page,name+'-option-review');
      report.pages.push({viewport:name,route:'/app.html',stage:'option-review',text:(await page.locator('#sec-configuration').innerText()).slice(0,6000)});
      await page.getByRole('button',{name:'Save & Continue to Proposal',exact:true}).click();
      await page.getByRole('button',{name:'+ Add Recommended Option',exact:true}).waitFor({state:'visible',timeout:30000});
      await page.getByRole('button',{name:'Continue →',exact:true}).click();
      await page.locator('#sec-finance').waitFor({state:'visible'});
      await shot(page,name+'-finance');
      await page.getByRole('button',{name:'Continue to Recommendation & Final Review →',exact:true}).click();
      await page.locator('#sec-recommendation').waitFor({state:'visible'});
      await shot(page,name+'-recommendation');
      await page.locator('#sec-recommendation').getByRole('button',{name:'Generate Proposal →',exact:true}).first().click();
      await page.locator('#sec-generate').waitFor({state:'visible'});
      await page.locator('#select-visual-proposal-btn').click();
      await page.locator('#select-comparison-proposal-btn').click();
      const launch=page.getByRole('button',{name:'Open Sol, your AI solar engineer',exact:true});
      if(await launch.isVisible()) {
        await launch.click();
        const close=page.getByRole('button',{name:'Close assistant',exact:true});
        await close.waitFor({state:'visible'});await close.click();
      }
      await shot(page,name+'-format-selection');
      report.pages.push({viewport:name,route:'/app.html',stage:'format-selection',
        buttons:await page.locator('#sec-generate button:visible').allTextContents()});

    });
    await check(page,name+' app assets and JavaScript',async()=>{
      assert.deepEqual(badAssets,[]);
      assert.deepEqual(errors,[]);
    });
  }finally{await Promise.race([context.close(),new Promise(resolve=>setTimeout(resolve,5000))]);}
}
(async()=>{
  await fs.mkdir(out,{recursive:true});
  const deadline=setTimeout(async()=>{
    report.results.push({name:'runtime deadline',status:'failed',error:'Eight-minute live audit deadline reached; partial results retained.'});
    await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
    process.exit(1);
  },480000);
  deadline.unref();
  try{
    if(process.env.GITHUB_REF==='refs/heads/main') {
      const end=Date.now()+180000;
      while(true) {
        const response=await fetch(ORIGIN+'/app.html',{headers:{'Cache-Control':'no-cache'}});
        const html=await response.text();
        if(response.ok&&html.includes('aria-describedby="{{ clientPhoneErrorDescriptionId }}"')) {
          const landing=await fetch(ORIGIN+'/',{headers:{'Cache-Control':'no-cache'}});
          if(landing.ok&&(await landing.text()).includes("e.dataset.graphicsState = 'ready'"))break;
        }
        if(Date.now()>end)throw new Error('Production has not served the contact accessibility update');
        await new Promise(resolve=>setTimeout(resolve,5000));
      }
    }
    browser=await chromium.launch({headless:false,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    for(const [name,viewport] of [['desktop',{width:1440,height:900}],['mobile',{width:390,height:844}]]) {
      await publicSite(name,viewport);
      await appFlow(name,viewport);
    }
    const context=await contextFor({width:1200,height:800});
    const {page}=await openPage(context);
    await check(page,'verification file deployed',async()=>{
      const r=await context.request.get(ORIGIN+'/google1ca39b011efb4d9d.html');
      assert.equal(r.status(),200);
      assert.equal((await r.text()).trim(),'google-site-verification: google1ca39b011efb4d9d.html');
    });
    await Promise.race([context.close(),new Promise(resolve=>setTimeout(resolve,5000))]);
  }catch(error){report.results.push({name:'audit runtime',status:'failed',error:clean(error.message)});}
  finally{
    report.finishedAt=new Date().toISOString();
    report.failed=report.results.filter(r=>r.status==='failed').length;
    await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
    clearTimeout(deadline);
    if(browser)await Promise.race([browser.close(),new Promise(resolve=>setTimeout(resolve,10000))]);
    await new Promise(resolve=>process.stdout.write('STEC_AUDIT_FINISHED\\n',resolve));
    process.exit(report.failed?1:0);
  }
})();
