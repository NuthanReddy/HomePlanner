'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Generator = require('../planner-layout-generator.js');
const Regions = require('../planner-regions.js');

const EPS = 1e-7, WALL = 0.1;
const intersects = (a, b) => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS &&
  a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
const inside = (rect, bounds) => rect.x >= bounds.x - EPS && rect.y >= bounds.y - EPS &&
  rect.x + rect.w <= bounds.x + bounds.w + EPS && rect.y + rect.h <= bounds.y + bounds.h + EPS;
function subtract(rects, used) {
  const result = [];
  for (const rect of rects) {
    if (!intersects(rect, used)) { result.push(rect); continue; }
    const right = rect.x + rect.w, bottom = rect.y + rect.h;
    const usedRight = used.x + used.w, usedBottom = used.y + used.h;
    if (used.x > rect.x + EPS) result.push({ x: rect.x, y: rect.y, w: used.x - rect.x, h: rect.h });
    if (usedRight < right - EPS) result.push({ x: usedRight, y: rect.y, w: right - usedRight, h: rect.h });
    if (used.y > rect.y + EPS) result.push({ x: rect.x, y: rect.y, w: rect.w, h: used.y - rect.y });
    if (usedBottom < bottom - EPS) result.push({ x: rect.x, y: usedBottom, w: rect.w, h: bottom - usedBottom });
  }
  return result.filter(rect => rect.w > EPS && rect.h > EPS);
}
const scoreLess = (a, b) => !b || a.some((value, index) => Math.abs(value - b[index]) > EPS &&
  a.slice(0, index).every((prior, priorIndex) => Math.abs(prior - b[priorIndex]) <= EPS) &&
  value < b[index]);

function fixture(overrides = {}) {
  const context = { placed: null };
  const dependencies = {
    internalWallM: WALL,
    epsilon: EPS,
    subtractFree: subtract,
    occupiedBounds: item => item.module,
    serviceKeepClear: () => [],
    rectInside: inside,
    carpetModule: carpet => ({ x: carpet.x - WALL / 2, y: carpet.y - WALL / 2,
      w: carpet.w + WALL, h: carpet.h + WALL }),
    moduleClear(module, id, request, placement, geometry) {
      return inside(module, geometry.core) && !placement.placed.some(item => item.req.id !== id && intersects(item.module, module));
    },
    balconyTouches: () => false,
    balconyEligible: () => true,
    hardAdjacencyValid: () => true,
    servicePlacementRank: () => [0, 0, 0],
    directionPenalty: () => 0,
    adjacencyPenalty: () => 0,
    rolePenalty: () => 0,
    recalculatePlan(plan, geometry) {
      plan.carpetArea = plan.placed.reduce((sum, item) => sum + item.carpet.w * item.carpet.h, 0);
      plan.unassigned = geometry.core.w * geometry.core.h -
        plan.placed.reduce((sum, item) => sum + item.module.w * item.module.h, 0);
      return plan;
    },
    balconyAttachments: () => [],
    circulationAnalysis: () => ({ inaccessible: [] }),
    scoreLess,
    assignBalconies: () => {},
    optimizeLeftovers: plan => plan
  };
  context.generator = Generator.create({ ...dependencies, ...overrides });
  return context;
}

const requests = [
  { id: 'living-1', type: 'living', priority: 0, seq: 0,
    range: { minW: 3, minD: 3, maxW: 4, maxD: 4 } },
  { id: 'bed-1', type: 'bedroom', priority: 1, seq: 1,
    range: { minW: 2.5, minD: 3, maxW: 3.5, maxD: 4 } }
];
const geometry = { core: { x: 0, y: 0, w: 8, h: 7 }, balconies: [] };

test('staged reservations stay inside supplied host regions and preserve fixed ordinary rooms and rotation', () => {
  const bounds=item=>item.req.reserveFootprint?Regions.reservationBounds(item.carpet,item.module):item.module;
  const generator=fixture({
    occupiedBounds:bounds,
    moduleClear(module,id,req,placement,g){
      return inside(module,g.core)&&!placement.placed.some(item=>
        item.req.id!==id&&item.req.reserveFootprint&&intersects(bounds(item),module));
    }
  }).generator;
  const host={req:requests[0],carpet:{x:1.05,y:1.05,w:5.9,h:4.9},module:{x:1,y:1,w:6,h:5}};
  const lift={id:'lift-1',type:'lift',label:'Lift',reserveFootprint:true,priority:1,seq:0,
    range:{minW:1.1,minD:1.6,maxW:1.1,maxD:1.6}};
  const regions=[{x:4,y:2,w:2.2,h:2.5},{x:4,y:2,w:1,h:1}],before=structuredClone({host,lift,regions});
  const result=generator.packAttempt(geometry,[lift],'minimum',0,0,[host],[],null,{regions,allowRotation:false});
  assert.equal(result.unmet.length,0);
  assert.deepEqual(result.placed[0],host);
  assert.equal(result.placed[1].rotated,false);
  assert(inside(bounds(result.placed[1]),regions[0]));
  assert.deepEqual({host,lift,regions},before);
  const rejected=generator.packAttempt(geometry,[lift],'minimum',0,0,[host],[],null,
    {regions:[{x:4,y:2,w:.5,h:.5}],allowRotation:false});
  assert.deepEqual(rejected.unmet,[lift],'An unfit service request was dropped or placed outside its host.');
  assert.deepEqual(rejected.placed,[host]);
});

test('seeded search is reproducible, varied and honors disabled rotation', () => {
  const generator=fixture().generator;
  const first=generator.packVariant(geometry,requests,10,false);
  assert.deepEqual(first,generator.packVariant(geometry,requests,10,false));
  assert(first.placed.every(item=>!item.rotated));
  assert.notDeepEqual(first.placed,generator.packVariant(geometry,requests,999,false).placed);
  assert.throws(()=>generator.packVariant(geometry,requests,-1),/seed/);
});
test('access-aware variants place living first and rank current modeled access before soft preferences', () => {
  let probes = 0;
  const generator = fixture({
    directionPenalty: (request, module) => module.y === 0 ? 10 : 0,
    circulationAnalysis: (_geometry, plan) => {
      probes++;
      return { inaccessible: plan.placed.filter(item => item.req.type === 'living' && item.module.y > EPS) };
    }
  }).generator;
  const before = structuredClone({ geometry, requests });
  const result = generator.packVariant(geometry, requests, 10, false, true);
  assert(probes > 1, 'Access was not evaluated for candidate placements.');
  assert.equal(result.placed[0].req.type, 'living');
  assert.equal(result.placed[0].module.y, 0, 'Soft preference overrode entrance access.');
  assert.deepEqual(result, generator.packVariant(geometry, requests, 10, false, true));
  assert.deepEqual({ geometry, requests }, before, 'Detached access probes mutated source geometry.');
});
test('bounded beam search retains alternatives when the greedy first placement blocks a later room', () => {
  const core={core:{x:0,y:0,w:8,h:4},balconies:[]};
  const programme=requests.map(request=>({...request,range:{minW:3,minD:3,maxW:3,maxD:3}}));
  const generator=fixture({
    directionPenalty:(_request,module)=>module.x*100,
    moduleClear(module,id,request,placement,g){
      return inside(module,g.core)&&!placement.placed.some(item=>intersects(item.module,module))&&
        (request.type!=='bedroom'||Math.abs(module.x-g.core.x)<EPS&&Math.abs(module.y-g.core.y)<EPS);
    }
  }).generator;
  const before=structuredClone({core,programme});
  const greedy=generator.packVariant(core,programme,10,false,true);
  assert.equal(greedy.unmet.length,1,'Fixture no longer exercises a failed greedy branch.');
  const result=generator.packBeam(core,programme,10,false,true);
  assert.equal(result.unmet.length,0);
  assert(result.alternatives.length>0);
  assert(result.search.explored<=result.search.budget);
  for(const candidate of result.alternatives)
    assert.deepEqual(Generator.validateCandidate(candidate,programme,core.core,null,{requireAccess:false,allowRotation:false,internalWallM:WALL}),[]);
  assert.deepEqual(result,generator.packBeam(core,programme,10,false,true));
  assert.deepEqual({core,programme},before);
});
test('bounded beam failure retains every unmet request instead of presenting a partial success', () => {
  const generator=fixture({moduleClear:()=>false}).generator;
  const result=generator.packBeam(geometry,requests,1,false);
  assert.equal(result.placed.length,0);
  assert.deepEqual(result.unmet,requests);
  assert.equal(result.alternatives.length,0);
});
test('AI search prunes short pooja/bathroom contacts using the same rule as final validation', () => {
  const programme=[
    {id:'pooja',type:'pooja',priority:0,seq:0,range:{minW:1,minD:1,maxW:1,maxD:1}},
    {id:'bath',type:'bathroom',priority:1,seq:1,range:{minW:.1,minD:.1,maxW:.1,maxD:.1}}
  ];
  const g={core:{x:0,y:0,w:1.3,h:1.1},balconies:[]};
  const generator=fixture({
    moduleClear(module,_id,request,placement){
      const x=request.type==='pooja'?0:1.1;
      return Math.abs(module.x-x)<EPS&&Math.abs(module.y)<EPS&&
        !placement.placed.some(item=>intersects(item.module,module));
    }
  }).generator;
  const legacy=generator.packAttempt(g,programme,'minimum','service',0);
  assert.equal(legacy.unmet.length,0);
  assert(Generator.validateCandidate(legacy,programme,g.core,null,{requireAccess:false})
    .some(message=>message.includes('prohibited wall')));
  assert.equal(generator.packVariant(g,programme,1,false).unmet.length,1);
});
test('independent validator rejects counts, collisions and range violations despite generator score', () => {
  const plan=fixture().generator.packVariant(geometry,requests,10,false);
  const validate=value=>Generator.validateCandidate(value,requests,geometry.core,null,{requireAccess:false});
  assert.deepEqual(validate(plan),[]);
  const copy=structuredClone(plan);copy.placed[1].module=copy.placed[0].module;
  assert(validate(copy).some(message=>message.includes('overlap')));
  copy.placed[0].carpet.w=100;
  assert(validate(copy).some(message=>message.includes('dimensions')));
  assert(validate({...plan,placed:[]}).some(message=>message.includes('every')));
});
test('independent access check requires actual modeled doors, not geometric contact', () => {
  const plan=fixture().generator.packVariant(geometry,requests,10,false);
  const scene={rooms:requests.map(req=>({id:`floor:${req.id}`,sourceId:req.id,type:req.type})),
    walls:[],openings:[],unresolvedOpenings:[],diagnostics:[]};
  assert(Generator.validateCandidate(plan,requests,geometry.core,scene).some(message=>message.includes('entrance')));
  scene.walls=[{id:'entry-wall',exterior:true}];
  scene.openings=[
    {kind:'hinged',roomId:'floor:living-1',wallId:'entry-wall'},
    {kind:'hinged',roomId:'floor:living-1',targetRoomId:'floor:bed-1',wallId:'internal'}
  ];
  assert.deepEqual(Generator.validateCandidate(plan,requests,geometry.core,scene),[]);
});
test('incomplete proposals report missing rooms without cascading access failures', () => {
  const plan=fixture().generator.packVariant(geometry,requests,10,false);
  plan.placed.pop();plan.unmet=[requests[1]];
  const scene={rooms:[],walls:[],openings:[],unresolvedOpenings:[],diagnostics:[]};
  const failures=Generator.validateCandidate(plan,requests,geometry.core,scene);
  assert(failures.some(message=>message.includes('every requested room')));
  assert(!failures.some(message=>message.includes('entrance/door')));
});

test('extracted generator produces deterministic non-overlapping plans', () => {
  const generator = fixture().generator;
  const first = generator.packProgram(geometry, {}, requests);
  const second = generator.packProgram(geometry, {}, requests);
  assert.deepEqual(second, first);
  assert.equal(first.unmet.length, 0);
  assert.equal(first.placed.length, 2);
  assert.equal(intersects(first.placed[0].module, first.placed[1].module), false);
  first.placed.forEach(item => assert.equal(inside(item.module, geometry.core), true));
});

test('request ordering keeps services first and ensuite bathrooms after their bedrooms', () => {
  const generator = fixture().generator;
  const ordered = generator.order([
    ...requests,
    { id: 'bath-2', type: 'bathroom', accessMode: 'ensuite', bedroomId: 'bed-1', priority: 4, seq: 2,
      range: { minW: 1, minD: 1, maxW: 2, maxD: 2 } },
    { id: 'stair-1', type: 'staircase', priority: 6, seq: 3,
      range: { minW: 2, minD: 1, maxW: 2, maxD: 1 } }
  ], 'large');
  assert.equal(ordered[0].id, 'stair-1');
  assert.ok(ordered.findIndex(item => item.id === 'bath-2') > ordered.findIndex(item => item.id === 'bed-1'));
});

test('missing generator dependencies fail explicitly', () => {
  assert.throws(() => Generator.create({ internalWallM: WALL, epsilon: EPS }), /dependency/);
});
