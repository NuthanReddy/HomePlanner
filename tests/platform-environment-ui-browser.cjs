'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1280,height:900}});
  const errors=[];
  await context.routeWebSocket(/.*/,()=>{});
  await context.route('**/api/v1/**',route=>route.abort());
  await context.route('**/src/platform-main.tsx*',route=>route.fulfill({contentType:'text/javascript',
    body:`import '/src/platform/platform.css';import '/src/platform/surroundings-canvas.css';import {installContextHelp} from '/src/platform/context-help.ts';
      window.disposeHelp=installContextHelp(document.getElementById('root'));`}));
  try {
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5182'}/platform.html`);
    await page.waitForFunction(()=>typeof window.disposeHelp==='function');
    await page.evaluate(async()=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {WeatherResult}=await import('/src/platform/WeatherResult.tsx');
      const {PlotResults}=await import('/src/platform/PlotResults.tsx');
      const {SurroundingsCanvas}=await import('/src/platform/SurroundingsCanvas.tsx');
      const weather={status:'ok',kind:'air-density',output:{densityKgM3:1.085628,humidityRatioKgKgDryAir:.0123367,vapourPressurePa:1860.8},
        assumptions:['Synthetic fixture; no provider request.'],weather:{records:[{temperatureC:31.6,rhPct:40,pressurePa:95670,timestamp:'2026-10-08T10:30:00Z'}],
          requestedSite:{latitude:17,longitude:78},latitude:17.01,longitude:78.01,fetchedAtUTC:'2026-10-08T10:34:00Z',
          timestampMeaning:'Modelled instant in UTC; not a historical interval.',
          source:{label:'Synthetic current model sample',elevationM:508,pressureMeaning:'Absolute surface pressure, not sea level.',
            attribution:'Synthetic source',license:'Fixture only'}}};
      function Fixture(){
        const [obstacles,setObstacles]=React.useState([]);
        window.obstacles=obstacles;
        const site={width:40,depth:60,units:'m',facing:'E',roads:{N:null,E:10,S:null,W:null},obstacles};
        return React.createElement('main',{style:{padding:20,maxWidth:1200,margin:'auto'}},
          React.createElement(PlotResults,{value:{status:'computed',messages:[],effective_road_m:9,widening_m:1.5,road_band:0,
            compounded_usable_m2:80,compounding_gain_m2:5}}),
          React.createElement(WeatherResult,{value:weather}),
          React.createElement(SurroundingsCanvas,{site,envelope:null,busy:false,
            onAdd:async object=>{if(window.rejectSaves)return false;setObstacles(previous=>[...previous.filter(item=>item.id!==object.id),object]);return true;},
            onRemove:id=>setObstacles(previous=>previous.filter(item=>item.id!==id))}));
      }
      DOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));
    });
    await page.getByRole('heading',{name:'Roads & Adjustments',exact:true}).focus();
    const help=page.getByRole('tooltip',{name:'About Roads & Adjustments'});
    await help.waitFor();
    assert.equal(await help.locator('dt').count(),5);
    assert.match(await help.innerText(),/0 = up to 12 m/);
    assert.match(await help.innerText(),/centreline assumption/);
    await page.keyboard.press('Escape');
    const weather=page.getByRole('region',{name:'Fetched Weather',exact:true});
    await weather.waitFor();
    assert.equal(await weather.locator('dl dt').count(),6);
    assert.match(await weather.innerText(),/31.6/);
    assert.match(await weather.innerText(),/1.086/);
    assert.match(await weather.innerText(),/Session-only/);
    assert.equal(await weather.locator('pre').isVisible(),false,'Raw JSON is not collapsed.');
    await weather.getByText('Technical response (JSON)',{exact:true}).click();
    assert(await weather.locator('pre').isVisible());
    await weather.getByText('Technical response (JSON)',{exact:true}).click();
    await weather.getByRole('heading',{name:'Fetched Weather',exact:true}).focus();
    await page.getByRole('tooltip',{name:'About Fetched Weather'}).waitFor();
    assert.equal(await page.getByRole('tooltip').locator('dt').count(),6);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('combobox',{name:'Object type',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Draw footprint',exact:true}).count(),0);
    const tools=page.getByRole('complementary',{name:'Surrounding object tools',exact:true});
    const inspector=page.getByRole('complementary',{name:'Surrounding object properties',exact:true});
    assert.equal(await inspector.getByRole('region',{name:'Saved objects',exact:true}).count(),1);
    assert.equal(await inspector.getByRole('region',{name:'Object Properties',exact:true}).count(),1);
    const viewControls=page.getByRole('group',{name:'Surroundings view controls',exact:true});
    assert.equal(await tools.getByRole('combobox',{name:'Surrounding extent',exact:true}).count(),1);
    assert.equal(await tools.getByRole('button',{name:'Cancel placement',exact:true}).count(),1);
    assert.equal(await page.getByLabel('Object name',{exact:true}).count(),0,'Empty properties still consume space.');
    assert.equal(await inspector.getByText('Saved Objects (0)',{exact:true}).count(),1);
    assert.equal(await inspector.getByText('Numeric placement',{exact:true}).count(),0);
    const canvas=page.getByRole('group',{name:'Interactive north-up plot, roads and surrounding objects',exact:true});
    await canvas.scrollIntoViewIfNeeded();
    const compass=page.getByLabel('North is up',{exact:true});
    const compassBefore=await compass.boundingBox(),canvasBefore=await canvas.boundingBox();
    assert(compassBefore.x>canvasBefore.x+canvasBefore.width/2&&compassBefore.y-canvasBefore.y<20,
      'Compass is not in the canvas top-right.');
    async function screen(x,y) {
      return canvas.evaluate((svg,{x,y})=>{
        const result=new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
        return {x:result.x,y:result.y};
      },{x,y});
    }
    await page.getByRole('button',{name:'Draw building',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'Draw building',exact:true}).getAttribute('aria-pressed'),'true');
    const a=await screen(-10,2),b=await screen(-5,7);
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});
    assert.equal(await page.evaluate(()=>window.obstacles.length),0,'Drawing authored before release.');
    await page.mouse.up();
    await page.waitForFunction(()=>window.obstacles.length===1);
    const saved=await page.evaluate(()=>window.obstacles[0]);
    assert.equal(saved.kind,'cuboid');
    assert.equal(saved.name,'Building');
    assert(Math.abs(saved.width_m-5)<.001&&Math.abs(saved.depth_m-5)<.001);
    assert.equal(saved.height_m,null,'Unknown height was invented.');
    assert.equal(await page.getByLabel('Object name',{exact:true}).count(),0,'Auto-save left a full empty form.');
    await canvas.scrollIntoViewIfNeeded();
    const center=await screen(-7.5,4.5);await page.mouse.click(center.x,center.y);
    await page.getByRole('button',{name:'Delete selected object',exact:true}).waitFor();
    assert.equal(await inspector.getByRole('button',{name:'Delete selected object',exact:true}).count(),1);
    assert.equal(await inspector.getByRole('button',{name:'Redraw selected footprint',exact:true}).count(),1);
    assert.equal(await tools.locator('.surroundings-selection').count(),0,'Selection-specific name is in static tools.');
    assert.equal(await page.getByLabel('Object name',{exact:true}).inputValue(),'Building');
    assert.equal(await inspector.locator('.surroundings-saved li button').evaluateAll(buttons=>buttons.every(button=>{
      const box=button.getBoundingClientRect(),parent=button.closest('section').getBoundingClientRect();
      return box.left>=parent.left&&box.right<=parent.right;
    })),true,'Saved-object buttons extend beyond their section.');
    assert.equal(await inspector.getByLabel('Object name',{exact:true}).count(),1,'Properties are not in the right pane.');
    const toolBox=await tools.boundingBox(),canvasBox=await canvas.boundingBox(),inspectorBox=await inspector.boundingBox();
    assert(canvasBox.height>=560,'Canvas is not vertically enlarged.');
    assert(toolBox.x>=canvasBox.x&&toolBox.x-canvasBox.x<20&&toolBox.y-canvasBox.y<20,
      'Object tools are not in the canvas top-left.');
    assert(inspectorBox.x>=canvasBox.x+canvasBox.width,'Properties are not right of the canvas.');
    await inspector.getByLabel('Object height (m; blank unknown)',{exact:true}).fill('12');
    await inspector.getByLabel('Footprint width (m)',{exact:true}).fill('6');
    await inspector.getByRole('button',{name:'Save object',exact:true}).click();
    await page.waitForFunction(()=>window.obstacles[0]?.height_m===12);
    assert.equal(await page.evaluate(()=>window.obstacles[0].width_m),6);
    assert(await inspector.getByRole('button',{name:'Select Building',exact:true}).isVisible(),'Saved objects are not expanded.');
    await inspector.getByRole('button',{name:'Select Building',exact:true}).click();
    assert.equal(await inspector.getByLabel('Object height (m; blank unknown)',{exact:true}).inputValue(),'12');
    await page.getByRole('button',{name:'Delete selected object',exact:true}).click();
    await page.waitForFunction(()=>window.obstacles.length===0);
    assert.equal(await page.getByRole('button',{name:'Delete selected object',exact:true}).count(),0);
    await page.getByRole('button',{name:'Draw tree canopy',exact:true}).click();
    const c=await screen(2,2),d=await screen(6,6);
    await page.mouse.click(c.x,c.y);
    assert.equal(await page.evaluate(()=>window.obstacles.length),0,'First corner saved incomplete geometry.');
    await page.mouse.click(d.x,d.y);
    await page.waitForFunction(()=>window.obstacles.length===1);
    assert.equal(await page.evaluate(()=>window.obstacles[0].kind),'tree');
    await page.getByRole('button',{name:'Draw building',exact:true}).click();
    await canvas.press('Escape');
    assert.equal(await page.evaluate(()=>window.obstacles.length),1,'Escape changed a saved object.');
    const geometry=await page.evaluate(()=>JSON.stringify(window.obstacles));
    const initialView=await canvas.getAttribute('viewBox');
    await viewControls.getByRole('button',{name:'Zoom in surroundings',exact:true}).click();
    assert.notEqual(await canvas.getAttribute('viewBox'),initialView);
    assert.equal(await viewControls.getByLabel('Surroundings zoom').innerText(),'125%');
    await viewControls.getByRole('button',{name:'Pan view',exact:true}).click();
    const beforePan=await canvas.getAttribute('viewBox');
    const panPoint=await screen(20,30);
    await page.mouse.move(panPoint.x,panPoint.y);await page.mouse.down();
    await page.mouse.move(panPoint.x+35,panPoint.y+20,{steps:5});await page.mouse.up();
    assert.notEqual(await canvas.getAttribute('viewBox'),beforePan);
    assert.equal(await page.evaluate(()=>JSON.stringify(window.obstacles)),geometry,'Camera gesture authored object geometry.');
    const compassAfter=await compass.boundingBox();
    assert.equal(compassAfter.x,compassBefore.x,'Panning moved the fixed compass.');
    await page.getByRole('button',{name:'Draw building',exact:true}).click();
    const zoomA=await screen(10,10),zoomB=await screen(15,15);
    await page.mouse.move(zoomA.x,zoomA.y);await page.mouse.down();await page.mouse.move(zoomB.x,zoomB.y,{steps:5});await page.mouse.up();
    await page.waitForFunction(()=>window.obstacles.length===2);
    const zoomDraw=await page.evaluate(()=>window.obstacles[1]);
    assert(Math.abs(zoomDraw.x-10)<.001&&Math.abs(zoomDraw.width_m-5)<.001,'Zoom/pan changed authored drawing coordinates.');
    await viewControls.getByRole('button',{name:'Fit view',exact:true}).click();
    assert.equal(await canvas.getAttribute('viewBox'),initialView);
    const beforeFullscreen=await page.evaluate(()=>JSON.stringify(window.obstacles));
    await viewControls.getByRole('button',{name:'Fullscreen surroundings',exact:true}).click();
    await page.waitForFunction(()=>document.fullscreenElement?.classList.contains('surroundings-drawing'));
    assert.equal(await canvas.count(),1,'Fullscreen recreated the canvas.');
    await viewControls.getByRole('button',{name:'Exit fullscreen',exact:true}).click();
    await page.waitForFunction(()=>!document.fullscreenElement);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(()=>JSON.stringify(window.obstacles)),beforeFullscreen,'Fullscreen changed saved objects.');
    await page.getByRole('heading',{name:'Nearby Buildings & Trees',exact:true}).scrollIntoViewIfNeeded();
    await page.getByRole('heading',{name:'Nearby Buildings & Trees',exact:true}).focus();
    const nearbyHelp=page.getByRole('tooltip',{name:'About Nearby Buildings & Trees'});
    await nearbyHelp.waitFor();
    assert.match(await nearbyHelp.innerText(),/Trees represent simplified canopy bounds/);
    assert.equal(await page.getByText('Drawing Help & Model Limits',{exact:true}).count(),0);
    await page.keyboard.press('Escape');
    const screenshotDirectory=process.env.HOMEPLANNER_SCREENSHOT_DIR;
    if(screenshotDirectory){
      await page.getByRole('region',{name:'Draw site surroundings',exact:true}).screenshot({path:require('node:path').join(screenshotDirectory,'environment-surroundings-desktop.png')});
      await weather.screenshot({path:require('node:path').join(screenshotDirectory,'environment-weather-desktop.png')});
    }
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    if(screenshotDirectory)await page.getByRole('region',{name:'Draw site surroundings',exact:true}).screenshot({path:require('node:path').join(screenshotDirectory,'environment-surroundings-mobile.png')});
    await page.evaluate(()=>{window.rejectSaves=true;});
    await page.getByRole('button',{name:'Draw tree canopy',exact:true}).click();
    const failA=await screen(12,12),failB=await screen(16,16);
    await page.mouse.click(failA.x,failA.y);await page.mouse.click(failB.x,failB.y);
    await page.getByText('Object was not saved. Review the reported error; the footprint preview is retained.',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.obstacles.length),2,'Rejected auto-save changed authored objects.');
    assert(await page.locator('[data-preview]').count(),'Rejected auto-save lost the drawn preview.');
    assert(await inspector.getByRole('heading',{name:'Buildings (1)',exact:true}).isVisible());
    assert(await inspector.getByRole('heading',{name:'Trees (1)',exact:true}).isVisible());
    const scrollContainers=await page.locator('.surroundings-palette,.surroundings-saved ul').evaluateAll(nodes=>nodes.filter(node=>{
      const style=getComputedStyle(node);
      return ['auto','scroll'].includes(style.overflowY)||['auto','scroll'].includes(style.overflowX);
    }).length);
    assert.equal(scrollContainers,0,'Surroundings still has nested scrolling panes.');
    const overflowing=await inspector.evaluate(node=>node.scrollWidth>node.clientWidth);
    assert.equal(overflowing,false,'Inspector contents need horizontal scrolling.');
    assert.deepEqual(errors,[]);
    console.log('Per-item Plot definitions, readable weather/technical disclosure, one-click object palette, draw/select/delete, unknowns and mobile width passed.');
  } finally {await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
