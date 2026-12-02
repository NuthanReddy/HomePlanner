'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFixture,controllerFor}=require('./fixtures/drawing-fixtures.cjs');
const clone=value=>JSON.parse(JSON.stringify(value));
test('AI adoption requires explicit confirmation and matching exact source, with no side effects on rejection',()=>{
  const planner=controllerFor(createFixture('multiple-floors').project),before=planner.exportProject();
  const command={type:'use-ai-plan',sourceKey:before,floorId:planner.getProject().activeFloorId,legacy:clone(planner.getProject().legacy)};
  assert.throws(()=>planner.execute(command),/confirm/);
  assert.throws(()=>planner.execute({...command,confirmReplacement:true,sourceKey:'stale'}),/changed/);
  assert.equal(planner.exportProject(),before);
  assert.equal(planner.canUndo(),false);
});
test('AI adoption replaces only active-floor legacy and supports one exact Undo/Redo',()=>{
  const planner=controllerFor(createFixture('multiple-floors').project),before=clone(planner.getProject());
  const legacy=clone(before.legacy);
  legacy.context.plan.furniture=[];legacy.context.plan.openings={doors:[],windows:[]};
  const requests=legacy.context.plan.placed.map(item=>({...item.req,range:{
    minW:item.carpet.w,minD:item.carpet.h,maxW:item.carpet.w,maxD:item.carpet.h}}));
  planner.execute({type:'use-ai-plan',confirmReplacement:true,sourceKey:planner.exportProject(),floorId:before.activeFloorId,legacy,
    requests,allowRotation:true,requireAccess:false});
  const after=clone(planner.getProject());
  assert.equal(after.revision,before.revision+1);
  assert.deepEqual(after.floors.filter(f=>f.id!==before.activeFloorId),before.floors.filter(f=>f.id!==before.activeFloorId));
  assert.equal(planner.undo(),true);
  assert.deepEqual(planner.getProject().legacy,before.legacy);
  assert.equal(planner.canUndo(),false);
  assert.equal(planner.redo(),true);
  assert.deepEqual(planner.getProject().legacy,after.legacy);
});
test('AI adoption independently refuses invalid geometry before changing the adapter or history',()=>{
  const planner=controllerFor(createFixture('multiple-floors').project),before=planner.exportProject();
  const legacy=clone(planner.getProject().legacy);
  const requests=legacy.context.plan.placed.map(item=>({...item.req,range:{
    minW:item.carpet.w,minD:item.carpet.h,maxW:item.carpet.w,maxD:item.carpet.h}}));
  legacy.context.plan.placed[0].module.x=100;legacy.context.plan.placed[0].carpet.x=100.05;
  assert.throws(()=>planner.execute({type:'use-ai-plan',confirmReplacement:true,sourceKey:before,
    floorId:planner.getProject().activeFloorId,legacy,requests,allowRotation:true,requireAccess:false}),/validation|outside|extends/);
  assert.equal(planner.exportProject(),before);
  assert.equal(planner.canUndo(),false);
});
