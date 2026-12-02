'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Metrics=require('../planner-airflow.js').metrics;
function network(zones,flows,cells=[]){
  return {status:'converged',balanced:true,zoneResults:zones.map((z,i)=>({
    id:z.id,roomRef:{floorId:`floor-${i}`,entityId:z.id},volumeM3:z.volume,
    directOutsideInflowM3s:z.outside||0,transferInflowM3s:z.transfer||0,
    directOutsideInflowACH:(z.outside||0)*3600/z.volume})),flowResults:flows,
    inventory:{rooms:zones.map((z,i)=>({ref:{floorId:`floor-${i}`,entityId:z.id},usableAreaM2:10,label:z.id}))},
    planField:{rooms:zones.map(z=>({zoneId:z.id,status:cells.some(c=>c.zoneId===z.id)?'complete':'unavailable'})),cells}};
}
test('single-zone ideal reference agrees with exponential analytic 90/95/99 times to one second',()=>{
  const value=network([{id:'a',volume:360,outside:.4}],[{from:'outside',to:'a',m3s:.4},{from:'a',to:'outside',m3s:.4}]);
  const before=JSON.stringify(value),result=Metrics.run(value);
  assert.equal(result.wholeHouse.directOutsideACH,4);
  for(const pct of [90,95,99]){
    const seconds=-Math.log(1-pct/100)*360/.4;
    assert.ok(Math.abs(result.rooms[0].dilution[`t${pct}Minutes`]*60-seconds)<=1);
  }
  assert.equal(JSON.stringify(value),before);
});
test('series transfer-air dilution is slower than falsely treating transfer air as clean',()=>{
  const value=network([{id:'a',volume:100,outside:1},{id:'b',volume:100,transfer:1}],
    [{from:'outside',to:'a',m3s:1},{from:'a',to:'b',m3s:1},{from:'b',to:'outside',m3s:1}]);
  const result=Metrics.run(value),b=result.rooms[1].dilution;
  assert.equal(result.wholeHouse.directOutsideACH,18);
  assert.equal(result.rooms[1].directOutsideACH,0);
  assert.ok(b.t95Minutes>result.rooms[0].dilution.t95Minutes);
  const time=b.t95Minutes*60,analytic=(1+time/100)*Math.exp(-time/100);
  assert.ok(analytic<=.05&&analytic>.0495);
});
test('reversed links, sealed rooms and recirculation retain no finite horizon threshold',()=>{
  const value=network([{id:'a',volume:100,outside:1},{id:'b',volume:100},{id:'c',volume:100}],
    [{from:'a',to:'outside',m3s:-1},{from:'outside',to:'a',m3s:-1},
      {from:'b',to:'c',m3s:1},{from:'c',to:'b',m3s:1}]);
  const result=Metrics.run(value);
  assert.ok(result.rooms[0].dilution.t95Minutes>0);
  assert.equal(result.rooms[1].dilution.t95Minutes,null);
  assert.equal(result.rooms[2].dilution.remainingPctAtHorizon,100);
  assert.equal(result.wholeHouse.t95AllRoomsMinutes,null);
});
test('area-weighted coverage distinguishes evaluated area from unavailable usable area',()=>{
  const value=network([{id:'a',volume:20},{id:'b',volume:20}],[],[
    {zoneId:'a',rect:{w:1,h:1},speedMps:0},
    {zoneId:'a',rect:{w:2,h:2},speedMps:.2}]);
  value.metrics=Metrics.run(value);
  const coverage=Metrics.coverage(value,.1,.3);
  assert.equal(coverage[0].withinPct,80);
  assert.equal(coverage[0].belowPct,20);
  assert.equal(coverage[0].evaluatedAreaPct,50);
  assert.equal(coverage[1].withinPct,null);
  assert.equal(value.metrics.rooms[0].meanSpeedMps,.16);
  assert.equal(value.metrics.rooms[0].p50SpeedMps,.2);
  assert.throws(()=>Metrics.coverage(value,.3,.1),/larger maximum/);
});
test('blocked or nonconverged evidence does not publish ventilation or dilution success',()=>{
  const value=network([{id:'a',volume:20}],[]);
  value.status='blocked';value.balanced=false;
  assert.equal(Metrics.run(value).status,'unavailable');
  assert.equal(Metrics.run(value).rooms.length,0);
});
test('dilution explains exact zero-flow and no-outdoor-path separately from a finite horizon cutoff',()=>{
  const value=network([{id:'zero',volume:100},{id:'cycle-a',volume:100},{id:'cycle-b',volume:100},
    {id:'slow',volume:100,outside:.00001}],
    [{from:'cycle-a',to:'cycle-b',m3s:1},{from:'cycle-b',to:'cycle-a',m3s:1},
      {from:'outside',to:'slow',m3s:.00001},{from:'slow',to:'outside',m3s:.00001}]);
  const rooms=Metrics.run(value).rooms;
  assert.equal(rooms[0].dilution.limitation,'no-inflow');
  assert.equal(rooms[0].dilution.remainingPctAtHorizon,100);
  assert.equal(rooms[1].dilution.limitation,'no-outdoor-path');
  assert.equal(rooms[3].dilution.limitation,null);
  assert.equal(rooms[3].dilution.t95Minutes,null);
  assert.ok(rooms[3].dilution.remainingPctAtHorizon<100);
});
