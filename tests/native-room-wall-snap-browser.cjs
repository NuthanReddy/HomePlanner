'use strict';

const assert=require('node:assert/strict');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5173';

async function main(){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.route('**/api/v1/**',route=>route.fulfill({status:401,body:'{}'}));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  try{
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${origin}/index.html`);
    await page.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms.length);
    const project=await page.evaluate(()=>{
      document.getElementById('face').value='N';buildRoadInputs();
      for(const [id,value] of Object.entries({dunit:'1',pEW:'24',pNS:'24',livingCount:'1',
        bedCount:'1',kitchenCount:'0',bathCount:'0',poojaCount:'0',liftCount:'0',stairCount:'0',balconyCount:'0'})){
        const input=document.getElementById(id);
        if(input.hasAttribute('data-room-setting'))HomePlannerRoomInputs.writeCommitted(input,value);
        else input.value=value;
      }
      render();
      const ctx=window.__roomPlanner,c=ctx.g.core,half=INT_WALL/2;
      roomSaveManualLayout(ctx);
      const saved=roomManualLayouts.get(ctx.signature),x=c.x+half+1,y=c.y+half+1;
      saved.rooms={'living-1':{x,y,w:5,h:5},'bed-1':{x:x+5+INT_WALL+1,y:y+.05,w:4,h:5}};
      saved.preserveRooms=true;
      renderRoomPlanner(window.__last);HomePlanner.acceptLegacy();
      return JSON.parse(HomePlanner.exportProject());
    });
    await page.goto(`${origin}/platform.html`);
    await page.evaluate(async project=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {NativeDesign}=await import('/src/platform/NativeDesign.tsx');
      document.getElementById('root').hidden=true;
      const host=document.createElement('main');host.style.cssText='padding:16px;max-width:1300px;margin:auto';
      document.body.append(host);
      DOM.createRoot(host).render(React.createElement(NativeDesign,{
        cache:{document:project},onPlannerChange:planner=>{window.snapPlanner=planner;}
      }));
    },project);
    await page.waitForFunction(()=>!!window.snapPlanner);
    await page.evaluate(()=>{
      for(const item of window.snapPlanner.getScene().furniture)
        window.snapPlanner.execute({type:'delete-furniture',id:item.id});
      const id=window.snapPlanner.getProject().activeFloorId;
      window.snapPlanner.execute({type:'add-floor',name:'Untouched duplicate',copyFromId:id});
      window.snapPlanner.execute({type:'select-floor',id});
    });
    const baseline=await page.evaluate(()=>window.snapPlanner.exportProject());
    const selected=await page.evaluate(()=>window.snapPlanner.getScene().rooms.find(room=>room.type==='bedroom'));
    const fixedBefore=await page.evaluate(()=>window.snapPlanner.getScene().rooms.find(room=>room.type==='living'));
    const closePanels=async()=>{
      for(const name of ['Close library','Close properties']){
        const control=page.getByRole('button',{name,exact:true});
        if(await control.isVisible())await control.click();
      }
    };
    const boxes=async()=>page.evaluate(()=>{
      const scene=window.snapPlanner.getScene();
      const room=type=>{
        const item=scene.rooms.find(room=>room.type===type);
        const regions=[...document.querySelectorAll(`#roomPlan .room-draggable[data-room-id="${item.sourceId}"]`)]
          .map(node=>node.getBoundingClientRect());
        const x=Math.min(...regions.map(r=>r.x)),y=Math.min(...regions.map(r=>r.y));
        return {x,y,w:Math.max(...regions.map(r=>r.right))-x,h:Math.max(...regions.map(r=>r.bottom))-y,rect:item.rect};
      };
      return {fixed:room('living'),moving:room('bedroom'),
        thickness:window.snapPlanner.getProject().legacy.context.cfg.walls.internal};
    });
    const drag=async({cancel=false,alt=false,offset=2}={})=>{
      await closePanels();
      const {fixed,moving,thickness}=await boxes(),scale=fixed.w/fixed.rect.w;
      const start={x:moving.x+moving.w/2,y:moving.y+moving.h/2};
      const end={x:fixed.x+fixed.w+thickness*scale+moving.w/2+offset,y:fixed.y+moving.h/2+offset};
      if(alt)await page.keyboard.down('Alt');
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});
      assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),baseline,'Preview mutated the project.');
      if(cancel)await page.keyboard.press('Escape');
      await page.mouse.up();
      if(alt)await page.keyboard.up('Alt');
    };
    const checkShared=async()=>{
      const state=await page.evaluate(()=>{
        const scene=window.snapPlanner.getScene(),fixed=scene.rooms.find(room=>room.type==='living');
        const moving=scene.rooms.find(room=>room.type==='bedroom');
        return {fixed,moving,walls:scene.walls.filter(wall=>wall.roomIds.includes(fixed.id)&&wall.roomIds.includes(moving.id)),
          revision:window.snapPlanner.getProject().revision};
      });
      assert(Math.abs(state.fixed.module.x+state.fixed.module.w-state.moving.module.x)<1e-7);
      assert(Math.abs(state.fixed.module.y-state.moving.module.y)<1e-7);
      assert.equal(state.moving.rect.w,selected.rect.w);assert.equal(state.moving.rect.h,selected.rect.h);
      assert.deepEqual(state.fixed,fixedBefore,'Snapping moved or resized the neighbouring room.');
      assert(state.walls.length,'Aligned rooms did not compile a shared partition.');
      const span=state.walls.reduce((sum,wall)=>sum+Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y),0);
      assert(Math.abs(span-state.moving.module.h)<1e-7,'Shared partition has gaps or duplicate spans.');
      for(const wall of state.walls)assert(Math.abs(wall.thicknessM-
        JSON.parse(baseline).legacy.context.cfg.walls.internal)<1e-7,'Shared wall doubled its thickness.');
      assert.equal(state.revision,JSON.parse(baseline).revision+1);
      assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().floors.filter(
        floor=>floor.id!==window.snapPlanner.getProject().activeFloorId)),
      JSON.parse(baseline).floors.filter(floor=>floor.id!==JSON.parse(baseline).activeFloorId),
      'Wall snapping changed an inactive floor.');
    };
    await drag({cancel:true});
    assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),baseline);
    await drag({alt:true});
    const unsnapped=await page.evaluate(()=>{
      const rooms=window.snapPlanner.getScene().rooms;
      const a=rooms.find(room=>room.type==='living'),b=rooms.find(room=>room.type==='bedroom');
      return b.module.x-a.module.x-a.module.w;
    });
    assert(unsnapped>1e-7,'Alt did not bypass snapping.');
    await page.evaluate(()=>window.snapPlanner.undo());
    assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().legacy),JSON.parse(baseline).legacy);
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(baseline));
    await drag({offset:12});
    const outsideRadius=await page.evaluate(()=>{
      const rooms=window.snapPlanner.getScene().rooms;
      const a=rooms.find(room=>room.type==='living'),b=rooms.find(room=>room.type==='bedroom');
      return b.module.x-a.module.x-a.module.w;
    });
    assert(outsideRadius>1e-7,'An intentional gap outside the 10px radius was removed.');
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(baseline));
    await drag();await checkShared();
    const snapped=await page.evaluate(()=>window.snapPlanner.getProject().legacy);
    await page.evaluate(()=>window.snapPlanner.undo());
    assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().legacy),JSON.parse(baseline).legacy);
    await page.evaluate(()=>window.snapPlanner.redo());
    assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().legacy),snapped);
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(baseline));
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await page.getByRole('button',{name:'Zoom in',exact:true}).click();
    await drag();await checkShared();
    const exported=await page.evaluate(()=>window.snapPlanner.exportProject());
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(exported));
    assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),exported);
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(baseline));
    await page.evaluate(id=>window.snapPlanner.select({kind:'room',id}),selected.id);
    await closePanels();
    const resize=async cancel=>{
      const {fixed,moving,thickness}=await boxes(),scale=fixed.w/fixed.rect.w;
      const start={x:moving.x-3,y:moving.y+moving.h/2};
      const end={x:start.x+fixed.x+fixed.w+thickness*scale-moving.x+2,y:start.y};
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:8});
      assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),baseline);
      if(cancel)await page.keyboard.press('Escape');
      await page.mouse.up();
    };
    await resize(true);
    assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),baseline);
    await resize(false);
    const resized=await page.evaluate(()=>{
      const scene=window.snapPlanner.getScene();
      return {fixed:scene.rooms.find(room=>room.type==='living'),moving:scene.rooms.find(room=>room.type==='bedroom'),
        revision:window.snapPlanner.getProject().revision,
        walls:scene.walls.filter(wall=>wall.roomIds.length===2)};
    });
    assert.deepEqual(resized.fixed,fixedBefore);
    assert(Math.abs(resized.moving.module.x-fixedBefore.module.x-fixedBefore.module.w)<1e-7);
    assert(Math.abs(resized.moving.rect.x+resized.moving.rect.w-selected.rect.x-selected.rect.w)<1e-7,
      'West-edge snapping moved the opposite edge.');
    assert.equal(resized.moving.rect.y,selected.rect.y);
    assert.equal(resized.moving.rect.h,selected.rect.h);
    assert.equal(resized.revision,JSON.parse(baseline).revision+1);
    assert(resized.walls.length,'Resized interface did not compile a shared wall.');
    for(const wall of resized.walls)
      assert(Math.abs(wall.thicknessM-JSON.parse(baseline).legacy.context.cfg.walls.internal)<1e-7);
    await page.evaluate(()=>window.snapPlanner.undo());
    assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().legacy),JSON.parse(baseline).legacy);
    await page.evaluate(()=>{
      const planner=window.snapPlanner,scene=planner.getScene(),living=scene.rooms.find(r=>r.type==='living'),
        bed=scene.rooms.find(r=>r.type==='bedroom'),{x,y,w,h}=living.rect;
      planner.execute({type:'update-room',id:bed.id,rect:{...bed.rect,w:2,h:2}});
      planner.execute({type:'update-room',id:living.id,outline:[
        {x,y},{x:x+w,y},{x:x+w,y:y+h/2},{x:x+w/2,y:y+h/2},{x:x+w/2,y:y+h},{x,y:y+h}]});
    });
    const shapeBaseline=await page.evaluate(()=>window.snapPlanner.exportProject());
    const notchDrag=async({alt=false,cancel=false}={})=>{
      await closePanels();
      const {fixed,moving,thickness}=await boxes(),scale=fixed.w/fixed.rect.w;
      const start={x:moving.x+moving.w/2,y:moving.y+moving.h/2};
      const end={x:fixed.x+fixed.w/2+thickness*scale+moving.w/2+2,
        y:fixed.y+fixed.h/2+thickness*scale+moving.h/2+2};
      if(alt)await page.keyboard.down('Alt');
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      await page.mouse.move(end.x,end.y,{steps:10});
      assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),shapeBaseline);
      if(cancel)await page.keyboard.press('Escape');
      await page.mouse.up();
      if(alt)await page.keyboard.up('Alt');
    };
    await notchDrag({cancel:true});
    assert.equal(await page.evaluate(()=>window.snapPlanner.exportProject()),shapeBaseline);
    await notchDrag({alt:true});
    const notchGap=await page.evaluate(()=>{
      const scene=window.snapPlanner.getScene(),a=scene.rooms.find(r=>r.sourceId==='living-1'),
        b=scene.rooms.find(r=>r.type==='bedroom');
      return b.rect.x-a.rect.x-a.rect.w/2-window.snapPlanner.getProject().legacy.context.cfg.walls.internal;
    });
    assert(notchGap>1e-7,'Alt removed the deliberate notch gap.');
    await page.evaluate(project=>window.snapPlanner.replaceProject(project),JSON.parse(shapeBaseline));
    await notchDrag();
    const notch=await page.evaluate(()=>{
      const scene=window.snapPlanner.getScene(),fixed=scene.rooms.find(r=>r.sourceId==='living-1'),
        moving=scene.rooms.find(r=>r.type==='bedroom');
      return {fixed,moving,revision:window.snapPlanner.getProject().revision,
        walls:scene.walls.filter(w=>w.roomIds.includes(fixed.id)&&w.roomIds.includes(moving.id))};
    });
    const thickness=JSON.parse(shapeBaseline).legacy.context.cfg.walls.internal;
    assert(Math.abs(notch.moving.rect.x-notch.fixed.rect.x-notch.fixed.rect.w/2-thickness)<1e-7,
      `Shaped movement did not align the actual notch: ${JSON.stringify({fixed:notch.fixed.rect,moving:notch.moving.rect,thickness,walls:notch.walls})}`);
    assert(Math.abs(notch.moving.rect.y-notch.fixed.rect.y-notch.fixed.rect.h/2-thickness)<1e-7);
    assert.equal(notch.revision,JSON.parse(shapeBaseline).revision+1);
    assert(notch.walls.length>=2,'The two notch interfaces did not merge into shared walls.');
    assert(notch.walls.every(w=>Math.abs(w.thicknessM-thickness)<1e-7));
    await page.evaluate(()=>window.snapPlanner.undo());
    assert.deepEqual(await page.evaluate(()=>window.snapPlanner.getProject().legacy),JSON.parse(shapeBaseline).legacy);
    await page.evaluate(()=>window.snapPlanner.redo());
    const nestedFurniture=await page.evaluate(()=>{
      const planner=window.snapPlanner,bed=planner.getScene().rooms.find(r=>r.type==='bedroom');
      planner.execute({type:'paste-furniture',floorId:planner.getProject().activeFloorId,
        properties:{type:'bed',label:'Notch placement fixture',w:.5,h:.5},
        point:{x:bed.rect.x+bed.rect.w/2,y:bed.rect.y+bed.rect.h/2}});
      return planner.getScene().furniture.find(f=>f.label==='Notch placement fixture');
    });
    assert.equal(nestedFurniture.roomId,notch.moving.id,'The L bounding box intercepted furniture meant for its notch neighbour.');
    assert.deepEqual(errors,[]);
    console.log('Room wall snapping: real fit/zoom drags, rectangular edge resize and L-notch interfaces, exact shared thickness/span, 10px radius/Alt bypass, Escape, one Undo/Redo and JSON retention passed.');
  }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
