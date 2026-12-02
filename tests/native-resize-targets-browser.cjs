'use strict';

const assert=require('node:assert/strict');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5175';

async function main(){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1366,height:900}});
  context.setDefaultNavigationTimeout(120000);
  const errors=[];
  await context.route('**/api/v1/**',route=>route.fulfill({
    status:401,contentType:'application/json',body:'{"detail":"Isolated resize fixture"}'
  }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  try{
    const legacy=await context.newPage();
    await legacy.goto(`${origin}/index.html`,{waitUntil:'domcontentloaded'});
    await legacy.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms?.length>0,null,{timeout:120000});
    const project=await legacy.evaluate(()=>JSON.parse(window.HomePlanner.exportProject()));
    await legacy.close();
    const page=await context.newPage();
    await page.routeWebSocket('**/*',socket=>socket.close());
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${origin}/platform.html`,{waitUntil:'domcontentloaded'});
    await page.evaluate(async project=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {NativeDesign}=await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden=true;
      const host=document.createElement('main');
      host.style.cssText='padding:16px;max-width:1200px;margin:auto';
      document.body.append(host);
      DOM.createRoot(host).render(React.createElement(NativeDesign,{
        cache:{document:project},onPlannerChange:planner=>{window.nativePlanner=planner;}
      }));
    },project);
    await page.waitForFunction(()=>window.nativePlanner&&document.querySelector('#hp-editor-object-select'));
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({
      kind:'room',id:`${project.activeFloorId}:bed-1`
    }));
    const baseline=await page.evaluate(()=>({
      revision:window.nativePlanner.getProject().revision,
      legacy:window.nativePlanner.getProject().legacy
    }));
    async function hitBands(){
      for(const name of ['Close library','Close properties']){
        const close=page.getByRole('button',{name,exact:true});
        if(await close.isVisible())await close.click();
      }
      await page.locator('#roomPlan').scrollIntoViewIfNeeded();
      const result=await page.evaluate(()=>{
        const group=document.querySelector('[data-selected-resize="bed-1"]');
        if(!group)return {error:'Selected resize overlay is absent.'};
        return [...group.querySelectorAll('.room-resize')].map(line=>{
          const matrix=line.getScreenCTM(),x1=+line.getAttribute('x1'),y1=+line.getAttribute('y1');
          const x2=+line.getAttribute('x2'),y2=+line.getAttribute('y2');
          const a=new DOMPoint(x1,y1).matrixTransform(matrix),b=new DOMPoint(x2,y2).matrixTransform(matrix);
          const direction=['N','E'].includes(line.dataset.edge)?-1:1;
          const length=Math.hypot(b.x-a.x,b.y-a.y),nx=direction*-(b.y-a.y)/length,ny=direction*(b.x-a.x)/length;
          const misses=[];
          for(const t of [.5,.3,.7]){
            const center={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
            const points=[1,5,10].map(offset=>({x:center.x+nx*offset,y:center.y+ny*offset}));
            if(points.every(p=>{
              const hit=document.elementFromPoint(p.x,p.y)?.closest('.room-resize');
              return hit?.dataset.roomId==='bed-1'&&hit.dataset.edge===line.dataset.edge;
            }))return {edge:line.dataset.edge,point:points[2],nx,ny,ok:true};
            misses.push(points.map(p=>({point:p,hit:document.elementFromPoint(p.x,p.y)?.outerHTML.slice(0,250)})));
          }
          return {edge:line.dataset.edge,ok:false,misses};
        });
      });
      assert(Array.isArray(result),JSON.stringify(result));
      assert.equal(result.length,4);
      for(const edge of result)assert(edge.ok,`Cannot grab ${edge.edge} edge 10px outside its centreline: ${JSON.stringify(edge)}`);
      return result;
    }
    await hitBands();
    await page.getByRole('button',{name:'Zoom out',exact:true}).click();
    await hitBands();
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await page.getByRole('button',{name:'Fullscreen',exact:true}).click();
    await page.waitForFunction(()=>!!document.fullscreenElement);
    const edges=await hitBands(),south=edges.find(edge=>edge.edge==='S');
    await page.mouse.move(south.point.x,south.point.y);
    await page.mouse.down();
    await page.mouse.move(south.point.x-south.nx*18,south.point.y-south.ny*18,{steps:4});
    assert.equal(await page.evaluate(()=>window.nativePlanner.getProject().revision),baseline.revision,
      'Resize preview authored the project.');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>window.nativePlanner.getProject().revision),baseline.revision,
      'Escape committed resize.');
    const current=(await hitBands()).find(edge=>edge.edge==='S');
    await page.mouse.move(current.point.x,current.point.y);
    await page.mouse.down();
    await page.mouse.move(current.point.x-current.nx*18,current.point.y-current.ny*18,{steps:4});
    await page.mouse.up();
    await page.waitForFunction(revision=>window.nativePlanner.getProject().revision===revision+1,baseline.revision);
    assert.notDeepEqual(await page.evaluate(()=>window.nativePlanner.getProject().legacy),baseline.legacy);
    await page.evaluate(()=>window.nativePlanner.undo());
    assert.deepEqual(await page.evaluate(()=>window.nativePlanner.getProject().legacy),baseline.legacy,
      'One Undo did not restore the resize.');
    await page.evaluate(()=>document.exitFullscreen());
    const thin=await page.evaluate(()=>{
      const node=[...document.querySelectorAll('#roomPlan .room-furniture')].find(node=>{
        const b=node.getBBox();return Math.min(b.width,b.height)/Math.max(b.width,b.height)<.45;
      });
      return node&&window.nativePlanner.getScene().furniture.find(item=>item.sourceId===node.dataset.roomId);
    });
    assert(thin,'Fixture must include a thin furniture component.');
    await page.evaluate(id=>window.nativePlanner.select({kind:'furniture',id}),thin.id);
    for(const name of ['Close library','Close properties']){
      const close=page.getByRole('button',{name,exact:true});
      if(await close.isVisible())await close.click();
    }
    const center=await page.evaluate(sourceId=>{
      const node=[...document.querySelectorAll('#roomPlan .room-furniture')].find(node=>node.dataset.roomId===sourceId);
      const b=node.getBoundingClientRect(),point={x:b.x+b.width/2,y:b.y+b.height/2};
      const hit=document.elementFromPoint(point.x,point.y)?.closest('[data-action]');
      return {...point,action:hit?.dataset.action,sourceId:hit?.dataset.roomId};
    },thin.sourceId);
    assert.equal(center.action,'move','Thin furniture centre was intercepted by a resize handle.');
    assert.equal(center.sourceId,thin.sourceId);
    await page.mouse.move(center.x,center.y);
    await page.mouse.down();
    await page.mouse.move(center.x+16,center.y,{steps:4});
    await page.locator('.room-move-preview').first().waitFor();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.setViewportSize({width:640,height:900});
    await page.evaluate(id=>window.nativePlanner.select({kind:'room',id}),`${project.activeFloorId}:bed-1`);
    await page.waitForSelector('[data-selected-resize="bed-1"]');
    await hitBands();
    assert.deepEqual(errors,[]);
    console.log('Resize targets: exterior hits at fit/zoom/fullscreen/narrow; thin-component move, preview, Escape and one Undo passed.');
  }finally{
    await context.close();
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
