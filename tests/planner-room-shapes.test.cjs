const test=require('node:test');
const assert=require('node:assert/strict');
const Regions=require('../planner-regions.js');
const Model=require('../planner-model.js');
const Projection=require('../planner-projection.js');
const l=[{x:0,y:0},{x:6,y:0},{x:6,y:2},{x:2,y:2},{x:2,y:6},{x:0,y:6}];
test('orthogonal room regions conserve L/T area without filling concave cutouts',()=>{
  const shape=Regions.orthogonalOutline(l);
  assert.equal(shape.areaM2,20);
  assert.deepEqual(shape.bounds,{x:0,y:0,w:6,h:6});
  assert.equal(Regions.containsRectangle(shape.regions,{x:3,y:3,w:1,h:1}),false);
  assert.equal(Regions.containsRectangle(shape.regions,{x:1,y:1,w:2,h:.5}),true);
  const t=Regions.orthogonalOutline([{x:0,y:0},{x:6,y:0},{x:6,y:2},{x:4,y:2},
    {x:4,y:6},{x:2,y:6},{x:2,y:2},{x:0,y:2}]);
  assert.equal(t.areaM2,20);
  assert.equal(Regions.orthogonalOutline([...l].reverse()).areaM2,20);
});
test('outward wall centrelines respect concave corners and conserve clear region containment',()=>{
  const shape=Regions.offsetOutline(l,.06);
  assert.deepEqual(shape.outline[3],{x:2.06,y:2.06});
  assert.deepEqual(shape.bounds,{x:-.06,y:-.06,w:6.119999999999999,h:6.119999999999999});
  assert(Regions.orthogonalOutline(l).regions.every(r=>Regions.containsRectangle(shape.regions,r)));
});
test('invalid diagonal, crossing, touching, collinear, degenerate and unknown outlines fail explicitly',()=>{
  for(const polygon of [
    [{x:0,y:0},{x:2,y:0},{x:3,y:2},{x:0,y:2}],
    [{x:0,y:0},{x:4,y:0},{x:4,y:4},{x:2,y:4},{x:2,y:-1},{x:0,y:-1}],
    [{x:0,y:0},{x:2,y:0},{x:4,y:0},{x:4,y:4},{x:0,y:4}],
    [{x:0,y:0},{x:0,y:0},{x:4,y:4},{x:0,y:4}],
    [{x:NaN,y:0},...l.slice(1)]
  ])assert.throws(()=>Regions.orthogonalOutline(polygon),/Planner regions/);
});
test('region union counts overlapping floor/wall strips exactly once without mutating inputs',()=>{
  const input=[{x:0,y:0,w:2,h:2},{x:1,y:0,w:2,h:2}],before=structuredClone(input);
  assert.equal(Regions.area(Regions.union(input)),6);
  assert.deepEqual(input,before);
});
function fixture(){
  const project=Model.createProject();
  const context={plate:{frontEdge:'N',width:12,depth:12},g:{W:12,D:12,outerX:0,outerY:0,outerW:12,outerD:12,
    coreX:.2,coreY:.2,coreW:11.6,coreD:11.6,frontEdge:'N',corridors:[],balconies:[]},
    cfg:{walls:{external:.2,internal:.1},ceilingHeight:3},plan:{
      placed:[{req:{id:'living-1',type:'living',label:'Living'},carpet:{x:1,y:1,w:6,h:6},
        module:{x:.95,y:.95,w:6.1,h:6.1},outline:l.map(p=>({x:p.x+1,y:p.y+1}))}],
      furniture:[],customOpenings:[],wallOpenings:[],openings:{doors:[],windows:[]},flexSpaces:[]}};
  return {project,context};
}
test('compiled L rooms publish exact area, physical notch walls and separately counted residual passage',()=>{
  const {context,project}=fixture(),before=structuredClone(context),scene=Model.buildScene(context,project);
  const living=scene.rooms.find(r=>r.sourceId==='living-1'),spaces=scene.rooms.filter(r=>r.derivedSpace);
  assert.equal(living.usableAreaM2,20);
  assert.equal(spaces.length,1);
  assert(Regions.containsRectangle(spaces[0].usableRegions,{x:4,y:4,w:1,h:1}));
  assert(!Regions.containsRectangle(living.usableRegions,{x:4,y:4,w:1,h:1}));
  assert(scene.walls.some(w=>!w.exterior&&Math.abs(w.start.x-3.05)<1e-7&&Math.abs(w.end.x-3.05)<1e-7));
  assert(!scene.walls.some(w=>!w.exterior&&Math.abs(w.start.x-7.05)<1e-7&&Math.min(w.start.y,w.end.y)>3.05));
  const occupied=Regions.offsetOutline(living.outline,.1).regions;
  assert(Math.abs(Regions.area(occupied)+scene.metrics.residualCarpetM2-11.6**2)<1e-7);
  assert(Math.abs(scene.metrics.roomCarpetM2-20-scene.metrics.residualCarpetM2)<1e-7);
  assert.deepEqual(context,before);
});
test('residual identities depend on boundary lineage, classification is exact and stale assignments stay unresolved',()=>{
  const {context,project}=fixture(),scene=Model.buildScene(context,project),space=scene.rooms.find(r=>r.derivedSpace);
  project.floors[0].spaceAssignments=[{id:'assignment-one',spaceKey:space.spaceKey,classification:'living',
    livingRoomId:'floor-1:living-1',regions:space.usableRegions}];
  const restored=Model.buildScene(context,Model.parseProject(JSON.stringify(project)));
  assert.equal(restored.rooms.find(r=>r.derivedSpace).livingRoomId,'floor-1:living-1');
  assert.equal(restored.metrics.livingExtensionCarpetM2,scene.metrics.residualCarpetM2);
  context.plan.placed[0].carpet.x+=.1;context.plan.placed[0].module.x+=.1;
  context.plan.placed[0].outline=context.plan.placed[0].outline.map(p=>({...p,x:p.x+.1}));
  const changed=Model.buildScene(context,project);
  assert.equal(changed.rooms.find(r=>r.derivedSpace).id,space.id);
  assert.equal(changed.rooms.find(r=>r.derivedSpace).type,'passage');
  assert(changed.diagnostics.some(d=>/saved leftover-space assignment/.test(d.message)));
  assert.equal(project.floors[0].spaceAssignments.length,1);
});
test('projection transforms actual outline and regions once, without filling the bounding cutout',()=>{
  const {context,project}=fixture();
  context.plate.sitePlot={x:-1,y:-2,w:14,h:16};
  const scene=Model.buildScene(context,project),projected=Projection.projectScene(scene);
  const room=projected.rooms.find(r=>r.sourceId==='living-1');
  assert.deepEqual(room.outline[0],{x:scene.rooms.find(r=>r.sourceId==='living-1').outline[0].x-scene.plot.x,
    y:scene.rooms.find(r=>r.sourceId==='living-1').outline[0].y-scene.plot.y});
  assert.equal(room.usableAreaM2,20);
});
test('shaped wall adjacency retains boundary lineage with a reservation in this or another room',()=>{
  for(const sameHost of [false,true]){
    const {context,project}=fixture();
    context.plan.placed.push({req:{id:'bed-1',type:'bedroom',label:'Bedroom'},
      carpet:{x:8,y:1,w:3,h:5},module:{x:7.95,y:.95,w:3.1,h:5.1}});
    const x=sameHost?4:8.6,y=sameHost?1.5:2;
    context.plan.placed.push({req:{id:'lift-1',type:'lift',label:'Lift',reserveFootprint:true},
      carpet:{x,y,w:1.2,h:.8},module:{x:x-.05,y:y-.05,w:1.3,h:.9}});
    const before=structuredClone(context),scene=Model.buildScene(context,project);
    assert.deepEqual(context,before);
    assert.equal(scene.diagnostics.filter(d=>d.level==='error').length,0);
    const living=scene.rooms.find(r=>r.sourceId==='living-1'),lift=scene.rooms.find(r=>r.sourceId==='lift-1');
    assert.deepEqual(lift.hostRoomIds,[sameHost?living.id:'floor-1:bed-1']);
    assert(Math.abs(living.usableAreaM2-(sameHost?20-1.4:20))<1e-7);
    assert(scene.walls.some(w=>w.roomIds.includes(living.id)&&Math.abs(w.start.x-3.05)<1e-7&&
      Math.abs(w.end.x-3.05)<1e-7));
    assert.deepEqual(Model.buildScene(context,Model.parseProject(JSON.stringify(project))).walls,scene.walls);
  }
});
test('a reservation in a shaped bounding-box cutout is not assigned to that room',()=>{
  const {context,project}=fixture();
  context.plan.placed.push({req:{id:'lift-1',type:'lift',label:'Lift',reserveFootprint:true},
    carpet:{x:4,y:4,w:1.2,h:1.2},module:{x:3.95,y:3.95,w:1.3,h:1.3}});
  const scene=Model.buildScene(context,project),living=scene.rooms.find(r=>r.sourceId==='living-1');
  assert.equal(living.usableAreaM2,20);
  assert.deepEqual(scene.rooms.find(r=>r.sourceId==='lift-1').hostRoomIds,[]);
});
test('double-leaf doors have opposite pivots, centre-meeting half leaves and one aperture in every wall direction',()=>{
  for(const [start,end] of [[{x:0,y:0},{x:4,y:0}],[{x:0,y:0},{x:0,y:4}],
    [{x:4,y:0},{x:0,y:0}],[{x:0,y:4},{x:0,y:0}]])for(const swing of ['left','right']){
    const wall={start,end},opening={kind:'hinged',offsetM:1,widthM:2,leafCount:2,hinge:'end',swing};
    const door=Model.doorGeometry(opening,wall);
    assert.equal(door.leaves.length,2);
    assert.deepEqual(door.leaves[0].closedEnd,door.leaves[1].closedEnd);
    assert.equal(Math.hypot(door.leaves[0].hinge.x-door.leaves[1].hinge.x,door.leaves[0].hinge.y-door.leaves[1].hinge.y),2);
    assert(door.leaves.every(leaf=>leaf.radiusM===1));
    assert.equal(door.leaves[0].arcSweep+door.leaves[1].arcSweep,1);
    assert.throws(()=>Model.doorGeometry({...opening,leafCount:3},wall),/leaf count/);
  }
});
test('real Light sensors and whole-house Airflow volumes include exact shaped and residual domains once',()=>{
  const Light=require('../planner-light.js'),Airflow=require('../planner-airflow.js'),Inputs=require('../planner-airflow-inputs.js');
  const {context,project}=fixture();
  context.plate.sitePlot={x:-1,y:-2,w:14,h:16};
  project.legacy.context=context;project.floors[0].legacy.context=structuredClone(context);
  const drawing=Projection.build(project),scene=drawing.scenes[0];
  assert.equal(drawing.diagnostics.length,0);
  const before=JSON.stringify({project,drawing});
  const light=Light.discover(drawing),air=Airflow.discover(drawing);
  assert.equal(light.rooms.length,scene.rooms.length);assert.equal(air.rooms.length,scene.rooms.length);
  const airflow=Inputs.build(air,drawing,project,{version:1,id:'shape-whole-house',zones:[],links:[],densityKgM3:null});
  assert.equal(airflow.scenario.zones.length,scene.rooms.length);
  const period={startUTC:'2026-09-15T06:00:00Z',endUTC:'2026-09-15T07:00:00Z'};
  const study=Light.createStudy(drawing,{version:1,workplanes:light.rooms.map((r,i)=>({
    id:`shape-plane-${i}`,room:r.ref,heightM:.8,spacingM:1})),sky:{enabled:false},minSunAltitudeDeg:1,
    windowOptics:{mode:'ideal-clear'},neighbors:Object.fromEntries(['front','right','rear','left'].map(s=>[s,{state:'clear'}])),
    neighborBoxes:[],roofContext:[],period,samples:[{...period,sampleUTC:'2026-09-15T06:30:00Z',sunENU:{east:0,north:0,up:1}}]}).getResult();
  for(const room of scene.rooms){
    const ref=air.rooms.find(r=>r.ref.entityId===room.id);
    assert.equal(ref.usableAreaM2,room.usableAreaM2);
    const zone=airflow.scenario.zones.find(z=>z.room.entityId===room.id);
    assert.equal(zone.volumeM3,room.usableAreaM2*scene.wallHeightM);
    const sensors=study.sensors.filter(s=>s.room.entityId===room.id);
    assert(sensors.length,`No sensors for ${room.id}`);
    assert(Math.abs(sensors.reduce((sum,s)=>sum+s.areaWeightM2,0)-room.usableAreaM2)<1e-7);
    assert(sensors.every(s=>Regions.containsRectangle(room.usableRegions,s.cell)));
  }
  assert(Math.abs(airflow.scenario.zones.reduce((sum,z)=>sum+z.volumeM3,0)-scene.metrics.roomCarpetM2*scene.wallHeightM)<1e-7);
  assert.equal(JSON.stringify({project,drawing}),before);
});
test('duplicate hosted door sources cannot silently disagree on leaf arrangement or nominal span',()=>{
  const {context,project}=fixture(),wall=Model.buildScene(context,project).walls.find(w=>w.exterior);
  const source={id:'shared-door',kind:'hinged',wallId:wall.id,offsetM:.2,widthM:1.8,heightM:2.1};
  context.plan.customOpenings=[source,{...source,leafCount:1}];
  assert.equal(Model.buildScene(context,project).openings.filter(o=>o.sourceId===source.id).length,1);
  for(const change of [{leafCount:2},{nominalLeafWidthM:.8}]){
    context.plan.customOpenings=[source,{...source,...change}];
    assert.throws(()=>Model.buildScene(context,project),/Duplicate opening source id.*conflicting/);
  }
});
