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
        if(HomePlannerRoomInputs.isSetting(input))HomePlannerRoomInputs.writeCommitted(input,value);
        else input.value=value;
      }
      render();
      const ctx=window.__roomPlanner,c=ctx.g.core,half=INT_WALL/2;
      roomSaveManualLayout(ctx);
      const saved=roomManualLayouts.get(ctx.signature),x=c.x+half+1,y=c.y+half+1;
      saved.rooms={'living-1':{x,y,w:6,h:6},'bed-1':{x:x+8,y,w:4,h:4}};
      saved.furniture={};saved.preserveRooms=true;saved.preserveFurniture=true;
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
        cache:{document:project},onPlannerChange:planner=>{window.shapePlanner=planner;}
      }));
    },project);
    try{await page.waitForFunction(()=>!!window.shapePlanner);}
    catch(error){throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`);}
    await page.evaluate(()=>{
      for(const item of window.shapePlanner.getScene().furniture)
        window.shapePlanner.execute({type:'delete-furniture',id:item.id});
    });
    const selectRoom=async()=>page.evaluate(()=>{
      const room=window.shapePlanner.getScene().rooms.find(r=>r.sourceId==='living-1');
      window.shapePlanner.select({kind:'room',id:room.id});
    });
    const state=()=>page.evaluate(()=>({project:window.shapePlanner.getProject(),scene:window.shapePlanner.getScene()}));
    await selectRoom();
    const baseline=await state();
    await page.getByRole('button',{name:'L shape',exact:true}).click();
    let current=await state(),room=current.scene.rooms.find(r=>r.sourceId==='living-1');
    assert.equal(room.outline.length,6);
    assert(Math.abs(room.usableAreaM2-27)<1e-7);
    assert.equal(current.project.revision,baseline.project.revision+1);
    assert(current.scene.metrics.residualCarpetM2>baseline.scene.metrics.residualCarpetM2);
    assert(current.scene.rooms.filter(r=>r.derivedSpace).every(r=>r.type==='passage'));
    await page.evaluate(()=>window.shapePlanner.undo());
    assert(!(await state()).scene.rooms.find(r=>r.sourceId==='living-1').outline);
    await page.evaluate(()=>window.shapePlanner.redo());
    await selectRoom();
    const shapedBefore=await state();
    const move=page.locator('#hp-editor-room-x'),oldX=Number(await move.inputValue());
    await move.fill(String(oldX+.2));await move.press('Enter');
    let moved=await state();
    assert.equal(moved.project.revision,shapedBefore.project.revision+1);
    assert(moved.scene.rooms.find(r=>r.sourceId==='living-1').outline.every((p,i)=>
      Math.abs(p.x-shapedBefore.scene.rooms.find(r=>r.sourceId==='living-1').outline[i].x-.2)<1e-7));
    await page.evaluate(()=>window.shapePlanner.undo());
    await selectRoom();
    const beforeCorner=await state();
    const corner=page.locator('#hp-editor-corner-3-x'),cornerX=Number(await corner.inputValue());
    await corner.fill(String(cornerX-.2));await corner.press('Enter');
    assert.equal((await state()).project.revision,beforeCorner.project.revision+1);
    assert((await state()).scene.rooms.find(r=>r.sourceId==='living-1').usableAreaM2<27);
    await page.evaluate(()=>window.shapePlanner.undo());
    await selectRoom();
    const resize=page.locator('#hp-editor-room-w');
    await resize.fill('6.2');await resize.press('Enter');
    assert(Math.abs((await state()).scene.rooms.find(r=>r.sourceId==='living-1').usableAreaM2-27*6.2/6)<1e-7);
    await page.evaluate(()=>window.shapePlanner.undo());
    await selectRoom();
    const withFurniture=await page.evaluate(()=>{
      const planner=window.shapePlanner,room=planner.getScene().rooms.find(r=>r.sourceId==='living-1');
      planner.execute({type:'paste-furniture',floorId:planner.getProject().activeFloorId,
        properties:{type:'sofa',label:'Shape containment fixture',w:.5,h:.5},
        point:{x:room.rect.x+2.5,y:room.rect.y+4.5}});
      return planner.getScene().furniture.find(f=>f.label==='Shape containment fixture');
    });
    await page.getByRole('button',{name:'Select Living Room',exact:true}).click();
    const furnishedX=Number(await page.locator('#hp-editor-room-x').inputValue());
    await page.locator('#hp-editor-room-x').fill(String(furnishedX+.2));
    await page.locator('#hp-editor-room-x').press('Enter');
    const carried=(await state()).scene.furniture.find(f=>f.id===withFurniture.id);
    assert(Math.abs(carried.rect.x-withFurniture.rect.x-.2)<1e-7,'A shaped room did not carry its furniture offsets.');
    assert.equal(carried.rect.w,withFurniture.rect.w);assert.equal(carried.rect.h,withFurniture.rect.h);
    await page.evaluate(()=>window.shapePlanner.undo());
    await page.getByRole('button',{name:'Select Living Room',exact:true}).click();
    const invalidBefore=await page.evaluate(()=>window.shapePlanner.exportProject());
    const innerCorner=page.locator('#hp-editor-corner-3-x'),oldCorner=await innerCorner.inputValue();
    await innerCorner.fill(String(furnishedX+2));await innerCorner.press('Enter');
    assert.equal(await page.evaluate(()=>window.shapePlanner.exportProject()),invalidBefore,
      'A corner cutout excluded retained furniture instead of refusing the edit.');
    assert.match(await page.locator('#plannerInspector').innerText(),/existing furniture outside the usable room/);
    await innerCorner.press('Escape');assert.equal(await innerCorner.inputValue(),oldCorner);
    await page.evaluate(id=>window.shapePlanner.execute({type:'delete-furniture',id}),withFurniture.id);
    await selectRoom();
    for(const name of ['Close library','Close properties']){
      const control=page.getByRole('button',{name,exact:true});
      if(await control.isVisible())await control.click();
    }
    const footprint=await page.locator('#roomPlan [data-room-id="living-1"] .room-draggable').first().boundingBox();
    const beforePreview=await page.evaluate(()=>window.shapePlanner.exportProject());
    await page.mouse.move(footprint.x+footprint.width/2,footprint.y+footprint.height/2);await page.mouse.down();
    await page.mouse.move(footprint.x+footprint.width/2+20,footprint.y+footprint.height/2+20,{steps:6});
    assert.equal(await page.evaluate(()=>window.shapePlanner.exportProject()),beforePreview);
    await page.keyboard.press('Escape');await page.mouse.up();
    assert.equal(await page.evaluate(()=>window.shapePlanner.exportProject()),beforePreview);
    await page.getByRole('button',{name:'Properties',exact:true}).click();
    await selectRoom();
    await page.getByRole('button',{name:'T shape',exact:true}).click();
    current=await state();room=current.scene.rooms.find(r=>r.sourceId==='living-1');
    assert.equal(room.outline.length,8);
    const x=page.locator('#hp-editor-corner-0-x');
    assert.equal(await x.count(),1);
    {
      const old=await x.inputValue();
      await x.fill('');await x.press('Enter');
      assert.equal((await state()).project.revision,current.project.revision);
      await x.press('Escape');assert.equal(await x.inputValue(),old);
    }
    await page.getByRole('button',{name:'Rectangle',exact:true}).click();
    assert(!(await state()).scene.rooms.find(r=>r.sourceId==='living-1').outline,'Rectangle restore retained stale outline metadata.');
    await page.getByRole('button',{name:'L shape',exact:true}).click();
    current=await state();
    const passage=current.scene.rooms.find(r=>r.derivedSpace&&current.scene.walls.some(w=>w.roomIds.includes(r.id)&&w.roomIds.includes(room.id)));
    assert(passage,'No connected residual floor was classified.');
    await page.getByRole('button',{name:'Close properties',exact:true}).click();
    const passagePoint=await page.locator(`#roomPlan [data-planner-kind="room"][data-planner-id="${passage.id}"] rect`)
      .evaluateAll(nodes=>{
        const boxes=nodes.map(node=>node.getBoundingClientRect()).sort((a,b)=>b.width*b.height-a.width*a.height);
        return {x:boxes[0].x+boxes[0].width/2,y:boxes[0].y+boxes[0].height/2};
      });
    await page.mouse.click(passagePoint.x,passagePoint.y);
    assert.deepEqual(await page.evaluate(()=>window.shapePlanner.getSelection()),{kind:'room',id:passage.id},
      'The actual leftover floor fill did not select its derived inventory room.');
    if(!await page.locator('#hp-editor-space-classification').isVisible())
      await page.getByRole('button',{name:'Properties',exact:true}).click();
    await page.locator('#hp-editor-space-classification').selectOption(room.id);
    let classified=await state();
    assert.equal(classified.scene.rooms.find(r=>r.id===passage.id).livingRoomId,room.id);
    assert.equal(classified.project.floors[0].spaceAssignments.length,1);
    await page.evaluate(()=>window.shapePlanner.undo());
    assert.equal((await state()).scene.rooms.find(r=>r.id===passage.id).type,'passage');
    await page.evaluate(()=>window.shapePlanner.redo());
    const restored=await page.evaluate(()=>{
      const serialized=window.shapePlanner.exportProject();
      window.shapePlanner.replaceProject(JSON.parse(serialized));
      return window.shapePlanner.exportProject();
    });
    assert.deepEqual(JSON.parse(restored),JSON.parse(await page.evaluate(()=>window.shapePlanner.exportProject())));
    const assignedBefore=await state();
    if(await page.getByRole('button',{name:'Properties',exact:true}).getAttribute('aria-expanded')!=='true')
      await page.getByRole('button',{name:'Properties',exact:true}).click();
    await page.getByRole('button',{name:'Select Living Room',exact:true}).click();
    try{await page.locator('#hp-editor-room-x').waitFor({state:'visible',timeout:5000});}
    catch(error){throw new Error(`${error.message}\n${JSON.stringify(await page.evaluate(()=>window.shapePlanner.getSelection()))}\n${await page.locator('body').innerText()}`);}
    const assignedX=Number(await page.locator('#hp-editor-room-x').inputValue());
    await page.locator('#hp-editor-room-x').fill(String(assignedX+.1));
    await page.locator('#hp-editor-room-x').press('Enter');
    const stale=await state();
    assert.equal(stale.scene.rooms.find(r=>r.id===passage.id).type,'passage');
    assert.equal(stale.project.floors[0].spaceAssignments.length,1,'Changed boundaries discarded the saved assignment.');
    assert(stale.scene.diagnostics.some(d=>/saved leftover-space assignment/.test(d.message)));
    await page.evaluate(()=>window.shapePlanner.undo());
    assert.deepEqual((await state()).project.legacy,assignedBefore.project.legacy);
    assert.equal((await state()).scene.rooms.find(r=>r.id===passage.id).livingRoomId,room.id);
    const door=await page.evaluate(()=>{
      const planner=window.shapePlanner,scene=planner.getScene();
      const wall=scene.walls.find(w=>!w.exterior&&w.roomIds.includes(scene.rooms.find(r=>r.sourceId==='living-1').id)&&
        Math.hypot(w.end.x-w.start.x,w.end.y-w.start.y)>2&&!w.openings.length);
      if(!wall)throw new Error('Fixture has no clear door host.');
      planner.execute({type:'add-door',wallId:wall.id,offsetM:.2,widthM:1.8,heightM:2.1,hinge:'start',swing:'left',leafCount:2,openFraction:.5});
      return planner.getScene().openings.find(o=>o.wallId===wall.id&&o.kind==='hinged');
    });
    assert.equal(door.leafCount,2,'Added door lost its authored double-leaf choice.');
    await page.evaluate(id=>window.shapePlanner.select({kind:'door',id}),door.id);
    await page.locator('#hp-editor-door-leafCount').selectOption('1');
    assert.equal((await state()).scene.openings.find(o=>o.id===door.id).leafCount,1);
    await page.locator('#hp-editor-door-leafCount').selectOption('2');
    assert.equal(await page.locator('.hp-editor-sketch-second-leaf line').count(),2);
    assert.equal(await page.locator('#hp-editor-door-hinge').isDisabled(),true);
    await page.evaluate(()=>window.shapePlanner.undo());
    assert.equal((await state()).scene.openings.find(o=>o.id===door.id).leafCount,1);
    await page.evaluate(()=>window.shapePlanner.redo());
    assert.equal((await state()).scene.openings.find(o=>o.id===door.id).leafCount,2);
    for(const name of ['Close library','Close properties']){
      const control=page.getByRole('button',{name,exact:true});
      if(await control.isVisible())await control.click();
    }
    const freeWall=async()=>page.evaluate(()=>{
      const scene=window.shapePlanner.getScene();
      const wall=scene.walls.find(w=>!w.exterior&&w.roomIds.includes(scene.rooms.find(r=>r.sourceId==='living-1').id)&&
        Math.hypot(w.end.x-w.start.x,w.end.y-w.start.y)>2&&!w.openings.length);
      if(!wall)throw new Error('Fixture has no further compatible wall.');
      const node=[...document.querySelectorAll('#roomPlan [data-planner-kind="wall"]')].find(n=>n.dataset.plannerId===wall.id);
      const box=node.getBoundingClientRect();
      return {id:wall.id,x:box.x+box.width/2,y:box.y+box.height/2};
    });
    await page.evaluate(id=>window.shapePlanner.select({kind:'door',id}),door.id);
    await page.locator('#roomPlan').focus();
    await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
    assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'),'door');
    const beforePaste=await state(),pastePoint=await freeWall();
    await page.mouse.click(pastePoint.x,pastePoint.y);
    const pasted=(await state()).scene.openings.find(o=>o.wallId===pastePoint.id&&o.kind==='hinged');
    assert(pasted,await page.locator('#componentStatus').textContent());
    assert.notEqual(pasted.id,door.id);
    for(const key of ['leafCount','widthM','heightM','hinge','swing','openFraction'])assert.equal(pasted[key],door[key]);
    assert.equal((await state()).project.revision,beforePaste.project.revision+1);
    await page.evaluate(()=>window.shapePlanner.undo());
    assert(!(await state()).scene.openings.some(o=>o.id===pasted.id));
    await page.evaluate(()=>window.shapePlanner.redo());
    assert((await state()).scene.openings.some(o=>o.id===pasted.id));
    const library=page.getByRole('button',{name:'Rooms & settings',exact:true});
    if(await library.getAttribute('aria-expanded')!=='true')await library.click();
    await page.getByRole('button',{name:'Components',exact:true}).click();
    await page.locator('#componentPicker').selectOption('door');
    await page.locator('#manualDoorLeaves').evaluate(el=>{el.closest('details').open=true;});
    await page.locator('#manualDoorLeaves').selectOption('2');
    const tile=page.locator('.component-item[data-component="door"]'),source=await tile.boundingBox(),drop=await freeWall();
    await page.mouse.move(source.x+source.width/2,source.y+source.height/2);await page.mouse.down();
    await page.mouse.move(source.x+source.width+20,source.y+source.height/2,{steps:6});
    await page.waitForTimeout(50);await page.mouse.move(drop.x,drop.y,{steps:10});await page.mouse.up();
    const dropped=(await state()).scene.openings.find(o=>o.wallId===drop.id&&o.kind==='hinged');
    assert(dropped,await page.locator('#componentStatus').textContent());
    assert.equal(dropped.leafCount,2,'Real palette drag lost the double-leaf setting.');
    const originalFloor=(await state()).project.activeFloorId;
    const originalDocument=await state();
    await page.evaluate(id=>window.shapePlanner.execute({type:'add-floor',copyFromId:id,name:'Shape copy'}),originalFloor);
    const duplicate=await state(),duplicateLiving=duplicate.scene.rooms.find(r=>r.sourceId==='living-1');
    assert.deepEqual(duplicateLiving.outline,originalDocument.scene.rooms.find(r=>r.sourceId==='living-1').outline);
    assert.equal(duplicate.project.floors.at(-1).spaceAssignments[0].livingRoomId,duplicateLiving.id);
    assert.equal(duplicate.scene.rooms.find(r=>r.derivedSpace).livingRoomId,duplicateLiving.id);
    assert.deepEqual(duplicate.project.floors.find(f=>f.id===originalFloor),
      originalDocument.project.floors.find(f=>f.id===originalFloor));
    await page.evaluate(async()=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {DesignAreaSchedule}=await import('/src/platform/DesignAreaSchedule.tsx');
      const host=document.createElement('aside');host.id='area-accounting-fixture';document.body.append(host);
      DOM.createRoot(host).render(React.createElement(DesignAreaSchedule,{planner:window.shapePlanner}));
    });
    const schedule=page.locator('#area-accounting-fixture');
    await schedule.getByRole('heading',{name:'Current Design usable area',exact:true}).waitFor();
    assert.equal(await schedule.locator('tbody tr').count(),duplicate.project.floors.length);
    await page.evaluate(()=>{
      const planner=window.shapePlanner,space=planner.getScene().rooms.find(r=>r.derivedSpace);
      planner.execute({type:'classify-space',id:space.id,classification:'passage'});
    });
    await page.waitForFunction(floorId=>{
      const row=[...document.querySelectorAll('#area-accounting-fixture tbody tr')]
        .find(row=>row.querySelector('th').textContent===floorId);
      return row?.querySelectorAll('td')[2].textContent==='0 m²';
    },duplicate.project.activeFloorId);
    assert.equal((await state()).scene.metrics.roomCarpetM2,duplicate.scene.metrics.roomCarpetM2,
      'Area classification changed the total clear-floor quantity.');
    await page.evaluate(()=>window.shapePlanner.undo());
    assert.deepEqual(errors,[]);
    console.log('PASS native L/T/corners/reset and move/resize cancellation; exact passage canvas selection/classification/stale review; double-door inspector, copied placement and real palette drag; Undo/Redo, JSON and floor duplication.');
  }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
