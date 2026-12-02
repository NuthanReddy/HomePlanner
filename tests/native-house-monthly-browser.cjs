'use strict';
const assert=require('node:assert/strict');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5173';

async function main(){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1366,height:900}});
  const errors=[],requests=[];
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  await context.route('**/api/v1/**',route=>{requests.push(route.request().url());return route.abort();});
  await context.route('**/src/platform-main.tsx*',route=>route.fulfill({contentType:'text/javascript',body:"import '/src/platform/platform.css';import '/src/platform/analysis-surface.css'"}));
  try{
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    const classic=await context.newPage();
    await classic.goto(`${origin}/index.html`,{waitUntil:'domcontentloaded',timeout:120000});
    await classic.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms.length>0,null,{timeout:120000});
    const project=await classic.evaluate(()=>JSON.parse(HomePlanner.exportProject()));
    await classic.close();
    await page.goto(`${origin}/platform.html`,{waitUntil:'domcontentloaded'});
    await page.evaluate(async project=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {NativeDesign}=await import('/src/platform/NativeDesign.tsx');
      const {HouseSunStudy}=await import('/src/platform/HouseSunStudy.tsx');
      const record={project_id:'monthly-fixture',version:1,document:{site:{
        latitude:17.3262,longitude:78.5916,time_zone:'Asia/Kolkata',units:'m',width:100,depth:100,obstacles:[],
      }}};
      const cache={document:project};
      function Fixture(){
        const [planner,setPlanner]=React.useState(null),[date,setDate]=React.useState('2026-09-15');
        window.monthlyDate=setDate;
        return React.createElement('main',{className:'analysis-surface',style:{maxWidth:1200,padding:16,margin:'auto'}},
          React.createElement('div',{hidden:true},React.createElement(NativeDesign,{cache,
            onPlannerChange:value=>{window.monthlyPlanner=value;setPlanner(value)}})),
          React.createElement(HouseSunStudy,{planner,record,date}));
      }
      DOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));
    },project);
    await page.waitForFunction(()=>!!window.monthlyPlanner);
    const scope=page.getByRole('region',{name:'Whole house direct sunlight and shading',exact:true});
    await scope.getByRole('combobox',{name:/^House obstruction source/}).selectOption('legacy').catch(async error=>{
      throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
    });
    for(const side of ['front','right','rear','left'])await scope.getByLabel(`${side} neighbour state`,{exact:true}).selectOption('clear');
    await scope.getByRole('checkbox',{name:/I reviewed/}).check();
    const before=await page.evaluate(()=>monthlyPlanner.exportProject());
    const run=scope.getByRole('button',{name:'Compare house monthly 09 / 12 / 15',exact:true});
    await run.click();
    const output=scope.getByRole('region',{name:'Monthly house sunlight snapshots',exact:true});
    await output.waitFor();
    assert.match(await output.innerText(),/36 calculated local-clock snapshots/);
    assert.match(await output.innerText(),/2026-01-21T03:30:00.000Z/);
    await output.getByRole('combobox',{name:/^Monthly snapshot display/}).selectOption('09');
    assert.match(await output.innerText(),/2026-09-21/);
    assert.equal(await page.evaluate(()=>monthlyPlanner.exportProject()),before);
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Monthly results overflow mobile page.');
    await scope.getByRole('button',{name:'Calculate house direct sun hours',exact:true}).click();
    await scope.getByRole('slider',{name:'House direct sun time trend',exact:true}).waitFor();
    assert.equal(await output.isVisible(),true,'Daily run lost current monthly results.');
    assert.equal(await page.evaluate(()=>monthlyPlanner.exportProject()),before);
    await page.evaluate(()=>monthlyDate('2026-09-16'));
    await output.waitFor({state:'detached'});
    assert.equal(await scope.getByRole('slider').count(),0,'Changed date retained stale daily result.');
    await scope.getByRole('checkbox',{name:/I reviewed/}).check();
    await run.click();
    await scope.getByRole('button',{name:'Clear house result / cancel',exact:true}).click();
    await page.waitForTimeout(400);
    assert.equal(await output.count(),0,'Cancelled monthly result attached late.');
    await run.click();
    await output.waitFor();
    const changed=await page.evaluate(()=>{
      const old=monthlyPlanner.getScenes()[0].obstacles.length;
      monthlyPlanner.execute({type:'set-obstacles',value:[...monthlyPlanner.getProject().obstacles,
        {id:'monthly-caster',type:'building',label:'Disposable shade fixture',x:0,y:0,w:1,h:1,heightM:4,baseM:0,transmittance:0}]});
      return {old,next:monthlyPlanner.getScenes()[0].obstacles.length};
    });
    assert.notEqual(changed.next,changed.old,'Fixture command did not change actual geometry.');
    await output.waitFor({state:'detached'}).catch(async error=>{
      throw new Error(`${error.message}\n${JSON.stringify(changed)}\n${await scope.getAttribute('data-geometry-update')}\n${errors.join('\n')}`);
    });
    await page.evaluate(()=>monthlyPlanner.undo());
    const restored=await page.evaluate(()=>JSON.parse(monthlyPlanner.exportProject())),original=JSON.parse(before);
    assert.deepEqual(restored.obstacles,original.obstacles,'Undo did not restore original obstacle source.');
    assert.deepEqual(restored.legacy.context.plan,original.legacy.context.plan,'Undo changed authored room/opening/furniture geometry.');
    assert.equal(restored.id,original.id);
    assert.equal(await output.count(),0,'Undo silently reran monthly analysis.');
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log('Native monthly Solar: explicit 36 snapshots, daily coexistence, display-only month, date/stale/cancel/Undo, mobile and no API/project writes passed.');
  }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1});
