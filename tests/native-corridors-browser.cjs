'use strict';
const assert=require('node:assert/strict');
async function runCorridors(browser,base='http://127.0.0.1:5175'){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const errors=[];
  await context.route('**/api/v1/**',route=>route.fulfill({
    status:401,contentType:'application/json',body:'{"detail":"Isolated corridor fixture"}'}));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  // Isolate this detached component fixture from concurrent development reloads.
  await context.routeWebSocket('**/*',socket=>socket.close());
  try{
    const legacy=await context.newPage();
    await legacy.goto(`${base}/index.html`,{waitUntil:'domcontentloaded',timeout:120000});
    await legacy.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms.length);
    const fixture=await legacy.evaluate(()=>{
      window.HomePlanner.execute({type:'add-floor',name:'Corridor fixture'});
      return JSON.parse(window.HomePlanner.exportProject());
    });
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(`${base}/platform.html`,{waitUntil:'domcontentloaded'});
    await page.evaluate(async project=>{
      const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
      const runtime=await loadDesignRuntime();
      const root=document.createElement('main');
      root.innerHTML=`<div>${runtime.Controls.settings}${runtime.Controls.palette}</div>
        <p id="roomEditHint"></p><button id="roomReset">Reset</button>
        <svg id="roomPlan" width="1000" height="700" viewBox="0 0 800 560"></svg>
        <div id="plannerInspector"></div><div id="plannerProjectTools"></div>`;
      document.body.replaceChildren(root);
      const Layout={...runtime.Layout,mount(svg,adapter){
        const setView=adapter.setView;
        adapter.setView=view=>{window.corridorView=view;setView(view);};
        return runtime.Layout.mount(svg,adapter);
      }};
      window.corridorMount=runtime.Design.mount(root.querySelector('svg'),root,project,{
        Model:runtime.Model,Bridge:runtime.Bridge,Regions:runtime.Regions,Layout,
        Generator:runtime.Generator,RoomInputs:runtime.RoomInputs});
      window.corridorPlanner=window.corridorMount.planner;
      window.corridorEditor=runtime.Editor.init(window.corridorPlanner,document,runtime.Model);
    },fixture);
    const data=()=>page.evaluate(()=>({project:window.corridorPlanner.getProject(),scene:window.corridorPlanner.getScene()}));
    assert.equal((await data()).scene.rooms.length,0);
    assert.deepEqual((await data()).project.legacy.context.cfg.corridors,{front:0,side:0,back:0});
    await page.getByRole('button',{name:'Add Staircase',exact:true}).click();
    assert.equal((await data()).scene.rooms.length,0);
    assert.match(await page.locator('#roomEditHint').innerText(),/Add a corridor/);
    await page.getByRole('button',{name:'Add Corridor',exact:true}).click();
    let state=await data();
    const corridor=state.scene.rooms.find(p=>p.type==='corridor');
    assert.ok(corridor,`Corridor tile must add a corridor: ${await page.locator('#roomEditHint').innerText()}; ${await page.locator('#componentStatus').innerText()}; ${JSON.stringify(errors)}; ${JSON.stringify(state.project.legacy.context.cfg.counts)}`);
    const move={...corridor.rect,x:corridor.rect.x+1,y:corridor.rect.y+1};
    await page.evaluate(({id,rect})=>window.corridorPlanner.execute({type:'update-room',id,rect}),{id:corridor.id,rect:move});
    await page.getByRole('button',{name:'Add Staircase',exact:true}).click();
    state=await data();
    const stair=state.scene.rooms.find(p=>p.type==='staircase');
    assert.ok(stair,JSON.stringify(state.project.legacy.context.plan.unmet));
    assert.equal(stair.corridorId,corridor.id);assert.equal(stair.corridorAccess,'connected');
    const start=state;
    await page.evaluate(({id,rect})=>window.corridorPlanner.execute({type:'update-room',id,rect}),
      {id:corridor.id,rect:{...move,x:move.x+.3,y:move.y+.3}});
    state=await data();
    assert.equal(state.project.revision,start.project.revision+1);
    const movedStair=state.scene.rooms.find(p=>p.id===stair.id);
    assert.ok(Math.abs(movedStair.rect.x-stair.rect.x-.3)<1e-7);
    assert.ok(Math.abs(movedStair.rect.y-stair.rect.y-.3)<1e-7);
    assert.equal(movedStair.corridorAccess,'connected');
    await page.evaluate(()=>window.corridorPlanner.undo());
    assert.deepEqual((await data()).scene.rooms.map(p=>p.rect),start.scene.rooms.map(p=>p.rect));
    await page.evaluate(()=>window.corridorPlanner.redo());
    const beforeDelete=await data();
    await page.evaluate(id=>window.corridorPlanner.execute({type:'delete-room',id,confirmRemoval:true}),corridor.id);
    state=await data();
    assert.equal(state.scene.rooms.filter(p=>!p.derivedSpace).length,1);
    const retainedStair=state.scene.rooms.find(p=>p.type==='staircase');
    assert.equal(retainedStair.corridorAccess,'missing');
    assert.deepEqual(retainedStair.rect,beforeDelete.scene.rooms.find(p=>p.type==='staircase').rect);
    assert.match(await page.locator('#roomPlan').textContent(),/Missing corridor access/);
    await page.evaluate(()=>window.corridorPlanner.undo());
    const restored=await data();
    assert.equal(restored.scene.rooms.find(p=>p.type==='staircase').corridorAccess,'connected');
    assert.deepEqual(restored.project.floors[0],fixture.floors[0],'Inactive original floor must remain unchanged');
    const beforeReload=await page.evaluate(()=>window.corridorPlanner.exportProject());
    await page.evaluate(text=>window.corridorPlanner.importProject(text),beforeReload);
    assert.equal((await data()).scene.rooms.find(p=>p.type==='staircase').corridorAccess,'connected');
    const screen=async point=>{
      await page.locator('#roomPlan').scrollIntoViewIfNeeded();
      return page.evaluate(({x,y})=>{
        const p=window.corridorView.point(x,y);
        const screen=new DOMPoint(p.x,p.y).matrixTransform(document.getElementById('roomPlan').getScreenCTM());
        return {x:screen.x,y:screen.y};
      },point);
    };
    const drag=async (room,dx,dy)=>{
      const origin={x:room.rect.x+.25,y:room.rect.y+.25};
      const start=await screen(origin),end=await screen({x:origin.x+dx,y:origin.y+dy});
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});
      await page.waitForFunction(()=>!!document.querySelector('.room-move-preview'));
    };
    let beforeDrag=await data();
    let currentCorridor=beforeDrag.scene.rooms.find(p=>p.type==='corridor');
    await drag(currentCorridor,.3,.3);
    assert.equal(await page.locator('[data-attached-stair]').count(),1,'Preview must show the carried stair');
    assert.deepEqual((await data()).project,beforeDrag.project,'Preview must not author either object');
    await page.keyboard.press('Escape');await page.mouse.up();
    assert.equal(await page.locator('.room-move-preview').count(),0);
    assert.deepEqual((await data()).project,beforeDrag.project,'Escape must keep exact document and revision');
    await drag(currentCorridor,.3,.3);
    await page.mouse.up();
    state=await data();
    assert.equal(state.project.revision,beforeDrag.project.revision+1);
    assert.equal(state.scene.rooms.find(p=>p.type==='staircase').corridorAccess,'connected');
    assert.ok(Math.abs(state.scene.rooms.find(p=>p.type==='staircase').rect.x-
      beforeDrag.scene.rooms.find(p=>p.type==='staircase').rect.x-.3)<1e-6);
    await page.evaluate(()=>window.corridorPlanner.undo());
    assert.deepEqual((await data()).scene.rooms.map(p=>p.rect),beforeDrag.scene.rooms.map(p=>p.rect));
    beforeDrag=await data();currentCorridor=beforeDrag.scene.rooms.find(p=>p.type==='corridor');
    await drag(currentCorridor,0,beforeDrag.project.legacy.context.g.core.h);
    assert.equal(await page.locator('.room-move-preview').first().getAttribute('aria-invalid'),'true');
    await page.mouse.up();
    assert.deepEqual((await data()).project,beforeDrag.project,'Blocked group release must retain exact document');
    const currentStair=beforeDrag.scene.rooms.find(p=>p.type==='staircase');
    const horizontal=currentCorridor.rect.w>currentCorridor.rect.h;
    await drag(currentStair,horizontal?.2:0,horizontal?0:.2);
    await page.mouse.up();
    state=await data();
    assert.equal(state.project.revision,beforeDrag.project.revision+1,'Stair snap must commit once');
    assert.equal(state.scene.rooms.find(p=>p.type==='staircase').corridorAccess,'connected');
    assert.deepEqual(state.scene.rooms.find(p=>p.type==='corridor').rect,currentCorridor.rect);
    await page.evaluate(()=>window.corridorPlanner.undo());
    const beforeDrop=await data();
    const core=beforeDrop.project.legacy.context.g.core;
    const drop=await screen({x:core.x+core.w-2.2,y:core.y+core.h-1.5});
    const transfer=await page.evaluateHandle(()=>new DataTransfer());
    const tile=page.getByRole('button',{name:'Add Corridor',exact:true});
    await tile.dispatchEvent('dragstart',{dataTransfer:transfer});
    await page.locator('#roomPlan').dispatchEvent('drop',{dataTransfer:transfer,clientX:drop.x,clientY:drop.y});
    await tile.dispatchEvent('dragend',{dataTransfer:transfer});
    await transfer.dispose();
    state=await data();
    assert.equal(state.scene.rooms.filter(p=>p.type==='corridor').length,2);
    assert.equal(state.project.revision,beforeDrop.project.revision+1,'Palette drop must commit once');
    for(const room of beforeDrop.scene.rooms.filter(room=>!room.derivedSpace))
      assert.deepEqual(state.scene.rooms.find(p=>p.id===room.id).rect,room.rect,'Adding a corridor must not move existing objects');
    await page.evaluate(()=>window.corridorPlanner.undo());
    assert.deepEqual((await data()).scene.rooms.map(p=>p.rect),beforeDrop.scene.rooms.map(p=>p.rect));
    assert.equal(await page.locator('#corridorCount').inputValue(),'1');
    assert.equal(await page.locator('#corridorCountEcho').innerText(),'1 corridor');
    assert.doesNotMatch(await page.locator('#roomEditHint').innerText(),/added/);
    const beforeReconnect=await page.evaluate(()=>window.corridorPlanner.exportProject());
    const priorCorridor=(await data()).scene.rooms.find(p=>p.type==='corridor');
    await page.evaluate(id=>window.corridorPlanner.execute({type:'delete-room',id,confirmRemoval:true}),priorCorridor.id);
    await page.getByRole('button',{name:'Add Corridor',exact:true}).click();
    const replacement=(await data()).scene.rooms.find(p=>p.type==='corridor');
    assert.notEqual(replacement.id,priorCorridor.id,'Deleted corridor identity must not be reused');
    await page.evaluate(({id,rect})=>window.corridorPlanner.execute({type:'update-room',id,rect}),
      {id:replacement.id,rect:priorCorridor.rect});
    const detached=(await data()).scene.rooms.find(p=>p.type==='staircase');
    assert.equal(detached.corridorAccess,'missing');
    await drag(detached,horizontal?.2:0,horizontal?0:.2);
    await page.mouse.up();
    const reconnected=(await data()).scene.rooms.find(p=>p.type==='staircase');
    assert.equal(reconnected.corridorId,replacement.id);
    assert.equal(reconnected.corridorAccess,'connected');
    await page.evaluate(()=>window.corridorPlanner.undo());
    assert.equal((await data()).scene.rooms.find(p=>p.type==='staircase').corridorAccess,'missing');
    await page.evaluate(text=>window.corridorPlanner.importProject(text),beforeReconnect);
    const sourceFloor=(await data()).project.activeFloorId;
    await page.evaluate(copyFromId=>window.corridorPlanner.execute({type:'add-floor',copyFromId,name:'Corridor copy'}),sourceFloor);
    state=await data();
    assert.equal(state.scene.rooms.find(p=>p.type==='staircase').corridorAccess,'connected');
    assert.equal(state.scene.rooms.find(p=>p.type==='staircase').corridorId,state.scene.rooms.find(p=>p.type==='corridor').id);
    assert.notEqual(state.project.activeFloorId,sourceFloor);
    await page.evaluate(()=>window.corridorPlanner.execute({type:'add-floor',name:'Empty after corridors'}));
    assert.equal((await data()).scene.rooms.length,0);
    assert.equal(await page.locator('#corridorCount').inputValue(),'0');
    assert.equal(await page.locator('#corridorCountEcho').innerText(),'None');
    assert.deepEqual(errors,[]);
    return {optional:true,add:true,stairRequiresCorridor:true,groupMoveOneRevision:true,undoRedo:true,
      removalRetainsStair:true,missingWarning:true,inactiveFloorPreserved:true,roundTrip:true,
      pointerPreview:true,pointerCancel:true,pointerCommit:true,blockedGroup:true,stairSnap:true,paletteDrop:true,
      reconnect:true,floorCopy:true,emptyFloor:true,errors};
  }finally{await context.close();}
}
module.exports={runCorridors};
if(require.main===module){
  const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
  (async()=>{const browser=await chromium.launch({channel:'msedge'});
    try{console.log(JSON.stringify(await runCorridors(browser,process.env.HOMEPLANNER_PLATFORM_URL),null,2));}
    finally{await browser.close();}
  })().catch(error=>{console.error(error);process.exitCode=1;});
}
