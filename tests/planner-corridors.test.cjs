const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Corridors=require('../planner-corridors.js');
const Regions=require('../planner-regions.js');
const Generator=require('../planner-layout-generator.js');
const Model=require('../planner-model.js');
const {remapFloor}=require('../planner-bridge.js');
const html=fs.readFileSync('index.html','utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const moduleFor=r=>({x:r.x-.06,y:r.y-.06,w:r.w+.12,h:r.h+.12});
function fixtures(){
  const corridor={req:{id:'corridor-1',type:'corridor',label:'Corridor 1'},carpet:{x:2,y:2,w:1,h:5}};
  const stair={req:{id:'stair-1',type:'staircase',label:'Stair 1',reserveFootprint:true,corridorRequired:true,
    corridorId:'corridor-1',stairEnclosure:'open',stairEntryEdge:'W',passageWidthM:1},carpet:{x:3.12,y:3,w:3,h:2}};
  for(const p of [corridor,stair])p.module=moduleFor(p.carpet);
  return {corridor,stair};
}
function helpers(){
  const api=vm.createContext({
    RoomCorridors:Corridors,RoomRegions:Regions,ROOM_EPS:1e-7,ROOM_DOOR_WIDTH:.9,ROOM_DOOR_MIN:.68,
    ROOM_PASSAGE_MIN:.9,INT_WALL:.12,FT:.3048,window:{},
    roomClamp:(n,a,b)=>Math.max(a,Math.min(b,n)),roomHardAdjacencyValid:()=>true,
    roomSaveManualLayout(){},roomAssignBalconies(){},roomPlanOpenings:()=>({doors:[],windows:[]}),
    roomApplySavedOpenings(){},roomPlanFurniture(){},roomSvgPlan(){},roomManualHint(){},
    roomEditBlocked:(ctx,message)=>{ctx.editError=message;return false;}
  });
  for(const name of ['roomRectInside','roomIntersects','roomCarpetModule','roomOccupiedBounds',
    'roomPlacementRegions','roomTransformOutline','roomPlacementConflict','roomModuleInside','roomModuleClear','roomServiceKeepClear',
    'roomStairEntryEdge','roomStairApproach','roomCorridorMoveGroup','roomEditableError','roomCommitManual','roomSnapCandidate','roomMoveCandidate']){
    vm.runInContext(html.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))[0],api);
  }
  api.roomRecalculatePlan=()=>{};
  return api;
}
function context(placed){
  return {g:{core:{x:.25,y:.25,w:18,h:16},balconies:[]},plan:{placed},cfg:{},signature:'fixture'};
}
test('corridor connection requires the entry end and entire supplied clear approach',()=>{
  const {corridor,stair}=fixtures();
  assert.equal(Corridors.connection(stair,[corridor,stair],.12).corridorId,'corridor-1');
  assert.equal(Corridors.connection({...stair,req:{...stair.req,stairEntryEdge:'E'}},[corridor],.12),null);
  assert.equal(Corridors.connection({...stair,req:{...stair.req,passageWidthM:1.01}},[corridor],.12),null);
  assert.equal(Corridors.connection({...stair,req:{...stair.req,passageWidthM:0}},[corridor],.12),null);
  assert.equal(Corridors.connection({...stair,carpet:{...stair.carpet,y:1.9},module:{...stair.module,y:1.84}},[corridor],.12),null);
  assert.equal(Corridors.connection({...stair,req:{...stair.req,corridorId:'deleted-id'}},[corridor],.12),null);
});
test('snap candidates attach actual reserved bounds without changing their dimensions',()=>{
  const {corridor,stair}=fixtures(),moved={...stair,carpet:{...stair.carpet,x:8,y:9},module:moduleFor({...stair.carpet,x:8,y:9})};
  const candidates=Corridors.candidates(moved,[corridor],.12);
  assert.ok(candidates.length);
  for(const next of candidates){
    assert.equal(next.rect.w,stair.carpet.w);assert.equal(next.rect.h,stair.carpet.h);
    assert.ok(Corridors.connection({...moved,carpet:next.rect,module:moduleFor(next.rect),
      req:{...moved.req,stairEntryEdge:next.edge}},[corridor],.12));
  }
  assert.deepEqual(stair,fixtures().stair);
});
test('attachment uses the actual asymmetric reservation allowances',()=>{
  const {corridor,stair}=fixtures();
  const asymmetric={...stair,carpet:{x:3.2,y:3,w:3,h:2},module:{x:3.1,y:2.94,w:3.14,h:2.18}};
  const connection=Corridors.connection(asymmetric,[corridor],.12);
  assert.ok(connection);
  assert.ok(Math.abs(connection.approach.h-2.36)<1e-7);
  assert.equal(Corridors.connection({...asymmetric,module:{...asymmetric.module,x:3.09}},[corridor],.12),null);
});
test('floor duplication preserves opaque and unresolved corridor source identities',()=>{
  const floor={id:'a',legacy:{context:{plan:{placed:[
    {req:{id:'a:corridor'}},{req:{id:'stair',corridorId:'a:corridor'}},
    {req:{id:'detached-stair',corridorId:'a:deleted-corridor'}}
  ]}},manualLayouts:[['layout',{rooms:{stair:{corridorId:'a:corridor'}}}]]}};
  const copied=remapFloor(floor,'a','b');
  assert.equal(copied.id,'b');
  assert.equal(copied.legacy.context.plan.placed[1].req.corridorId,'a:corridor');
  assert.equal(copied.legacy.context.plan.placed[2].req.corridorId,'a:deleted-corridor');
  assert.equal(copied.legacy.manualLayouts[0][1].rooms.stair.corridorId,'a:corridor');
});
test('a missing required corridor cannot be replaced by a generic hall-access pass',()=>{
  const {stair}=fixtures();
  const living={req:{id:'living-1',type:'living'},module:{x:0,y:0,w:10,h:3}};
  const api=vm.createContext({RoomCorridors:Corridors,ROOM_EPS:1e-7,INT_WALL:.12,FT:.3048,
    ROOM_DOOR_WIDTH:.9,ROOM_DOOR_MIN:.68,roomUsablePassages:()=>[],
    roomCorridorOpenings:()=>[{edge:'W'}],roomSharedOpening:()=>({edge:'W',available:2}),
    roomStairEntryEdge:()=> 'W',roomEdgeSegment:()=>({}),roomReservationHostOpenings:()=>[]});
  vm.runInContext(html.match(/function roomCirculationAnalysis\([^]*?\n\}/)[0],api);
  const g={F:0,coreY:0},plan={placed:[living,stair]};
  assert.equal(api.roomCirculationAnalysis(g,plan).accessByRoom.has(stair.req.id),false);
  const legacy={...stair,req:{...stair.req}};
  delete legacy.req.corridorRequired;delete legacy.req.corridorId;
  assert.equal(api.roomCirculationAnalysis(g,{placed:[living,legacy]}).accessByRoom.has(stair.req.id),true);
});
test('corridor movement previews are detached and carry attached stairs atomically; blocked moves retain both',()=>{
  const api=helpers(),{corridor,stair}=fixtures(),ctx=context([corridor,stair]);
  const original=copy(ctx.plan.placed),rect={...corridor.carpet,x:4,y:4};
  assert.equal(api.roomEditableError(ctx,{kind:'room',room:corridor},rect),null);
  assert.deepEqual(ctx.plan.placed,original);
  assert.equal(api.roomCommitManual(ctx,corridor,rect,false,false),true);
  assert.equal(stair.carpet.x,5.12);assert.equal(stair.carpet.y,5);
  assert.ok(Corridors.connection(stair,ctx.plan.placed,.12));
  const before=copy(ctx.plan.placed);
  assert.equal(api.roomCommitManual(ctx,corridor,{...corridor.carpet,x:16},false,false),false);
  assert.deepEqual(copy(ctx.plan.placed),before);
  assert.match(ctx.editError,/attached staircase/);
});
test('corridor shrink cannot strand attached stairs; missing attachment blocks stair edits but not legacy stairs',()=>{
  const api=helpers(),{corridor,stair}=fixtures(),ctx=context([corridor,stair]);
  assert.match(api.roomEditableError(ctx,{kind:'room',room:corridor},{...corridor.carpet,w:.5}),/attached staircase/);
  ctx.plan.placed=[stair];
  assert.match(api.roomEditableError(ctx,{kind:'room',room:stair},{...stair.carpet,x:4}),/corridor/);
  const legacy={...stair,req:{id:'legacy-stair',type:'staircase',reserveFootprint:true}};
  ctx.plan.placed=[legacy];
  assert.equal(api.roomEditableError(ctx,{kind:'room',room:legacy},{...legacy.carpet,x:4}),null);
});
test('new stairs remain unplaced without corridors; generator places corridors before stairs and locks entry',()=>{
  const api=helpers();
  const generator=Generator.create({internalWallM:.12,epsilon:1e-7,subtractFree:(free,rect)=>free.flatMap(r=>Regions.subtractRectangle(r,[rect])),
    occupiedBounds:api.roomOccupiedBounds,serviceKeepClear:api.roomServiceKeepClear,rectInside:api.roomRectInside,
    carpetModule:api.roomCarpetModule,moduleClear:api.roomModuleClear,balconyTouches:()=>false,balconyEligible:()=>true,
    hardAdjacencyValid:()=>true,servicePlacementRank:()=>[0],directionPenalty:()=>0,adjacencyPenalty:()=>0,
    rolePenalty:()=>0,recalculatePlan:plan=>Object.assign(plan,{carpetArea:0,unassigned:0}),
    balconyAttachments:()=>[],circulationAnalysis:()=>({inaccessible:[]}),
    scoreLess:(a,b)=>!b||a.some((n,i)=>n<b[i]&&a.slice(0,i).every((v,j)=>v===b[j])),
    assignBalconies(){},optimizeLeftovers(){}});
  const stair={id:'stair-1',type:'staircase',corridorRequired:true,reserveFootprint:true,passageWidthM:1,
    range:{minW:3,minD:2,maxW:3,maxD:2},seq:1,priority:1};
  const corridor={id:'corridor-1',type:'corridor',range:{minW:1,minD:5,maxW:1,maxD:5},seq:2,priority:2};
  const g=context([]).g;
  assert.equal(generator.packAttempt(g,[stair],'minimum','large',0).placed.length,0);
  const plan=generator.packAttempt(g,[stair,corridor],'minimum','large',0);
  assert.equal(plan.unmet.length,0);
  const placed=plan.placed.find(p=>p.req.type==='staircase');
  assert.equal(placed.req.corridorId,'corridor-1');
  assert.ok(Corridors.connection(placed,plan.placed,.12));
});
test('shared scene contains an open corridor, stable stair link and missing-access diagnostics after deletion',()=>{
  const {corridor,stair}=fixtures(),project=Model.createProject();
  const cfg={walls:{internal:.12,external:.25},ceilingHeight:3};
  const g={W:20,D:18,outerX:0,outerY:0,outerW:20,outerD:18,coreX:.25,coreY:.25,coreW:19.5,coreD:17.5,
    corridors:[],balconies:[],frontEdge:'N'};
  const make=placed=>Model.buildScene({plate:{width:20,depth:18,frontEdge:'N'},cfg,g,plan:{placed,openings:{doors:[],windows:[]},furniture:[]}},project);
  const scene=make([corridor,stair]),room=scene.rooms.find(r=>r.sourceId==='stair-1');
  assert.equal(room.corridorAccess,'connected');
  assert.ok(room.corridorId.endsWith(':corridor-1'));
  assert.ok(!scene.walls.some(w=>w.roomIds.includes(scene.rooms.find(r=>r.type==='corridor').id)));
  const removed=make([stair]);
  const retained=removed.rooms.find(r=>r.sourceId==='stair-1');
  assert.equal(retained.corridorAccess,'missing');
  assert.deepEqual(retained.rect,room.rect);
  assert.ok(removed.diagnostics.some(d=>/no connected corridor/.test(d.message)));
});
test('an open corridor excludes an adjacent wall band and supplies its exact side without changing authored geometry',()=>{
  const project=Model.createProject(),cfg={walls:{internal:.127,external:.254},ceilingHeight:3};
  const g={W:12,D:12,outerX:0,outerY:0,outerW:12,outerD:12,
    coreX:.254,coreY:.254,coreW:11.492,coreD:11.492,corridors:[],balconies:[],frontEdge:'N'};
  const kitchen={req:{id:'kitchen-1',type:'kitchen',label:'Kitchen'},module:{x:4,y:4,w:4,h:3},
    carpet:{x:4.0635,y:4.0635,w:3.873,h:2.873}};
  const corridor={req:{id:'corridor-1',type:'corridor',label:'Rear corridor'},
    module:{x:4,y:6.9565,w:4,h:1.4},carpet:{x:4.0635,y:7.02,w:3.873,h:1.273}};
  const context={plate:{width:12,depth:12,frontEdge:'N'},cfg,g,
    plan:{placed:[kitchen,corridor],openings:{doors:[{id:'rear-door',roomId:'kitchen-1',
      edge:'S',fraction:.5,width:1,height:2,openFraction:1}],windows:[]},furniture:[]}};
  const before=JSON.stringify({project,context}),scene=Model.buildScene(context,project);
  const room=scene.rooms.find(r=>r.sourceId==='corridor-1');
  assert.deepEqual(room.rect,corridor.carpet);
  assert.ok(room.wallOccupiedAreaM2>0);
  assert.ok(room.usableAreaM2<room.rect.w*room.rect.h);
  const wall=scene.walls.find(w=>w.roomIds.includes(room.id)&&w.roomIds.some(id=>id.endsWith(':kitchen-1')));
  assert.ok(wall,'The actual common wall owns both room sides, without inventing a new wall');
  for(const r of room.usableRegions)assert.equal(Regions.intersection(r,
    {x:wall.start.x,y:wall.start.y-wall.thicknessM/2,w:wall.end.x-wall.start.x,h:wall.thicknessM}),null);
  const aperture=scene.openings.find(o=>o.sourceId==='rear-door');
  assert.ok(aperture);
  assert.ok(wall.openings.some(o=>o.id===aperture.id));
  assert.equal(JSON.stringify({project,context}),before);
});
