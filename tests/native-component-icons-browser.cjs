'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5173';
const Icons=require('../planner-component-icons.js');

async function main(){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1366,height:900}});
  await context.route('**/api/v1/**',route=>route.fulfill({status:401,body:'{}'}));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  const errors=[];
  try{
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${origin}/index.html`,{waitUntil:'commit'});
    await page.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms?.length);
    const project=await page.evaluate(()=>JSON.parse(window.HomePlanner.exportProject()));
    await page.goto(`${origin}/platform.html`,{waitUntil:'domcontentloaded'});
    await page.evaluate(async project=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {NativeDesign}=await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden=true;
      const host=document.createElement('main');host.style.cssText='padding:12px';
      document.body.append(host);window.iconsCache={document:project};
      DOM.createRoot(host).render(React.createElement(NativeDesign,{
        cache:window.iconsCache,onPlannerChange:planner=>window.iconsPlanner=planner,
      }));
    },project);
    await page.waitForFunction(()=>window.iconsPlanner&&document.querySelector('.hp-editor-object-tile'));
    const baseline=await page.evaluate(()=>window.iconsPlanner.exportProject());
    const library=page.getByRole('button',{name:'Rooms & settings',exact:true});
    if(await library.getAttribute('aria-expanded')!=='true')await library.click();
    await page.getByRole('button',{name:'Components',exact:true}).click();
    assert.deepEqual(await page.locator('.component-icon-group h3').allTextContents(),Icons.groups.map(group=>group.label));
    const types=Icons.groups.flatMap(group=>group.types);
    for(const type of types){
      const tile=page.locator(`.component-icon-grid [data-component="${type}"]`);
      assert(await tile.isVisible(),`${type} is not in the visible grouped library`);
      assert.equal(await tile.getAttribute('draggable'),'true');
      assert.equal(await tile.locator('[data-component-icon]').count(),1,`${type} lacks its shared glyph`);
      assert.equal(await tile.locator('[data-plan-tool-icon]').count(),0);
    }
    assert.equal(await page.locator('#componentPicker').getAttribute('tabindex'),'-1');
    assert.equal(await page.locator('.component-defaults').getAttribute('open'),null);
    await page.getByRole('button',{name:'Edit new Bed defaults',exact:true}).click();
    assert(await page.locator('#bedSize').isVisible());
    assert.equal(await page.evaluate(()=>window.iconsPlanner.exportProject()),baseline,
      'Opening new-placement defaults must not alter saved geometry.');
    await page.locator('.component-defaults > summary').click();
    await page.getByRole('button',{name:'Rooms',exact:true}).click();
    assert.equal(await page.locator('.native-design-library-help').getAttribute('open'),null);
    assert.equal(await page.locator('.room-programme-disclosure').getAttribute('open'),null);
    await page.getByRole('button',{name:'Expand Bedroom settings',exact:true}).click();
    await page.locator('#bedMaxW').fill('12.75');
    assert.match(await page.locator('.room-programme-disclosure > summary').textContent(),/1 pending/);
    await page.getByRole('button',{name:'Components',exact:true}).click();
    await page.getByRole('button',{name:'Rooms',exact:true}).click();
    assert.equal(await page.locator('#bedMaxW').inputValue(),'12.75');
    await page.locator('#bedMaxW').press('Escape');
    await page.getByRole('button',{name:'Close library',exact:true}).click();
    const saved=page.locator('.native-design-saved');
    if(await saved.getAttribute('open')===null)await saved.locator('summary').click();
    assert.equal(await saved.locator('summary').textContent(),
      `Saved objects (${await page.locator('.hp-editor-object-tile').count()})`);
    const tile=page.locator('.hp-editor-object-tile').first();
    const ref=JSON.parse(await tile.getAttribute('data-object-ref'));
    await tile.click();
    assert.deepEqual(await page.evaluate(()=>window.iconsPlanner.getSelection()),ref);
    assert.equal(await tile.getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#hp-editor-object-select').inputValue(),JSON.stringify(ref));
    assert.equal(await page.evaluate(()=>window.iconsPlanner.exportProject()),baseline,
      'Library navigation and Saved object selection authored the project.');
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:900});
      if(await library.getAttribute('aria-expanded')==='true')await library.click();
      await library.click();
      await page.getByRole('button',{name:'Components',exact:true}).click();
      const overflow=await page.locator('.component-icon-grid').first().evaluate(node=>
        node.scrollWidth>node.clientWidth+1);
      assert.equal(overflow,false,`Icon grid overflow at ${width}px`);
      const first=page.locator('.component-icon-grid .component-item').first();
      await first.focus();assert(await first.evaluate(node=>document.activeElement===node));
      if(process.env.HOMEPLANNER_SCREENSHOT_DIR)await page.screenshot({
        path:path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR,`component-icons-${width}.png`),
      });
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({groups:Icons.groups.length,types:types.length,viewports:[1366,390],selection:ref,unchanged:true}));
  }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
