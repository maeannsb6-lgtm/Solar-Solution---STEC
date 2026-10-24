'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright');
const origin='https://solar-solutions-ph.vercel.app',out=path.resolve('artifacts/live-navigation');
(async()=>{
 await fs.mkdir(out,{recursive:true});
 const report={origin,startedAt:new Date().toISOString(),scope:'Production desktop closing CTA via keyboard; backend writes blocked',results:[]};
 let browser;
 try {
  browser=await chromium.launch({headless:false,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  await context.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.hostname.endsWith('.supabase.co')&&!['GET','HEAD','OPTIONS'].includes(r.method()))
    return route.fulfill({status:403,contentType:'application/json',body:'{"message":"Disabled for navigation audit"}'});
   return route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  const response=await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:60000});
  assert.equal(response.status(),200);
  await page.waitForFunction(()=>document.getElementById('world')?.dataset.graphicsState==='ready',null,{timeout:120000});
  const link=page.locator('#start-with-stec a[href="./app.html"]');
  assert.equal(await link.count(),1);
  assert.match(await link.innerText(),/Start my solar assessment/);
  await link.focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(origin+'/app.html',{timeout:60000});
  await page.locator('#sec-client input[name="name"]').waitFor({state:'visible',timeout:60000});
  report.results.push({name:'desktop production closing CTA keyboard navigation',status:'passed',url:page.url(),title:await page.title()});
  await page.screenshot({path:path.join(out,'assessment-open.png'),timeout:10000}).catch(e=>report.screenshotWarning=e.message.slice(0,200));
 }catch(e){report.results.push({name:'desktop production closing CTA keyboard navigation',status:'failed',error:e.message.slice(0,1200)});}
 finally {
  report.finishedAt=new Date().toISOString();
  await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if(browser)await Promise.race([browser.close(),new Promise(r=>setTimeout(r,5000))]);
  process.exit(report.results.some(r=>r.status==='failed')?1:0);
 }
})();
