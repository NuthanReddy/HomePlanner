(function(root){
  'use strict';
  const clone=value=>JSON.parse(JSON.stringify(value));
  const FLOOR_FIELDS=['wallEdits','doorEdits','windowEdits','furnitureEdits','obstacles','electrical','electricalPlans'];
  const SharedModel=typeof module==='object'&&module.exports?require('./planner-model.js'):root.HomePlannerModel;
  const RoomInputs=typeof module==='object'&&module.exports?require('./planner-room-inputs.js'):root.HomePlannerRoomInputs;
  const Projection=typeof module==='object'&&module.exports?require('./planner-projection.js'):root.HomePlannerProjection;
  const CandidateGenerator=typeof module==='object'&&module.exports?require('./planner-layout-generator.js'):null;
  const freshId=prefix=>`${prefix}-${root.crypto?.randomUUID?.()||`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
  function freeze(value){
    if(value&&typeof value==='object'&&!Object.isFrozen(value)){
      Object.values(value).forEach(freeze);Object.freeze(value);
    }
    return value;
  }
  function finite(value,label,positive=false){
    if(!Number.isFinite(value)||(positive&&value<=0))throw new Error(`${label} must be ${positive?'positive and ':''}finite.`);
    return value;
  }
  function preserveLegacyMetadata(previous,captured,optionalControlDefaults={}){
    const merge=(before,after)=>({...clone(before||{}),...clone(after)});
    const mergeRecord=(before,after)=>{
      const result=merge(before,after);
      for(const [key,value] of Object.entries(after)){
        if(value&&typeof value==='object'&&!Array.isArray(value)&&before?.[key]&&
          typeof before[key]==='object'&&!Array.isArray(before[key]))result[key]=mergeRecord(before[key],value);
      }
      return result;
    };
    const records=(before,after,id)=>after.map(item=>{
      const key=id(item),prior=typeof key==='string'?(before||[]).find(value=>id(value)===key):null;
      const result=prior?mergeRecord(prior,item):clone(item);
      if(item.req&&Object.prototype.hasOwnProperty.call(prior||{},'outline')&&!Object.prototype.hasOwnProperty.call(item,'outline'))
        delete result.outline;
      return result;
    });
    const result=merge(previous,captured);
    // Restoring an older backup must not author newly introduced UI defaults.
    const capturedControls=Object.fromEntries(Object.entries(captured.controls).filter(([id,state])=>
      Object.prototype.hasOwnProperty.call(previous?.controls||{},id)||
      !Object.prototype.hasOwnProperty.call(optionalControlDefaults,id)||state.value!==optionalControlDefaults[id]));
    result.controls=merge(previous?.controls,capturedControls);
    for(const [id,value] of Object.entries(capturedControls))
      result.controls[id]=mergeRecord(previous?.controls?.[id],value);
    if(captured.roads){
      result.roads=merge(previous?.roads,captured.roads);
      for(const edge of ['N','E','S','W'])if(!Object.prototype.hasOwnProperty.call(captured.roads,edge))delete result.roads[edge];
      for(const [id,value] of Object.entries(captured.roads))
        result.roads[id]=mergeRecord(previous?.roads?.[id],value);
    }
    if(captured.roomIdentities){
      result.roomIdentities=clone(captured.roomIdentities);
      for(const [id,value] of Object.entries(captured.roomIdentities))
        result.roomIdentities[id]=mergeRecord(previous?.roomIdentities?.[id],value);
    }
    result.manualLayouts=captured.manualLayouts.map(([signature,layout])=>{
      const prior=previous?.manualLayouts?.find(([key])=>key===signature)?.[1];
      const merged=merge(prior,layout);
      for(const key of ['rooms','furniture','balconies'])if(layout[key]&&!Array.isArray(layout[key])&&typeof layout[key]==='object')
        merged[key]=Object.fromEntries(Object.entries(layout[key]).map(([id,value])=>{
          const record=mergeRecord(prior?.[key]?.[id],value);
          if(key==='rooms'&&!Object.prototype.hasOwnProperty.call(value,'outline'))delete record.outline;
          return [id,record];
        }));
      for(const key of ['openings','wallOpenings'])if(Array.isArray(layout[key]))
        merged[key]=records(prior?.[key],layout[key],item=>item.id);
      return [signature,merged];
    });
    if(captured.context){
      const before=previous?.context,after=captured.context;
      result.context=merge(before,after);
      for(const key of ['plate','g','cfg'])result.context[key]=mergeRecord(before?.[key],after[key]);
      result.context.plan=merge(before?.plan,after.plan);
      for(const key of ['placed','furniture','customOpenings','wallOpenings']){
        if(!Array.isArray(after.plan[key]))continue;
        const id=record=>record.req?.id||record.id;
        result.context.plan[key]=records(before?.plan?.[key],after.plan[key],id);
      }
      if(after.plan.openings){
        result.context.plan.openings=merge(before?.plan?.openings,after.plan.openings);
        if(!Object.prototype.hasOwnProperty.call(after.plan.openings,'entrance'))delete result.context.plan.openings.entrance;
        for(const key of ['doors','windows'])if(Array.isArray(after.plan.openings[key]))
          result.context.plan.openings[key]=records(before?.plan?.openings?.[key],after.plan.openings[key],record=>record.id);
      }
      if(Array.isArray(after.g.balconies))
        result.context.g.balconies=records(before?.g?.balconies,after.g.balconies,record=>record.id);
    }
    return result;
  }
  function remapFloor(value,oldId,newId){
    const scoped=text=>text===oldId||text.startsWith(oldId+':')||text.startsWith(oldId+'/');
    const roomSources=new Set((value?.legacy?.context?.plan?.placed||[]).map(room=>{
      const req=room.req||room;
      return req.id||room.id||(Number.isSafeInteger(req.seq)?`room-${req.type||'space'}-seq-${req.seq}`:null);
    }));
    const balconySources=new Set((value?.legacy?.context?.g?.balconies||[]).map(item=>item.id));
    function visit(value,key='id',mode=''){
      if(typeof value==='string'){
        // Legacy source identities are opaque. The compiler adds the floor
        // namespace, including when the source already looks floor-scoped.
        if(mode==='legacy'&&(key==='id'||key==='corridorId'||/^sourceIds?$/.test(key)||
          (/^(roomIds?|targetRoomId|attachedRoomId)$/.test(key)&&roomSources.has(value))||
          (key==='balconyId'&&balconySources.has(value))))return value;
        if(mode==='obstacles'&&key==='id'&&!value.startsWith(oldId+':'))return value;
        if((key==='id'||/Ids?$/.test(key)||scoped(key))&&scoped(value))
          return newId+value.slice(oldId.length);
        return value;
      }
      if(Array.isArray(value))return value.map(item=>visit(item,key,mode));
      if(value&&typeof value==='object'){
        if(typeof value.floorId==='string'&&value.floorId!==oldId)return clone(value);
        return Object.fromEntries(Object.entries(value).map(([field,item])=>[
          scoped(field)&&!(mode==='legacy'&&(roomSources.has(field)||balconySources.has(field)))?newId+field.slice(oldId.length):field,
          visit(item,field,mode||(['legacy','obstacles'].includes(field)?field:''))]));
      }
      return value;
    }
    return visit(value);
  }

  function createController(adapter,Model){
    let project=Model.createProject(),selection=null,busy=false,gesture=null;
    let roomControlsForward=false;
    let history=[],future=[],listeners=new Set(),cachedProject=null,cachedScenes=null;
    const observerErrors=[];
    const jsonKey=Model.stableStringify||SharedModel.stableStringify;
    const assertJSON=Model.assertJSON||SharedModel.assertJSON;
    const authoredKey=doc=>jsonKey((Model.canonicalDocument||SharedModel.canonicalDocument)(doc));
    const captureLegacy=()=>{
      const legacy=adapter.capture();
      assertJSON(legacy);
      return clone(legacy);
    };
    const initialLegacy=captureLegacy();
    function normalize(doc){
      doc.name=doc.name||'HomePlanner project';
      doc.revision=Number.isInteger(doc.revision)?doc.revision:0;
      doc.floors=doc.floors?.length?doc.floors:[{id:freshId('floor'),name:'Ground floor',heightM:3}];
      doc.activeFloorId=doc.activeFloorId||doc.floors[0].id;
      doc.legacy=doc.legacy?.controls?doc.legacy:clone(initialLegacy);
      FLOOR_FIELDS.forEach(key=>{if(!doc[key])doc[key]=['obstacles','electrical','electricalPlans'].includes(key)?[]:{};});
      return doc;
    }
    normalize(project);
    project.legacy=clone(initialLegacy);
    function active(doc){return doc.floors.find(floor=>floor.id===doc.activeFloorId);}
    function syncActive(doc){
      const floor=active(doc);
      if(!floor)throw new Error('The selected floor no longer exists.');
      floor.legacy=clone(doc.legacy);
      floor.wallHeightM=doc.building.wallHeightM;
      FLOOR_FIELDS.forEach(key=>{
        if(key==='electricalPlans'&&!Object.prototype.hasOwnProperty.call(doc,key))delete floor[key];
        else floor[key]=clone(doc[key]);
      });
    }
    function loadFloor(doc,floor){
      doc.activeFloorId=floor.id;doc.legacy=clone(floor.legacy||initialLegacy);
      FLOOR_FIELDS.forEach(key=>{
        if(key==='electricalPlans'&&!Object.prototype.hasOwnProperty.call(floor,key))delete doc[key];
        else doc[key]=clone(floor[key]||(['obstacles','electrical','electricalPlans'].includes(key)?[]:{}));
      });
      doc.building.wallHeightM=floor.wallHeightM||floor.legacy?.context?.cfg?.ceilingHeight||2.7432;
    }
    syncActive(project);
    const defaults=clone(project);
    function invalidate(){cachedProject=null;cachedScenes=null;}
    function getProject(){
      if(!cachedProject)cachedProject=freeze(clone(project));
      return cachedProject;
    }
    function sceneFor(context,doc=project){
      if(!context?.g||context.g.error||!Number.isFinite(context.g.W)||!Number.isFinite(context.g.D))return null;
      return Model.buildScene(context,doc);
    }
    function getScenes(){
      if(!cachedScenes){
        cachedScenes=freeze(project.floors.map(floor=>{
          const doc=clone(project);loadFloor(doc,floor);
          return sceneFor(floor.id===project.activeFloorId?project.legacy.context:floor.legacy?.context,doc);
        }).filter(Boolean));
      }
      return cachedScenes;
    }
    function getScene(){
      return getScenes().find(scene=>scene.floorId===project.activeFloorId)||
        (project.legacy.context?freeze(sceneFor(project.legacy.context)):null);
    }
    const sameNumber=(a,b)=>a===b||Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-7;
    const sameRect=(a,b)=>a===b||a&&b&&['x','y','w','h'].every(key=>sameNumber(a[key],b[key]));
    function assertRoomLayout(before,after,{changedId=null,removedId=null}={}){
      if(!before)return;
      const expected=(before.rooms||[]).filter(room=>!room.derivedSpace&&room.id!==removedId),
        actual=(after?.rooms||[]).filter(room=>!room.derivedSpace);
      const corridor=before.rooms?.find(room=>room.id===changedId&&room.type==='corridor');
      const movedCorridor=corridor&&actual.find(room=>room.id===changedId);
      const carried=room=>{
        if(!movedCorridor||room.type!=='staircase'||room.corridorId!==changedId||room.corridorAccess!=='connected')return null;
        const dx=movedCorridor.rect.x-corridor.rect.x,dy=movedCorridor.rect.y-corridor.rect.y;
        return {rect:{...room.rect,x:room.rect.x+dx,y:room.rect.y+dy},
          module:{...room.module,x:room.module.x+dx,y:room.module.y+dy}};
      };
      if(!after||before.floorId!==after.floorId||expected.length!==actual.length||
        expected.some(room=>{
          const next=actual.find(item=>item.id===room.id);
          const attached=carried(room);
          if(!next)return true;
          if(attached)return !sameRect(attached.rect,next.rect)||!sameRect(attached.module,next.module)||
            next.corridorId!==changedId||next.corridorAccess!=='connected';
          return room.id!==changedId&&(!sameRect(room.rect,next.rect)||!sameRect(room.module,next.module)||
            JSON.stringify(room.outline||null)!==JSON.stringify(next.outline||null));
        }))throw new Error('This action would re-layout unrelated rooms. The edit was rolled back; the existing room footprints must be preserved.');
    }
    function assertHistoryLayout(expected,actual){
      assertRoomLayout(expected,actual);
      if(!expected)return;
      const geometry=scene=>(scene.rooms||[]).map(room=>({id:room.id,outline:room.outline||null,
        ...(room.derivedSpace?{regions:room.usableRegions,type:room.type,livingRoomId:room.livingRoomId||null}:{})}));
      if(JSON.stringify(geometry(expected))!==JSON.stringify(geometry(actual)))
        throw new Error('History could not restore the exact room shapes and connected space classifications.');
      for(const key of ['balconies','furniture']){
        const prior=expected[key]||[],next=actual[key]||[];
        if(prior.length!==next.length||prior.some(item=>{
          const restored=next.find(value=>value.id===item.id);
          return !restored||!sameRect(item.rect,restored.rect)||
            key==='furniture'&&['roomId','headLocal','pinned'].some(field=>item[field]!==restored[field]);
        }))throw new Error('History could not restore the exact component layout. No replacement layout was accepted.');
      }
      const prior=expected.openings||[],next=actual.openings||[];
      if(prior.length!==next.length||prior.some(item=>{
        const restored=next.find(value=>value.id===item.id);
        return !restored||(item.leafCount||1)!==(restored.leafCount||1)||
          ['wallId','kind','hinge','swing'].some(field=>item[field]!==restored[field])||
          ['offsetM','widthM','sillM','heightM','openFraction'].some(field=>!sameNumber(item[field],restored[field]));
      }))throw new Error('History could not restore the exact opening layout. Its saved attachments were not replaced.');
    }
    function assertRestoredDocument(expected,actual){
      if(jsonKey(expected)===jsonKey(actual))return;
      const firstDifference=(a,b,path='')=>{
        if(a===b)return null;
        if(a&&b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)){
          for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
            const next=`${path}/${key.replaceAll('~','~0').replaceAll('/','~1')}`;
            if(!Object.prototype.hasOwnProperty.call(a,key)||!Object.prototype.hasOwnProperty.call(b,key))return next;
            const difference=firstDifference(a[key],b[key],next);
            if(difference)return difference;
          }
          return null;
        }
        return path||'/';
      };
      const changedPath=firstDifference(expected,actual);
      const error=new Error(`The layout adapter changed the replacement snapshot${changedPath?` at ${changedPath}`:''}. The previous project, selection and history were kept; use a compatible backup instead of accepting a reconstructed layout.`);
      error.code='RestoredSnapshotChangedError';
      error.changedPath=changedPath;
      throw error;
    }
    function showObserverErrors(){
      if(observerErrors.length){
        const diagnostic=observerErrors[observerErrors.length-1];
        const status=root.document?.getElementById('plannerBridgeStatus');
        if(status&&!status.textContent.includes(diagnostic.message))
          status.textContent+=`${status.textContent?' ':''}${diagnostic.code}: ${diagnostic.message}`;
      }
    }
    function emit(type){
      const event=Object.freeze({type,project:getProject(),scene:getScene(),selection});
      const report=(error,index)=>{
        const diagnostic=Object.freeze({code:'ObserverNotificationError',eventType:type,
          projectId:event.project.id,revision:event.project.revision,observer:index+1,
          errorName:typeof error?.name==='string'&&/^[A-Za-z]+Error$/.test(error.name)?error.name:'Error',
          message:'A planner view could not update. The project action remains applied; other views were notified. Export the current project and reload before relying on the affected view.'});
        observerErrors.push(diagnostic);
        if(observerErrors.length>40)observerErrors.shift();
        root.console?.error(`${diagnostic.code}: ${diagnostic.message}`);
      };
      [...listeners].forEach((listener,index)=>{
        try{
          const completion=listener(event);
          if(completion&&typeof completion.then==='function')
            Promise.resolve(completion).catch(error=>{report(error,index);showObserverErrors();});
        }catch(error){report(error,index);}
      });
      showObserverErrors();
    }
    function capture(){
      project.legacy=captureLegacy();
      if(project.legacy.nativeSiteSource){
        project.nativeSiteSource=clone(project.legacy.nativeSiteSource);
        project.environment.nativeSiteEnvironment={projectId:project.nativeSiteSource.accountProjectId,
          version:project.nativeSiteSource.workspaceVersion,site:clone(project.nativeSiteSource.site),
          registration:clone(project.nativeSiteSource.registration)};
      }
      if(project.legacy.context?.cfg?.ceilingHeight)
        project.building.wallHeightM=project.legacy.context.cfg.ceilingHeight;
      syncActive(project);invalidate();
    }
    function commit(label,work,{restore=false,render=true,remember=true,verify=null,roomControls=false}={}){
      if(busy)throw new Error('A project edit is already in progress.');
      const before=project,beforeSelection=selection,beforeProjectCache=cachedProject,beforeSceneCache=cachedScenes;
      busy=true;project=clone(project);invalidate();
      try{
        roomControlsForward=roomControls;
        work(project);
        syncActive(project);
        invalidate();
        Model.validateProject(project);
        if(restore)adapter.restore(clone(project.legacy));
        if(render)adapter.render();
        capture();
        if(verify)verify();
        Model.validateProject(project);
        if(authoredKey(project)===authoredKey(before)){
          project=before;selection=beforeSelection;
          cachedProject=beforeProjectCache;cachedScenes=beforeSceneCache;
          return getProject();
        }
        project.revision=before.revision+1;
        project.updatedAt=new Date().toISOString();
        syncActive(project);Model.validateProject(project);invalidate();
        getScenes();
        if(remember){history.push({label,project:before});if(history.length>40)history.shift();future=[];}
      }catch(error){
        roomControlsForward=false;
        project=before;selection=beforeSelection;invalidate();
        adapter.restore(clone(before.legacy));adapter.render();
        throw error;
      }finally{roomControlsForward=false;busy=false;}
      emit(restore?'restore':'change');
      return getProject();
    }
    function acceptLegacy(label='Edit layout'){
      if(busy||gesture)return;
      const next=captureLegacy();
      const authoredLegacy=value=>{
        const result=clone(value);delete result.controls.roomZoom;return result;
      };
      if(JSON.stringify(authoredLegacy(next))===JSON.stringify(authoredLegacy(project.legacy)))return;
      commit(label,()=>{},{render:false});
    }
    function find(kind,id){
      const scene=getScene();
      const collection=kind==='room'?scene?.rooms:kind==='furniture'?scene?.furniture:
        kind==='balcony'?scene?.balconies:kind==='wall'?scene?.walls:scene?.openings;
      const entity=collection?.find(item=>item.id===id);
      if(!entity||(kind==='window'&&entity.kind!=='window')||
        (kind==='door'&&!['hinged','sliding'].includes(entity.kind)))
        throw new Error('The selected object is no longer on this floor.');
      return entity;
    }
    function checkPartition(wall){
      if(wall.exterior!==false||!['unknown','non-structural'].includes(wall.structuralRole))
        throw new Error('Exterior, protected or unclassified walls cannot be removed or trimmed.');
    }
    function checkOpening(wall,values,kind,id=null){
      if((wall.removed&&id===null)||typeof wall.exterior!=='boolean'||!['unknown','non-structural'].includes(wall.structuralRole))
        throw new Error('Choose a surviving wall without a protected or unclassified structural role.');
      const {startM,endM}=Model.retainedWallSpan(wall);
      const offset=finite(values.offsetM,'Opening offset'),width=finite(values.widthM,'Opening width',true);
      const sill=finite(values.sillM,'Sill height'),height=finite(values.heightM,'Opening height',true);
      if(offset<startM||offset+width>endM+1e-7)throw new Error('The opening must fit within the retained host wall span.');
      if(sill<0||sill+height>wall.heightM+1e-7)throw new Error('The opening must fit vertically within its host wall.');
      if(width<(kind==='window'?.3:.68))throw new Error(kind==='window'
        ?'The schematic window editor supports spans of at least 0.30 m.'
        :'The schematic circulation model requires a door span of at least 0.68 m.');
      if(!Number.isFinite(values.openFraction)||values.openFraction<0||values.openFraction>1)
        throw new Error('Opening fraction must be between zero and one.');
      if(kind==='window'){
        if(id===null&&values.windowType!==undefined&&!Object.hasOwn(Model.WINDOW_STYLES,values.windowType))
          throw new Error('Choose a supported window style.');
        if(values.operability!==undefined&&values.operability!==null&&
          (!Number.isFinite(values.operability)||values.operability<0||values.operability>1))
          throw new Error('Potential openable fraction must be between zero and one, or unknown.');
        if(values.windowType==='sealed'&&(values.openFraction!==0||values.operability!=null&&values.operability!==0))
          throw new Error('A sealed window has zero operating and potential openable fractions.');
      }
      if(kind==='hinged'){
        if(!['start','end'].includes(values.hinge))throw new Error('Choose a valid hinge end.');
        if(!['left','right'].includes(values.swing))throw new Error('Choose a valid swing side.');
      }
      if(getScene().openings.some(other=>other.id!==id&&other.wallId===wall.id&&
        offset<other.offsetM+other.widthM-1e-7&&offset+width>other.offsetM+1e-7&&
        sill<other.sillM+other.heightM-1e-7&&sill+height>other.sillM+1e-7))
        throw new Error('The opening would overlap another opening or a removed part of the wall.');
    }
    function getRoomControlSpecifications(){
      if(!RoomInputs||typeof adapter.roomControlSpecifications!=='function')
        throw new Error('Room input staging is unavailable. Load planner-room-inputs.js and bind the room numeric controls before the bridge.');
      const specs=adapter.roomControlSpecifications();
      if(!Array.isArray(specs))throw new Error('The room input adapter did not supply its numeric constraints.');
      specs.forEach(RoomInputs.validateSpecification);
      return freeze(clone(specs));
    }
    function updateRoomControls(command){
      if(busy||gesture)throw new Error('Finish the current layout gesture or project edit before applying room inputs.');
      const specs=getRoomControlSpecifications();
      const validate=()=>{
        if(command.projectId!==project.id||command.floorId!==project.activeFloorId)
          throw new Error('The room drafts belong to a different project or floor. Return to their owner before applying.');
        const values=RoomInputs.validatePatch(command.patch,specs,project.legacy.controls);
        if(!command.expected||typeof command.expected!=='object'||Array.isArray(command.expected)||
          Object.keys(command.expected).length!==Object.keys(values).length)
          throw new Error('Room input application requires the saved base value for every supplied field.');
        for(const id of Object.keys(values)){
          if(typeof command.expected[id]!=='string'||project.legacy.controls[id]?.value!==command.expected[id])
            throw new Error('Saved room values changed. Review or discard the retained drafts before applying again.');
        }
        return values;
      };
      validate();
      acceptLegacy();
      const values=validate(),before=project,beforeScene=getScene();
      const changes=Object.fromEntries(Object.entries(values).filter(([id,value])=>
        RoomInputs.numeric(before.legacy.controls[id].value,id)!==value));
      if(!Object.keys(changes).length)return getProject();
      if(typeof adapter.applyRoomControls!=='function')throw new Error('The layout adapter cannot apply room numeric controls.');
      const physicalBounds=['frontCorr','backCorr','sideCorr','externalWallThickness','internalWallThickness'];
      return commit('update-room-controls',doc=>{
        for(const [id,value] of Object.entries(changes))
          doc.legacy.controls[id]={...doc.legacy.controls[id],value:String(value)};
        if(Object.prototype.hasOwnProperty.call(changes,'ceilingHeight'))
          doc.building.wallHeightM=changes.ceilingHeight*.3048;
        syncActive(doc);invalidate();
        adapter.applyRoomControls(changes);
      },{roomControls:true,verify:()=>{
        for(const [id,value] of Object.entries(changes))
          if(RoomInputs.numeric(project.legacy.controls[id]?.value,id)!==value)
            throw new Error('The layout adapter did not retain the exact applied room values. The edit was rolled back.');
        const reducingPerimeterBands=Object.entries(changes).every(([id,value])=>
          ['frontCorr','backCorr','sideCorr'].includes(id)&&value<=RoomInputs.numeric(before.legacy.controls[id].value,id));
        if(!beforeScene||Object.keys(changes).some(id=>physicalBounds.includes(id))&&!reducingPerimeterBands)return;
        const after=getScene(),decreased=new Set(Object.entries(changes)
          .filter(([id,value])=>RoomInputs.COUNT_TYPES[id]&&value<RoomInputs.numeric(before.legacy.controls[id].value,id))
          .map(([id])=>RoomInputs.COUNT_TYPES[id]));
        if(!after)throw new Error('Applying room inputs lost the active layout. The previous project was kept.');
        for(const room of beforeScene.rooms){
          if(room.derivedSpace)continue;
          const next=after.rooms.find(item=>item.id===room.id);
          if(!next&&!decreased.has(room.type)||next&&(!sameRect(room.rect,next.rect)||!sameRect(room.module,next.module)))
            throw new Error('Applying room inputs would re-layout existing rooms. The edit was rolled back; retain the incremental programme-preservation hook.');
        }
        for(const item of beforeScene.furniture){
          if(!after.rooms.some(room=>room.id===item.roomId))continue;
          const next=after.furniture.find(value=>value.id===item.id);
          if(!next||!sameRect(item.rect,next.rect)||['roomId','headLocal','pinned'].some(key=>item[key]!==next[key]))
            throw new Error('Applying room defaults would replace or move existing furniture. The edit was rolled back.');
        }
        if(after.furniture.some(item=>beforeScene.rooms.some(room=>room.id===item.roomId)&&
          !beforeScene.furniture.some(prior=>prior.id===item.id)))
          throw new Error('Applying room defaults would add furniture to an existing room. The edit was rolled back.');
        for(const balcony of beforeScene.balconies||[]){
          const next=(after.balconies||[]).find(item=>item.id===balcony.id);
          if(!next&&!decreased.has('balcony')||next&&!sameRect(balcony.rect,next.rect))
            throw new Error('Applying room inputs would replace or move another balcony. The edit was rolled back.');
        }
      }});
    }
    function execute(command){
      if(!command||typeof command.type!=='string')throw new Error('Choose a valid editor action.');
      assertJSON(command);
      if(command.type==='update-room-controls')return updateRoomControls(command);
      if(command.type==='use-ai-plan'){
        if(command.confirmReplacement!==true)throw new Error('Select and explicitly confirm Use plan before replacing the current floor.');
        if(busy||gesture)throw new Error('Finish the current edit before using an AI plan.');
        if(root.HomePlannerDrafts?.hasPending?.(api))throw new Error('Apply or discard pending Design drafts before using a plan.');
        if(command.sourceKey!==api.exportProject()||command.floorId!==project.activeFloorId)
          throw new Error('Design changed since generation. Generate fresh alternatives; the current plan was kept.');
        if(!command.legacy?.context)throw new Error('The selected AI plan has no validated floor layout.');
        const expected=clone(command.legacy);
        const generator=CandidateGenerator||root.HomePlannerLayoutGenerator;
        if(!generator?.validateCandidate||!Array.isArray(command.requests)||!command.requests.length)
          throw new Error('AI adoption requires the independently validated room requests.');
        if(typeof command.allowRotation!=='boolean'||typeof command.requireAccess!=='boolean')
          throw new Error('AI adoption requires explicit rotation and access constraints.');
        const originalContext=project.legacy.context,geometry=originalContext.g;
        const core=geometry.core||{x:geometry.coreX,y:geometry.coreY,w:geometry.coreW,h:geometry.coreD};
        if(JSON.stringify(expected.context.plate)!==JSON.stringify(originalContext.plate)||
          JSON.stringify(expected.context.cfg.walls)!==JSON.stringify(originalContext.cfg.walls)||
          ['coreX','coreY','coreW','coreD','outerX','outerY','outerW','outerD'].some(key=>expected.context.g[key]!==geometry[key]))
          throw new Error('AI adoption cannot change the source plate or building envelope.');
        const staged=clone(project);staged.legacy=clone(expected);
        ['wallEdits','doorEdits','windowEdits','furnitureEdits'].forEach(key=>{staged[key]={};});
        if(Array.isArray(command.spaceAssignments))active(staged).spaceAssignments=clone(command.spaceAssignments);
        else delete active(staged).spaceAssignments;
        if(Array.isArray(command.electrical))staged.electrical=clone(command.electrical);
        syncActive(staged);Model.validateProject(staged);
        const expectedScene=Model.buildScene(expected.context,staged);
        const failures=generator.validateCandidate(expected.context.plan,command.requests,core,expectedScene,
          {...command,internalWallM:originalContext.cfg.walls.internal});
        if(failures.length)throw new Error(`AI adoption failed validation: ${failures.join(' ')}`);
        return commit('Use AI plan',doc=>{
          doc.legacy=clone(expected);
          ['wallEdits','doorEdits','windowEdits','furnitureEdits'].forEach(key=>{doc[key]={};});
          if(Array.isArray(command.spaceAssignments))active(doc).spaceAssignments=clone(command.spaceAssignments);
          else delete active(doc).spaceAssignments;
          if(Array.isArray(command.electrical))doc.electrical=clone(command.electrical);
          selection=null;
        },{restore:true,verify:()=>assertHistoryLayout(expectedScene,getScene())});
      }
      acceptLegacy();
      const type=command.type;
      const patch=(value,label)=>{
        if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(`Provide a valid ${label} object.`);
        return clone(value);
      };
      let environmentPatch;
      if(Object.prototype.hasOwnProperty.call(command,'environmentPatch')){
        if(!['update-site','update-building'].includes(type))
          throw new Error('Environment provenance can accompany only site or building updates.');
        environmentPatch=patch(command.environmentPatch,'environment provenance');
      }
      if(type==='select-floor')return navigateFloor(command.id);
      if(type==='set-opening-operations'){
        if(!Array.isArray(command.openings)||!command.openings.length||command.openings.length>512)
          throw new Error('Supply between 1 and 512 exact opening references.');
        const fraction=finite(command.openFraction,'Opening fraction');
        if(fraction<0||fraction>1)throw new Error('Opening fraction must be between zero and one.');
        const scenes=getScenes(),seen=new Set();
        const changes=command.openings.map(ref=>{
          if(!ref||typeof ref.floorId!=='string'||typeof ref.entityId!=='string')
            throw new Error('Supply exact floor and opening identities.');
          const key=JSON.stringify([ref.floorId,ref.entityId]);
          if(seen.has(key))throw new Error('Duplicate opening operation reference.');
          seen.add(key);
          const scene=scenes.find(scene=>scene.floorId===ref.floorId);
          const opening=scene?.openings.find(opening=>opening.id===ref.entityId);
          if(!opening||!['window','hinged','sliding'].includes(opening.kind)||
            !scene.walls.some(wall=>wall.id===opening.wallId&&!wall.removed&&wall.openings.some(item=>item.id===opening.id)))
            throw new Error('An opening host is missing or its operation is unsupported. Repair it in Design.');
          if(opening.windowType==='sealed'&&fraction!==0)throw new Error('A sealed window cannot open.');
          return {...ref,field:opening.kind==='window'?'windowEdits':'doorEdits'};
        });
        return commit(type,doc=>{
          for(const change of changes){
            const owner=change.floorId===doc.activeFloorId?doc:doc.floors.find(floor=>floor.id===change.floorId);
            owner[change.field][change.entityId]={...(owner[change.field][change.entityId]||{}),openFraction:fraction};
          }
        });
      }
      const featureCommand=['set-authored','upsert-authored','delete-authored','set-documentation','set-site-datum'].includes(type);
      if(featureCommand)Model.assertJSON(command);
      const render=!featureCommand&&!['update-site','update-solar-inputs','set-environment','rename-project'].includes(type);
      const restore=['add-floor','delete-floor'].includes(type);
      const entityTypes={'update-room':'room','delete-room':'room','delete-balcony':'balcony','update-furniture':'furniture','rotate-furniture':'furniture',
        'delete-furniture':'furniture','update-door':'door','update-window':'window','delete-opening':'opening',
        'open-wall':'wall','restore-wall':'wall','trim-wall':'wall','classify-space':'room'};
      const entity=entityTypes[type]?find(entityTypes[type],command.id):null;
      if(entity?.derivedSpace&&['update-room','delete-room'].includes(type))
        throw new Error('This passage is derived from the surrounding rooms. Edit those boundaries, or assign the space to a living room in Properties.');
      const stairEnclosure=Object.prototype.hasOwnProperty.call(command,'stairEnclosure');
      if(stairEnclosure){
        if(type!=='update-room'||entity?.type!=='staircase')
          throw new Error('Stair enclosure can be changed only on a selected staircase.');
        if(!['open','enclosed'].includes(command.stairEnclosure))
          throw new Error('Choose an open or enclosed staircase.');
        if(entity.stairEnclosure===command.stairEnclosure&&
          (command.rect===undefined||['x','y','w','h'].every(key=>command.rect?.[key]===entity.rect[key])))
          return getProject();
      }
      const beforeLayout=entity||['add-window','add-door','paste-furniture'].includes(type)?getScene():null;
      let added=null,addedFurniture=null,deletedBalcony=null,deletedOpening=null;
      return commit(type,doc=>{
        if(type==='link-native-site'){
          if(typeof adapter.applyNativeSite!=='function')throw new Error('The current Design cannot apply saved Site inputs.');
          Model.assertJSON(command.source);
          const source=clone(command.source);
          adapter.applyNativeSite(source);
          doc.nativeSiteSource=source;
          doc.site={...doc.site,latitude:source.site.latitude,longitude:source.site.longitude,timeZone:source.site.time_zone};
          doc.environment.nativeSiteEnvironment={projectId:source.accountProjectId,version:source.workspaceVersion,
            site:clone(source.site),registration:clone(source.registration)};
        }else if(type==='set-authored'){
          if(command.value===null)delete active(doc).authored;
          else active(doc).authored=clone(command.value);
        }else if(type==='upsert-authored'||type==='delete-authored'){
          const floor=active(doc),keys=Object.keys(Model.emptyAuthored()).filter(key=>key!=='version');
          if(!keys.includes(command.collection))throw new Error('Choose a supported authored collection.');
          if(!floor.authored)floor.authored=Model.emptyAuthored();
          const list=floor.authored[command.collection],id=type==='delete-authored'?command.id:command.value?.id;
          const index=list.findIndex(item=>item.id===id);
          if(type==='delete-authored'){
            if(index<0)throw new Error('The authored record no longer exists.');
            list.splice(index,1);
          }else if(index<0)list.push(clone(command.value));
          else list[index]=clone(command.value);
        }else if(type==='set-documentation'||type==='set-site-datum'){
          const key=type==='set-documentation'?'documentation':'siteDatum';
          if(command.value===null)delete doc[key];else doc[key]=clone(command.value);
        }else if(type==='rename-project'){
          if(typeof command.name!=='string'||!command.name.trim())throw new Error('Enter a project name.');
          doc.name=command.name.trim().slice(0,150);
        }else if(type==='update-site'){
          Object.assign(doc.site,patch(command.patch,'site input'));
          if(environmentPatch)doc.environment={...doc.environment,...environmentPatch};
        }else if(type==='update-solar-inputs'){
          Object.assign(doc.site,command.site);
          doc.environment={...doc.environment,sunSelection:clone(command.sunSelection)};
        }else if(type==='update-building'){
          Object.assign(doc.building,patch(command.patch,'building input'));
          if(environmentPatch)doc.environment={...doc.environment,...environmentPatch};
          if(command.patch.wallHeightM!==undefined)adapter.setCeiling(command.patch.wallHeightM);
        }else if(type==='set-obstacles'||type==='set-electrical'||type==='set-electrical-plans'){
          if(!Array.isArray(command.value))throw new Error('The item list must be an array.');
          doc[type==='set-obstacles'?'obstacles':type==='set-electrical'?'electrical':'electricalPlans']=clone(command.value);
        }else if(type==='set-environment'){
          doc.environment={...doc.environment,...patch(command.patch,'analysis configuration')};
        }else if(type==='classify-space'){
          if(!entity.derivedSpace)throw new Error('Choose a connected leftover floor space.');
          if(!['passage','living','store'].includes(command.classification))throw new Error('Choose passage, store room, or a living-room assignment.');
          const floor=active(doc),list=floor.spaceAssignments||(floor.spaceAssignments=[]);
          const index=list.findIndex(item=>item.spaceKey===entity.spaceKey);
          if(command.classification==='passage'){
            if(index>=0)list.splice(index,1);
          }else if(command.classification==='store'){
            const record={id:index>=0?list[index].id:freshId('space-assignment'),spaceKey:entity.spaceKey,
              classification:'store',regions:clone(entity.usableRegions)};
            if(index>=0)list[index]=record;else list.push(record);
          }else{
            const scene=getScene(),living=scene.rooms.find(room=>room.id===command.livingRoomId&&room.type==='living'&&!room.derivedSpace);
            if(!living)throw new Error('Choose an existing living room on this floor.');
            if(!scene.walls.some(wall=>wall.roomIds.includes(living.id)&&wall.roomIds.includes(entity.id)))
              throw new Error('Assign this connected space to an adjoining living room. No wall is removed automatically.');
            const record={id:index>=0?list[index].id:freshId('space-assignment'),spaceKey:entity.spaceKey,
              classification:'living',livingRoomId:living.id,regions:clone(entity.usableRegions)};
            if(index>=0)list[index]=record;else list.push(record);
          }
        }else if(type==='delete-room'){
          if(command.confirmRemoval!==true)throw new Error('Confirm removal of the selected room and its room-owned components.');
          if(typeof adapter.deleteRoom!=='function')throw new Error('Room removal is unavailable in this layout adapter.');
          const scene=getScene();
          adapter.deleteRoom(entity);
          scene.furniture.filter(item=>item.roomId===entity.id).forEach(item=>{delete doc.furnitureEdits[item.id];});
          scene.openings.filter(item=>item.roomId===entity.id||item.targetRoomId===entity.id).forEach(item=>{
            delete doc.doorEdits[item.id];delete doc.windowEdits[item.id];
          });
          selection=null;
        }else if(type==='delete-balcony'){
          if(command.confirmRemoval!==true)throw new Error('Confirm removal of the selected balcony.');
          if(typeof adapter.deleteBalcony!=='function')throw new Error('Balcony removal is unavailable in this layout adapter.');
          const scene=getScene();
          deletedBalcony={id:entity.id,survivors:scene.balconies.filter(item=>item.id!==entity.id)};
          adapter.deleteBalcony(entity);
          scene.openings.filter(item=>item.balconyId===entity.id).forEach(item=>{
            delete doc.doorEdits[item.id];delete doc.windowEdits[item.id];
          });
          selection=null;
        }else if(type==='reset-floor-layout'){
          ['wallEdits','doorEdits','windowEdits','furnitureEdits'].forEach(key=>{doc[key]={};});
          adapter.resetLayout();
        }else if(type==='add-floor'){
          syncActive(doc);
          const source=command.copyFromId?doc.floors.find(item=>item.id===command.copyFromId):null;
          if(command.copyFromId&&!source)throw new Error('The floor to duplicate no longer exists.');
          const id=freshId('floor');
          const floor=source?remapFloor(clone(source),source.id,id):
            {id,heightM:3,wallHeightM:doc.building.wallHeightM,legacy:clone(doc.legacy)};
          floor.id=id;floor.name=typeof command.name==='string'&&command.name.trim()?command.name.trim():`Floor ${doc.floors.length}`;
          if(!source){
            floor.legacy.manualLayouts=[];floor.legacy.context=null;delete floor.legacy.roomIdentities;
            Object.keys(floor.legacy.controls).filter(key=>/^(living|dining|bed|kitchen|bath|pooja|balcony|lift|stair|corridor)Count$/.test(key))
              .forEach(key=>{floor.legacy.controls[key]={value:'0'};});
            FLOOR_FIELDS.forEach(key=>{floor[key]=['obstacles','electrical','electricalPlans'].includes(key)?[]:{};});
          }
          doc.floors.push(floor);loadFloor(doc,floor);selection=null;
        }else if(type==='update-floor'){
          const floor=doc.floors.find(item=>item.id===command.id);
          if(!floor)throw new Error('Choose an existing floor.');
          if(command.patch?.heightM!==undefined)floor.heightM=finite(command.patch.heightM,'Storey height',true);
          if(command.patch?.name!==undefined){
            if(typeof command.patch.name!=='string'||!command.patch.name.trim())throw new Error('Enter a floor name.');
            floor.name=command.patch.name.trim().slice(0,100);
          }
        }else if(type==='delete-floor'){
          if(doc.floors.length===1)throw new Error('Keep at least one floor.');
          const index=doc.floors.findIndex(floor=>floor.id===command.id);
          if(index<0)throw new Error('Choose an existing floor.');
          syncActive(doc);doc.floors.splice(index,1);
          loadFloor(doc,doc.floors[Math.min(index,doc.floors.length-1)]);selection=null;
        }else if(type==='update-door'||type==='update-window'){
          const record={...(doc[type==='update-door'?'doorEdits':'windowEdits'][entity.id]||{})};
          const keys=type==='update-door'?['hinge','swing','leafCount','offsetM','widthM','heightM','openFraction']:['offsetM','widthM','sillM','heightM','openFraction','windowType','operability'];
          keys.forEach(key=>{if(command[key]!==undefined)record[key]=command[key];});
          if(type==='update-window'&&command.windowType!==undefined&&!Object.hasOwn(Model.WINDOW_STYLES,command.windowType))
            throw new Error('Choose a supported window style.');
          if(type==='update-window'&&command.windowType!==undefined&&command.operability===undefined)
            record.operability=Model.WINDOW_STYLES[command.windowType].operableFraction;
          if(type==='update-window'&&command.windowType==='sealed'){record.openFraction=0;record.operability=0;}
          if(record.widthM!==undefined)finite(record.widthM,'Opening width',true);
          if(record.widthM!==undefined&&record.widthM<(type==='update-door'?.68:.3))
            throw new Error(type==='update-door'?'The schematic circulation model requires a door span of at least 0.68 m.':'The legacy window editor supports spans of at least 0.30 m.');
          if(record.heightM!==undefined)finite(record.heightM,'Opening height',true);
          if(record.sillM!==undefined&&finite(record.sillM,'Sill height')<0)throw new Error('Sill height cannot be negative.');
          if(record.openFraction!==undefined&&(!Number.isFinite(record.openFraction)||record.openFraction<0||record.openFraction>1))
            throw new Error('Opening fraction must be between zero and one.');
          if(record.hinge!==undefined&&!['start','end'].includes(record.hinge))throw new Error('Choose a valid hinge end.');
          if(record.swing!==undefined&&!['left','right'].includes(record.swing))throw new Error('Choose a valid swing side.');
          if(record.leafCount!==undefined&&(![1,2].includes(record.leafCount)||entity.kind!=='hinged'))
            throw new Error('Choose one or two leaves for a hinged door.');
          const wall=find('wall',entity.wallId);
          checkOpening(wall,{...entity,...record},entity.kind,entity.id);
          if(!entity.hosted&&command.widthM!==undefined&&Math.abs(command.widthM-entity.widthM)>1e-7){
            const host=getScene().rooms.find(room=>room.id===entity.roomId);
            if(host?.module){
              const alongX=Math.abs(wall.end.x-wall.start.x)>=Math.abs(wall.end.y-wall.start.y);
              const first=Model.wallPoint(wall,entity.offsetM),last=Model.wallPoint(wall,entity.offsetM+command.widthM);
              const lo=Math.min(alongX?first.x:first.y,alongX?last.x:last.y);
              const hi=Math.max(alongX?first.x:first.y,alongX?last.x:last.y);
              const start=alongX?host.module.x:host.module.y,span=alongX?host.module.w:host.module.h;
              if(lo<start+.09-1e-7||hi>start+span-.09+1e-7)
                throw new Error('The current opening adapter needs a small end margin; use a smaller span or another position.');
            }
          }
          doc[type==='update-door'?'doorEdits':'windowEdits'][entity.id]=record;
        }else if(type==='delete-opening'){
          const wall=find('wall',entity.wallId);
          if(entity.kind==='passage'){
            checkPartition(wall);
            adapter.deleteOpening(entity);
            delete doc.doorEdits[entity.id];delete doc.windowEdits[entity.id];
          }else{
            if(typeof wall.exterior!=='boolean'||!['unknown','non-structural'].includes(wall.structuralRole))
              throw new Error('Choose a canonical opening on a classified, unprotected host wall.');
            const edits=entity.kind==='window'?doc.windowEdits:doc.doorEdits;
            const sourceIds=[...new Set([entity.sourceId,...(entity.sourceIds||[])])];
            sourceIds.forEach(sourceId=>{
              if(typeof sourceId!=='string'||!sourceId)throw new Error('The opening has no stable source identity. Its records were kept.');
              const id=`${doc.activeFloorId}:${sourceId}`;
              edits[id]={...(edits[id]||{}),suppressed:true};
            });
            deletedOpening={id:entity.id,sourceIds};
            if(typeof adapter.prepareOpeningDeletion==='function')adapter.prepareOpeningDeletion(entity);
          }
          selection=null;
        }else if(type==='open-wall'){
          checkPartition(entity);
          if(command.confirmConceptual!==true)throw new Error('Confirm this is a conceptual internal partition edit, not permission to demolish.');
          if(command.toEnd===true&&command.widthM!==undefined)
            throw new Error('To wall end computes an exact width; omit the separate width.');
          const span=Model.wallOpeningSpan(entity,command),prior=doc.wallEdits[entity.id];
          doc.wallEdits[entity.id]={...(prior?.retainedSpan?{retainedSpan:prior.retainedSpan}:{}),
            full:command.full,...(command.toEnd?{toEnd:true,offsetM:span.offsetM}:span)};
        }else if(type==='trim-wall'){
          checkPartition(entity);
          if(command.confirmConceptual!==true)throw new Error('Confirm this is a conceptual internal partition trim, not permission to demolish.');
          const requested={startM:finite(command.startM,'Retained wall start'),
            endM:command.endM===null?null:finite(command.endM,'Retained wall end',true)};
          const span=Model.retainedWallSpan(entity,requested),prior=doc.wallEdits[entity.id]||{};
          if(Object.prototype.hasOwnProperty.call(prior,'full'))
            Model.wallOpeningSpan({...entity,retainedSpan:span},prior);
          const length=Math.hypot(entity.end.x-entity.start.x,entity.end.y-entity.start.y);
          const retainedSpan={startM:span.startM,endM:span.endM===length?null:span.endM};
          doc.wallEdits[entity.id]={...prior,retainedSpan};
        }else if(type==='restore-wall'){
          checkPartition(entity);
          if(command.confirmConceptual!==true)throw new Error('Confirm conceptual wall restoration before applying it.');
          const authored=Object.prototype.hasOwnProperty.call(doc.wallEdits,entity.id);
          delete doc.wallEdits[entity.id];
          const restored=adapter.restoreWall(entity);
          if(!authored&&!restored)throw new Error('There is no removed partition to restore. Edit or remove the hosted opening instead.');
        }else if(type==='paste-furniture'){
          if(command.floorId!==doc.activeFloorId)throw new Error('The paste target floor changed. Start placement again.');
          if(typeof adapter.addFurniture!=='function')throw new Error('Furniture duplication is unavailable in this layout adapter.');
          const sourceId=adapter.addFurniture(command.properties,command.point);
          addedFurniture={sourceId,before:beforeLayout};
        }else if(type==='add-window'||type==='add-door'){
          const wall=find('wall',command.wallId),kind=type==='add-window'?'window':'hinged';
          if(command.kind!==undefined&&command.kind!==kind)throw new Error('The opening kind must match the requested door or window action.');
          const values={...command,sillM:kind==='window'?command.sillM:0};
          if(kind==='window'&&command.windowType!==undefined&&command.operability===undefined&&
            Object.hasOwn(Model.WINDOW_STYLES,command.windowType))
            values.operability=Model.WINDOW_STYLES[command.windowType].operableFraction;
          if(kind==='hinged'&&command.sillM!==undefined&&command.sillM!==0)
            throw new Error('A door opening starts at the floor; sill height must be zero.');
          checkOpening(wall,values,kind);
          if(typeof adapter.addOpening!=='function')throw new Error('Wall-hosted opening placement is unavailable in this layout adapter.');
          const preserved=getScene();
          const sourceId=adapter.addOpening({...values,kind},wall);
          if(typeof sourceId!=='string'||!sourceId)throw new Error('The added opening did not return a stable source ID.');
          added={sourceId,wallId:wall.id,kind,values,preserved};
        }else if(entityTypes[type]){
          adapter.edit(command,entity,doc);
        }else throw new Error('This editor action is not supported.');
      },{restore,render,verify:()=>{
        if(addedFurniture){
          const scene=getScene(),item=scene?.furniture.find(item=>item.sourceId===addedFurniture.sourceId);
          if(!item)throw new Error('The copied component was not retained. Placement was rolled back.');
          assertHistoryLayout(addedFurniture.before,{...scene,furniture:scene.furniture.filter(value=>value.id!==item.id)});
          selection=Object.freeze({kind:'furniture',id:item.id});
        }
        if(stairEnclosure){
          const stair=getScene()?.rooms.find(room=>room.id===entity.id);
          if(!stair||stair.stairEnclosure!==command.stairEnclosure)
            throw new Error('The staircase enclosure was not retained by the layout adapter. The edit was rolled back.');
          if((command.rect===undefined||['x','y','w','h'].every(key=>command.rect?.[key]===entity.rect[key]))&&
            ['rect','module','reservationFootprint'].some(key=>!sameRect(stair[key],entity[key])))
            throw new Error('Changing the staircase enclosure altered its reserved footprint. The edit was rolled back.');
        }
        if(beforeLayout){
          assertRoomLayout(beforeLayout,getScene(),{
            changedId:type==='update-room'?entity.id:null,removedId:type==='delete-room'?entity.id:null
          });
        }
        if(deletedBalcony){
          const balconies=getScene()?.balconies||[];
          if(balconies.some(item=>item.id===deletedBalcony.id)||deletedBalcony.survivors.some(prior=>{
            const next=balconies.find(item=>item.id===prior.id);
            return !next||['x','y','w','h'].some(key=>Math.abs(next.rect[key]-prior.rect[key])>1e-7);
          }))throw new Error('The balcony deletion could not preserve the other balconies. The edit was rolled back.');
        }
        if(deletedOpening){
          const removed=item=>item.id===deletedOpening.id||deletedOpening.sourceIds.includes(item.sourceId)||
            (item.sourceIds||[]).some(id=>deletedOpening.sourceIds.includes(id));
          if(getScene()?.openings.some(removed))
            throw new Error('The opening suppression was not applied by the shared model. Keep planner-model.js and planner-bridge.js together; the deletion was rolled back.');
          assertHistoryLayout({...beforeLayout,openings:beforeLayout.openings.filter(item=>!removed(item))},getScene());
        }
        if(!added)return;
        const item=getScene()?.openings.find(item=>item.sourceId===added.sourceId&&item.wallId===added.wallId&&item.kind===added.kind);
        if(!item||['offsetM','widthM','heightM','sillM','openFraction'].some(key=>Math.abs(item[key]-added.values[key])>1e-7))
          throw new Error('The opening could not retain its exact host and dimensions. The placement was rolled back.');
        if(added.kind==='window'&&(added.values.windowType!==undefined&&item.windowType!==added.values.windowType||
          added.values.operability!==undefined&&item.operableFraction!==added.values.operability))
          throw new Error('The window style or potential fraction was not retained. Placement was rolled back.');
        const scene=getScene();
        if(added.preserved.openings.some(prior=>{
          const next=scene.openings.find(value=>value.id===prior.id);
          return !next||next.wallId!==prior.wallId||['offsetM','widthM','sillM','heightM','openFraction']
            .some(key=>Math.abs(next[key]-prior[key])>1e-7);
        }))throw new Error('The opening would replace or move an existing aperture. Placement was rolled back; edit the existing opening instead.');
        if(added.preserved.furniture.some(prior=>{
          const next=scene.furniture.find(value=>value.id===prior.id);
          return !next||['x','y','w','h'].some(key=>Math.abs(next.rect[key]-prior.rect[key])>1e-7)
            ||next.headLocal!==prior.headLocal;
        }))throw new Error('The opening would displace existing furniture. Placement was rolled back; relocate the affected furniture first.');
        selection=Object.freeze({kind:added.kind==='window'?'window':'door',id:item.id});
      }});
    }
    function navigateFloor(id){
      if(busy)throw new Error('A project edit is already in progress.');
      const floor=project.floors.find(item=>item.id===id);
      if(!floor)throw new Error('Choose an existing floor.');
      if(id===project.activeFloorId)return getProject();
      const before=project,beforeSelection=selection;
      busy=true;
      try{
        project=clone(project);loadFloor(project,floor);invalidate();
        Model.validateProject(project);
        adapter.restore(clone(project.legacy));adapter.render();selection=null;
        getScenes();
      }catch(error){
        project=before;selection=beforeSelection;invalidate();
        adapter.restore(clone(before.legacy));adapter.render();throw error;
      }finally{busy=false;}
      emit('navigation');return getProject();
    }
    function restoreHistory(from,to){
      if(busy)throw new Error('A project edit is already in progress. Finish it before using Undo or Redo.');
      if(!from.length)return false;
      const target=from.pop(),before=clone(project),beforeSelection=selection;
      busy=true;
      try{
        project=clone(target.project);invalidate();
        const expected=getScene(),expectedDocument=clone(project);
        adapter.restore(clone(project.legacy));adapter.render();
        capture();assertHistoryLayout(expected,getScene());
        assertRestoredDocument(expectedDocument,project);project.revision=before.revision+1;
        project.updatedAt=new Date().toISOString();
        syncActive(project);Model.validateProject(project);invalidate();
        getScenes();
        to.push({label:target.label,project:before});selection=null;
      }catch(error){
        project=before;selection=beforeSelection;from.push(target);invalidate();adapter.restore(clone(before.legacy));adapter.render();throw error;
      }finally{busy=false;}
      emit('restore');return true;
    }
    function replaceProject(next){
      return replaceCandidate(next);
    }
    function replaceCandidate(next,initialize=false){
      if(busy||gesture)throw new Error('A project edit is already in progress. Finish it before replacing the project.');
      Model.validateProject(next);
      const prepared=clone(next);syncActive(prepared);
      let expectedDocument=clone(prepared);
      const previous=project,previousHistory=history,previousFuture=future,previousSelection=selection;
      const previousProjectCache=cachedProject,previousSceneCache=cachedScenes;
      busy=true;
      try{
        project=prepared;invalidate();
        if(initialize){
          adapter.restore(clone(project.legacy));adapter.render();capture();
          Model.validateProject(project);
          expectedDocument=clone(project);
        }
        const expectedScenes=getScenes();
        adapter.restore(clone(project.legacy));adapter.render();capture();
        Model.validateProject(project);
        assertRestoredDocument(expectedDocument,project);
        const actualScenes=getScenes();
        if(expectedScenes.length!==actualScenes.length)
          throw new Error('The replacement lost a floor scene. The previous project was kept.');
        expectedScenes.forEach(expected=>assertHistoryLayout(expected,actualScenes.find(scene=>scene.floorId===expected.floorId)));
        history=[];future=[];selection=null;
      }catch(error){
        project=previous;history=previousHistory;future=previousFuture;selection=previousSelection;invalidate();
        try{adapter.restore(clone(previous.legacy));adapter.render();}
        finally{cachedProject=previousProjectCache;cachedScenes=previousSceneCache;}
        throw error;
      }finally{busy=false;}
      emit('project');return getProject();
    }
    const api={
      getProject,getScene,getScenes,getSelection:()=>selection,execute,
      layoutPoint(point){
        if(typeof adapter.layoutPoint!=='function')throw new Error('The layout coordinate mapping is unavailable.');
        return freeze(adapter.layoutPoint({x:finite(point?.x,'Canvas X'),y:finite(point?.y,'Canvas Y')}));
      },
      getRoomControlSpecifications,
      isApplyingRoomControls:()=>busy&&roomControlsForward,
      getObserverErrors:()=>Object.freeze(observerErrors.slice()),
      getDrawingScene:()=>Projection.build(getProject()),
      createSnapshot:options=>Projection.snapshot(getProject(),options),
      inputFingerprint:inputs=>Model.inputFingerprint(getProject(),inputs),
      select(ref){
        if(ref!==null&&(!ref||typeof ref.id!=='string'||typeof ref.kind!=='string'))throw new Error('Choose a valid object.');
        if(selection?.kind===ref?.kind&&selection?.id===ref?.id)return;
        selection=ref?Object.freeze({kind:ref.kind,id:ref.id}):null;emit('selection');
      },
      subscribe(fn){
        if(typeof fn!=='function')throw new Error('A planner observer must be a function.');
        listeners.add(fn);return()=>listeners.delete(fn);
      },
      undo:()=>restoreHistory(history,future),redo:()=>restoreHistory(future,history),
      canUndo:()=>history.length>0,canRedo:()=>future.length>0,
      exportProject:()=>JSON.stringify(getProject(),null,2),
      importProject:text=>replaceProject(Model.parseProject(text)),replaceProject,
      newProject(){
        const doc=clone(defaults);doc.id=freshId('project');doc.name='Untitled project';doc.revision=0;
        doc.floors=doc.floors.map(floor=>remapFloor(floor,floor.id,freshId('floor')));
        doc.activeFloorId=doc.floors[0].id;
        doc.site={latitude:17.385,longitude:78.4867,timeZone:'Asia/Kolkata'};
        return replaceCandidate(doc,true);
      },
      acceptLegacy,isBusy:()=>busy,
      sceneForRender:(plate,g,plan,cfg)=>sceneFor({plate,g,plan,cfg}),
      beginLegacyGesture(){if(!gesture)gesture=clone(project);},
      endLegacyGesture(cancel=false){
        const before=gesture;gesture=null;
        if(cancel&&before){busy=true;try{adapter.restore(clone(before.legacy));adapter.render();}finally{busy=false;}return;}
        acceptLegacy('Move or resize');
      },
      selectSource(kind,sourceId){
        const scene=getScene(),list=kind==='room'?scene?.rooms:kind==='balcony'?scene?.balconies:
          kind==='furniture'?scene?.furniture:kind==='wall'?scene?.walls:scene?.openings;
        const item=list?.find(value=>value.sourceId===sourceId||value.id===sourceId);
        if(item)api.select({kind,id:item.id});
      },
      refresh(){capture();emit('change');}
    };
    Model.validateProject(project);
    return api;
  }

  if(typeof module==='object'&&module.exports){module.exports={createController,remapFloor,preserveLegacyMetadata};return;}
  root.HomePlannerBridge={createController,remapFloor,preserveLegacyMetadata};
  if(root.document?.currentScript?.hasAttribute('data-homeplanner-manual'))return;
  if(!root.document)return;
  const Model=root.HomePlannerModel;
  if(!Model){
    const host=document.getElementById('plannerPersistence');
    if(host)host.textContent='The shared planner model could not load. Reload with all local scripts present.';
    return;
  }
  const controls=()=>[...document.querySelectorAll('#page-optimizer input[id],#page-optimizer select[id],#page-rooms input[id],#page-rooms select[id]')]
    .filter(el=>!el.closest('#plannerInspector,#plannerProjectTools,#plannerPersistence,#planner3d'));
  const setting=el=>!!el&&(RoomInputs?.isSetting(el)||el.hasAttribute?.('data-room-setting'));
  const numericInputs=()=>{
    if(!RoomInputs)throw new Error('Load planner-room-inputs.js before binding numeric room settings and planner-bridge.js.');
    return RoomInputs;
  };
  const readControls=()=>Object.fromEntries(controls().map(el=>[el.id,el.type==='checkbox'?{checked:el.checked}:
    {value:setting(el)?numericInputs().readCommitted(el):el.value}]));
  const initialControls=readControls();
  let controller,scheduled=false,pendingRoomChoices=null,pendingZoom=null;
  const openingSources=new WeakMap();
  const sourcePlan=plan=>{
    const original=openingSources.get(plan);
    return original?{...plan,openings:{...plan.openings,...original}}:plan;
  };
  function restoreOpeningSources(plan){
    const original=openingSources.get(plan);
    if(original&&plan.openings)Object.assign(plan.openings,original);
    openingSources.delete(plan);
  }
  function contextSnapshot(){
    if(root.__plotInputError)return null;
    const ctx=root.__roomPlanner;
    if(!ctx||ctx.g.error||!Number.isFinite(ctx.g.W)||!Number.isFinite(ctx.g.D))return null;
    return clone({plate:ctx.plate,g:ctx.g,cfg:ctx.cfg,plan:{
      placed:ctx.plan.placed,unmet:ctx.plan.unmet,free:ctx.plan.free,flexSpaces:ctx.plan.flexSpaces,
      openings:sourcePlan(ctx.plan).openings,wallOpenings:ctx.plan.wallOpenings,customOpenings:ctx.plan.customOpenings,
      furniture:ctx.plan.furniture
    }});
  }
  function scheduleCapture(){
    if(!controller||controller.isBusy()||scheduled)return;
    scheduled=true;
    queueMicrotask(()=>{
      scheduled=false;
      try{controller.acceptLegacy();}
      catch(error){
        const status=document.getElementById('plannerBridgeStatus');
        if(status)status.textContent=`The layout edit could not be saved: ${error.message}`;
        else throw error;
      }
    });
  }
  const adapter={
    capture(){
      const roads=Object.fromEntries([...document.querySelectorAll('#roadInputs input[data-dir]')].map(input=>{
        const unit=document.querySelector(`#roadInputs select[data-dir="${input.dataset.dir}"]`);
        return [input.dataset.dir,{width:input.value,unit:unit.value}];
      }));
      return preserveLegacyMetadata(controller?.getProject().legacy,{controls:readControls(),roads,
        splitAxis:splitAxisEdge()||null,roomIdentities:clone(roomIdentityState),
        manualLayouts:clone([...roomManualLayouts.entries()]),context:contextSnapshot()},
        {...Object.fromEntries(['corridorCount','corridorW','corridorD'].map(id=>[id,document.getElementById(id)?.defaultValue])),
          manualDoorLeaves:'1'});
    },
    restore(legacy){
      roomIdentityState=clone(legacy.roomIdentities||{});
      const states={...initialControls,...legacy?.controls};
      if(states.face?.value!==undefined){
        const face=document.getElementById('face');
        if(![...face.options].some(option=>option.value===states.face.value))throw new Error('The saved plot-facing choice is not supported.');
        face.value=states.face.value;
      }
      document.getElementById('roadInputs').replaceChildren();
      document.getElementById('splitControls').replaceChildren();
      buildRoadInputs();
      for(const input of document.querySelectorAll('#roadInputs input[data-dir]')){
        const road=legacy.roads?.[input.dataset.dir];
        if(legacy.roads&&!road)throw new Error('The saved road inputs do not match the selected plot frontage.');
        if(!road)continue;
        if(typeof road.width!=='string'||!['0.3048','1'].includes(road.unit))throw new Error('The saved road width or unit is invalid.');
        input.value=road.width;
        if(road.width&&input.value==='')throw new Error('The saved road width is not a valid number.');
        document.querySelector(`#roadInputs select[data-dir="${input.dataset.dir}"]`).value=road.unit;
      }
      const axis=legacy.splitAxis??null;
      if(axis!==null&&!['N','E','S','W'].includes(axis))throw new Error('The saved split direction is invalid.');
      const choices=[...document.querySelectorAll('#splitControls .splitAxis')];
      if(axis!==null&&!choices.some(input=>input.value===axis))throw new Error('The saved split direction does not face an abutting road.');
      choices.forEach(input=>{input.checked=input.value===axis;});
      pendingRoomChoices={};
      pendingZoom=states.roomZoom?.value??null;
      controls().forEach(el=>{
        const state=states[el.id];if(!state)return;
        if(['ht','floorCount','roomTarget','roomFloor'].includes(el.id)){
          if(typeof state.value!=='string')throw new Error('The saved floor reference is invalid.');
          pendingRoomChoices[el.id]=state.value;
          return;
        }
        if(el.type==='checkbox'){
          if(typeof state.checked!=='boolean')throw new Error(`The saved flag for ${el.id} is invalid.`);
          el.checked=state.checked;
        }
        else if(typeof state.value==='string'){
          if(el.tagName==='SELECT'&&![...el.options].some(option=>option.value===state.value))
            throw new Error(`The saved choice for ${el.id} is unavailable.`);
          if(setting(el))numericInputs().writeCommitted(el,state.value);
          else{
            el.value=state.value;
            if(state.value&&el.value==='')throw new Error(`The saved value for ${el.id} is invalid.`);
          }
        }else throw new Error(`The saved value for ${el.id} is invalid.`);
      });
      roomManualLayouts.clear();
      (legacy.manualLayouts||[]).forEach(([key,value])=>roomManualLayouts.set(key,clone(value)));
      roomFixUndoStack.length=0;
    },
    render(){
      const choices=pendingRoomChoices,zoom=pendingZoom;
      pendingRoomChoices=null;pendingZoom=null;
      root.render();
      // Target choices depend on the restored plot, and floor choices on that target.
      for(const id of ['ht','floorCount','roomTarget','roomFloor']){
        if(choices?.[id]===undefined)continue;
        const el=document.getElementById(id),value=choices[id];
        if(![...el.options].some(option=>option.value===value&&!option.disabled))
          throw new Error(`The saved ${id} choice is unavailable for this plot.`);
        if(el.value!==value){el.value=value;root.render();}
      }
      if(zoom!==null){
        const value=Number(zoom);
        if(!Number.isFinite(value)||value<50||value>300)throw new Error('The saved plan zoom is invalid.');
        roomSetZoom(value/100,null,true);
      }
    },
    resetLayout(){
      const ctx=root.__roomPlanner;
      if(!ctx)throw new Error('There is no valid layout to reset.');
      roomManualLayouts.delete(ctx.signature);
    },
    roomControlSpecifications(){return numericInputs().specifications(document);},
    applyRoomControls(values){
      const inputs=numericInputs(),ctx=root.__roomPlanner;
      if(ctx)roomSaveManualLayout(ctx);
      for(const [id,value] of Object.entries(values)){
        const input=document.getElementById(id);
        if(!setting(input))throw new Error(`Room setting ${id} is not bound to its committed input projection.`);
        inputs.writeCommitted(input,value);
      }
    },
    prepareOpeningDeletion(){
      const ctx=root.__roomPlanner;
      if(!ctx)throw new Error('Generate a valid floor layout before removing openings.');
      roomSaveManualLayout(ctx);
    },
    deleteOpening(entity){
      const ctx=root.__roomPlanner;
      const source=[entity.sourceId,...(entity.sourceIds||[])].find(id=>ctx?.plan.customOpenings?.some(opening=>opening.id===id));
      const item=ctx&&source&&roomFindEditable(ctx,source);
      if(!item||item.kind!=='opening')throw new Error('Only added openings can be deleted. Generated access openings follow the room programme.');
      roomDeleteOpening(ctx,item);
    },
    deleteRoom(entity){
      const ctx=root.__roomPlanner;
      if(!ctx)throw new Error('Generate a valid floor layout before removing rooms.');
      roomRemoveFromPlan(ctx,entity.sourceId);
    },
    layoutPoint(point){
      if(!root.__roomView?.toLocal)throw new Error('The active layout has no coordinate mapping.');
      return root.__roomView.toLocal(point.x,point.y);
    },
    addFurniture(properties,point){
      const ctx=root.__roomPlanner;
      if(!ctx)throw new Error('Generate a valid floor plate before pasting a component.');
      if(!properties||!Object.prototype.hasOwnProperty.call(ROOM_COMPONENTS,properties.type)||
        typeof properties.label!=='string')throw new Error('This copied component type is unsupported.');
      const x=finite(point?.x,'Component X'),y=finite(point?.y,'Component Y');
      const w=finite(properties.w,'Component width',true),h=finite(properties.h,'Component depth',true);
      const parent=ctx.plan.placed.find(p=>(p.usableRegions||roomPlacementRegions(p))
        .some(region=>roomRectInside({x,y,w:0,h:0},region)));
      if(!parent||!ROOM_COMPONENTS[properties.type].rooms.includes(parent.req.type))
        throw new Error('Click inside a compatible room. The copied component was not placed.');
      const candidate={id:freshId('furniture'),type:properties.type,label:properties.label,
        roomId:parent.req.id,custom:true,x:x-w/2,y:y-h/2,w,h,
        ...(Object.prototype.hasOwnProperty.call(properties,'headLocal')?{headLocal:properties.headLocal}:{}),
        ...(Object.prototype.hasOwnProperty.call(properties,'pinned')?{pinned:properties.pinned}:{}),
        ...(Object.prototype.hasOwnProperty.call(properties,'metadata')?{metadata:clone(properties.metadata)}:{})};
      if(candidate.headLocal!==undefined&&(candidate.type!=='bed'||!['N','E','S','W'].includes(candidate.headLocal)))
        throw new Error('The copied bed head direction is invalid.');
      if(candidate.pinned!==undefined&&typeof candidate.pinned!=='boolean')
        throw new Error('The copied placement pin is invalid.');
      const problem=roomEditableError(ctx,{kind:'furniture',furniture:candidate,parent},candidate);
      if(problem)throw new Error(problem);
      ctx.plan.furniture.push(candidate);roomSaveManualLayout(ctx);
      return candidate.id;
    },
    deleteBalcony(entity){
      const ctx=root.__roomPlanner,input=$('balconyCount');
      if(!ctx||!ctx.g.balconies.some(item=>item.id===entity.sourceId))
        throw new Error('The selected balcony is no longer on this floor.');
      const count=HomePlannerRoomInputs.readCount(input,Number(input?.max));
      if(!Number.isSafeInteger(count)||count<1)throw new Error('The balcony quantity is inconsistent. Reopen this floor before deleting.');
      roomStableIds('balcony',count);
      const identities=roomIdentityState.balcony,index=identities.ids.indexOf(entity.sourceId);
      if(index<0)throw new Error('The balcony identity is not in the current programme.');
      roomSaveManualLayout(ctx);
      const saved=clone(roomManualLayouts.get(ctx.signature));
      delete saved.balconies[entity.sourceId];
      saved.openings=saved.openings.filter(item=>item.balconyId!==entity.sourceId);
      saved.wallOpenings=saved.wallOpenings.filter(item=>item.balconyId!==entity.sourceId);
      saved.preserveRooms=true;
      identities.ids.splice(index,1);
      HomePlannerRoomInputs.writeCommitted(input,count-1);
      const cfg=roomPlannerConfig();
      makeRoomRequests(cfg);
      roomManualLayouts.set(roomPlanSignature(ctx.plate,cfg),saved);
    },
    setCeiling(height){
      const input=document.getElementById('ceilingHeight'),value=finite(height,'Wall height',true)/.3048;
      if(setting(input))numericInputs().writeCommitted(input,value);
      else input.value=String(value);
    },
    restoreWall(wall){
      const ctx=root.__roomPlanner;if(!ctx)return false;
      const before=(ctx.plan.wallOpenings||[]).length;
      const length=Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y);
      ctx.plan.wallOpenings=(ctx.plan.wallOpenings||[]).filter(opening=>
        roomPointToSegmentDistance(wall.start,opening.segment)>length+1e-5||
        !roomSegmentsOverlap(opening.segment,{x1:wall.start.x,y1:wall.start.y,x2:wall.end.x,y2:wall.end.y},0));
      const changed=ctx.plan.wallOpenings.length!==before;
      if(changed)roomSaveManualLayout(ctx);
      return changed;
    },
    edit(command,entity,doc){
      const ctx=root.__roomPlanner;if(!ctx)throw new Error('Generate a valid floor plate first.');
      if(command.type==='update-room'){
        const room=ctx.plan.placed.find(item=>item.req.id===entity.sourceId);
        if(!room)throw new Error('The room is no longer available.');
        const enclosure=Object.prototype.hasOwnProperty.call(command,'stairEnclosure');
        if(enclosure&&(room.req.type!=='staircase'||!['open','enclosed'].includes(command.stairEnclosure)))
          throw new Error('Choose an open or enclosed style for a staircase only.');
        const hasOutline=Object.prototype.hasOwnProperty.call(command,'outline');
        if(hasOutline&&(room.req.reserveFootprint||['lift','staircase','corridor'].includes(room.req.type)))
          throw new Error('Right-angle shapes apply to ordinary rooms, not service reservations or corridors.');
        const shape=hasOutline&&command.outline!==null?RoomRegions.orthogonalOutline(command.outline):null;
        const rect=hasOutline?{...(shape?shape.bounds:entity.rect),
          ...(shape?{outline:shape.outline}:{resetOutline:true})}:
          command.rect===undefined&&enclosure?entity.rect:command.rect;
        for(const key of ['x','y','w','h'])finite(rect?.[key],key,key==='w'||key==='h');
        if(enclosure)room.req={...room.req,stairEnclosure:command.stairEnclosure};
        if(hasOutline||!enclosure||['x','y','w','h'].some(key=>rect[key]!==entity.rect[key])){
          if(!roomCommitManual(ctx,room,rect,false,false))throw new Error(ctx.editError);
        }
      }else{
        const item=roomFindEditable(ctx,entity.sourceId);
        if(!item||item.kind!=='furniture')throw new Error('The component is no longer available.');
        if(command.type==='delete-furniture'){roomDeleteFurniture(ctx,item);delete doc.furnitureEdits[entity.id];return;}
        if(command.type==='rotate-furniture'){
          if(!roomRotateFurniture(ctx,item))throw new Error(ctx.editError||'This component cannot rotate here.');
        }else{
          let rect={...item.rect,...command.rect};
          if(command.headLocal!==undefined){
            if(item.furniture.type!=='bed'||!['N','E','S','W'].includes(command.headLocal))throw new Error('Choose a bed head direction.');
            const prior=item.furniture.headLocal||(item.rect.w<=item.rect.h?'N':'W');
            if(('NS'.includes(prior))!==('NS'.includes(command.headLocal))){
              const cx=rect.x+rect.w/2,cy=rect.y+rect.h/2;
              rect={...rect,x:cx-rect.h/2,y:cy-rect.w/2,w:rect.h,h:rect.w};
            }
            rect.headLocal=command.headLocal;rect.rotated='EW'.includes(command.headLocal);
          }
          if(command.pinned!==undefined)rect.pinned=!!command.pinned;
          for(const key of ['x','y','w','h'])finite(rect[key],key,key==='w'||key==='h');
          if(!roomCommitFurniture(ctx,item.furniture,item.parent,rect,false,false))throw new Error(ctx.editError);
        }
        doc.furnitureEdits[entity.id]={pinned:!!item.furniture.pinned};
        if(item.furniture.headLocal!==undefined)doc.furnitureEdits[entity.id].headLocal=item.furniture.headLocal;
      }
      roomSaveManualLayout(ctx);
    },
    addOpening(command,wall){
      const ctx=root.__roomPlanner;if(!ctx)throw new Error('Generate a valid floor plate first.');
      const scene=controller.getScene(),room=scene.rooms.find(item=>item.id===wall.roomIds[0]);
      const target=scene.rooms.find(item=>item.id===wall.roomIds[1]);
      const type=command.kind==='window'?'window':'door';
      const record={id:freshId(type),type,kind:command.kind,wallId:wall.id,
        roomId:room?.sourceId||null,targetRoomId:target?.sourceId||null,
        offsetM:command.offsetM,widthM:command.widthM,heightM:command.heightM,sillM:command.sillM,
        width:command.widthM,height:command.heightM,openFraction:command.openFraction,custom:true,
        label:`${room?.label||'Wall'} ${type}`};
      if(command.copiedProperties){
        for(const key of ['label','metadata','optics','operability','windowType','visibleTransmittance',
          'requestedClearWidthM','nominalLeafWidthM','dimensionConvention','clearWidthVerified','leafWidthAssumed','handingAssumed'])
          if(Object.prototype.hasOwnProperty.call(command.copiedProperties,key))
            record[key]=clone(command.copiedProperties[key]);
      }
      if(type==='door'){record.hinge=command.hinge;record.swing=command.swing;
        if(command.leafCount!==undefined){
          if(![1,2].includes(command.leafCount))throw new Error('Choose one or two door leaves.');
          record.leafCount=command.leafCount;
        }}
      if(type==='window'){
        const defaultType=ctx.cfg.openingComponents?.windowType||ctx.cfg.window?.type;
        if(record.windowType===undefined&&typeof defaultType==='string')record.windowType=defaultType;
        if(!Object.prototype.hasOwnProperty.call(record,'operability')){
          const style=Model.WINDOW_STYLES[record.windowType];
          if(style)record.operability=style.operableFraction;
          else if(Number.isFinite(ctx.cfg.window?.operability))record.operability=ctx.cfg.window.operability;
        }
        if(command.windowType!==undefined)record.windowType=command.windowType;
        if(command.operability!==undefined)record.operability=command.operability;
      }
      ctx.plan.customOpenings=[...(ctx.plan.customOpenings||[]),record];
      roomSaveManualLayout(ctx);
      return record.id;
    }
  };
  controller=createController(adapter,Model);
  root.HomePlanner=controller;
  if(RoomInputs&&document.querySelector('[data-room-setting]'))RoomInputs.connect(controller,document);
  const sceneForRender=controller.sceneForRender;
  controller.sceneForRender=(plate,g,plan,cfg)=>sceneForRender(plate,g,sourcePlan(plan),cfg);
  function renderContext(g,plan,cfg){
    // A rebuild can have new geometry before its plate is published; never mix it with the previous site's bounds.
    const plate=root.__roomPlanner?.g===g?root.__roomPlanner.plate:{id:'whole',frontEdge:g.frontEdge,width:g.W,depth:g.D};
    return {plate:{...plate,frontEdge:g.frontEdge,width:g.W,depth:g.D},g,plan:sourcePlan(plan),cfg};
  }
  controller.prepareHostedOpenings=(g,plan,cfg)=>{
    restoreOpeningSources(plan);
    const hosted=(plan.customOpenings||[]).filter(record=>record.wallId);
    if(!plan.openings)return;
    for(const kind of ['doors','windows'])
      plan.openings[kind]=(plan.openings[kind]||[]).filter(record=>!record.projectHosted);
    if(!hosted.length)return;
    const scene=Model.buildScene(renderContext(g,plan,cfg),controller.getProject());
    for(const record of hosted){
      const opening=scene.openings.find(item=>item.sourceId===record.id||item.sourceIds?.includes(record.id));
      if(!opening)continue;
      Object.assign(record,{segment:{...opening.segment},width:opening.widthM,height:opening.heightM,projectHosted:true});
      const room=plan.placed.find(item=>item.req.id===record.roomId);
      if(room){
        const middle={x:(opening.segment.x1+opening.segment.x2)/2,y:(opening.segment.y1+opening.segment.y2)/2};
        const edge=['N','E','S','W'].map(edge=>roomPointToEdge(room.module,edge,middle)).sort((a,b)=>a.distance-b.distance)[0];
        record.edge=edge.edge;
        record.fraction=edge.fraction;
      }
      plan.openings[opening.kind==='window'?'windows':'doors'].push(record);
    }
  };
  controller.preparePartitions=(g,plan,cfg)=>{
    plan.wallOpenings=(plan.wallOpenings||[]).filter(item=>!item.projectOverlay);
    const scene=Model.buildScene(renderContext(g,plan,cfg),controller.getProject());
    const edits=controller.getProject().wallEdits;
    scene.walls.filter(wall=>edits[wall.id]&&!wall.exterior).forEach(wall=>{
      const length=Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y);
      const rooms=wall.roomIds.map(id=>scene.rooms.find(room=>room.id===id)).filter(Boolean);
      wall.openings.filter(opening=>opening.kind==='passage').forEach((opening,index)=>rooms.forEach(room=>{
        const width=opening.widthM,start=Model.wallPoint(wall,opening.offsetM),end=Model.wallPoint(wall,opening.offsetM+width);
        const placed=plan.placed.find(item=>item.req.id===room.sourceId);
        if(!placed)return;
        const mid={x:(start.x+end.x)/2,y:(start.y+end.y)/2};
        const nearest=['N','E','S','W'].map(edge=>roomPointToEdge(placed.module,edge,mid)).sort((a,b)=>a.distance-b.distance)[0];
        const target=rooms.find(item=>item.id!==room.id);
        plan.wallOpenings.push({id:`project-${wall.id}-${room.id}-${index}`,projectOverlay:true,
          type:'wall-opening',roomId:room.sourceId,targetRoomId:target?.sourceId||null,
          edge:nearest.edge,fraction:nearest.fraction,width,full:opening.offsetM===0&&Math.abs(width-length)<1e-7,
          segment:{x1:start.x,y1:start.y,x2:end.x,y2:end.y},
          targetLabel:target?.label||'Internal passage',label:'Open internal partition'});
      }));
    });
  };
  controller.applyOpeningEdits=(g,plan,cfg)=>{
    restoreOpeningSources(plan);
    const scene=Model.buildScene(renderContext(g,plan,cfg),controller.getProject());
    for(const record of [...(plan.openings?.doors||[]),...(plan.openings?.windows||[])]){
      const opening=scene.openings.find(item=>item.sourceId===record.id||item.sourceIds?.includes(record.id));
      if(!opening)continue;
      record.width=opening.widthM;record.height=opening.heightM;record.segment={...opening.segment};
      record.openFraction=opening.openFraction;
      record.hinge=opening.hinge;record.swing=opening.swing;
      if(record.custom){
        const room=plan.placed.find(item=>item.req.id===record.roomId);
        if(room){
          // Legacy full-layout saves use centre fractions; keep that source
          // representation aligned with the effective start-anchored edit.
          const centre={x:(record.segment.x1+record.segment.x2)/2,y:(record.segment.y1+record.segment.y2)/2};
          record.fraction=roomPointToEdge(room.module,record.edge,centre).fraction;
        }
      }
      if(opening.kind==='window'){
        record.height=opening.heightM;record.sillM=opening.sillM;
        record.area=opening.widthM*opening.heightM;
        record.openableArea=record.area*record.operability;
        record.openFraction=opening.openFraction;
      }else if(opening.kind==='hinged'){
        const wall=scene.walls.find(item=>item.id===opening.wallId);
        if(wall)record.sweep=Model.doorGeometry(opening,wall);
      }
    }
    if(plan.openings){
      const project=controller.getProject();
      const original={doors:plan.openings.doors||[],windows:plan.openings.windows||[]};
      openingSources.set(plan,original);
      for(const [kind,edits] of [['doors',project.doorEdits],['windows',project.windowEdits]])
        plan.openings[kind]=original[kind].filter(record=>edits[`${project.activeFloorId}:${record.id}`]?.suppressed!==true);
    }
  };
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  controller.renderLayer=(scene,point,scale,layer)=>{
    let out='';
    const selected=controller.getSelection();
    const attrs=(kind,id,label)=>`data-planner-kind="${kind}" data-planner-id="${escape(id)}" tabindex="0" role="button" aria-label="${escape(label)}"`;
    const line=(segment,color,width,extra='')=>{
      const a=point(segment.x1,segment.y1),b=point(segment.x2,segment.y2);
      return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color}" stroke-width="${width}" ${extra}/>`;
    };
    const openingGuide=(opening,wall)=>{
      const wallStart=point(wall.start.x,wall.start.y);
      const openingStart=Model.wallPoint(wall,opening.offsetM);
      const openingEnd=Model.wallPoint(wall,opening.offsetM+opening.widthM);
      const wallLength=Math.max(Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y),0);
      const start=point(openingStart.x,openingStart.y),end=point(openingEnd.x,openingEnd.y);
      const dx=(wall.end.x-wall.start.x)/Math.max(wallLength,1),dy=(wall.end.y-wall.start.y)/Math.max(wallLength,1);
      const nx=-dy*14,ny=dx*14;
      const dimension=(a,b,label,offset)=>{
        const aa={x:a.x+nx,y:a.y+ny+offset},bb={x:b.x+nx,y:b.y+ny+offset};
        return `<line x1="${aa.x}" y1="${aa.y}" x2="${bb.x}" y2="${bb.y}" stroke="var(--acc)" stroke-width="1.2" stroke-dasharray="4 3"/>`+
          `<line x1="${a.x}" y1="${a.y}" x2="${aa.x}" y2="${aa.y}" stroke="var(--acc)" stroke-width="1"/>`+
          `<line x1="${b.x}" y1="${b.y}" x2="${bb.x}" y2="${bb.y}" stroke="var(--acc)" stroke-width="1"/>`+
          `<text x="${(aa.x+bb.x)/2}" y="${(aa.y+bb.y)/2-4}" text-anchor="middle" fill="var(--acc)" stroke="var(--svg-bg)" stroke-width="3" paint-order="stroke" font-size="9">${escape(label)}</text>`;
      };
      const leftEnd=wallStart;
      const rightEnd=point(wall.end.x,wall.end.y);
      const left=opening.offsetM,clear=opening.widthM,right=Math.max(0,wallLength-opening.offsetM-opening.widthM);
      return `<g class="hp-opening-offset-guide" pointer-events="none">`+
        dimension(leftEnd,start,`${(left/.3048).toFixed(1)} ft`,0)+
        dimension(start,end,`${(clear/.3048).toFixed(1)} ft`,18)+
        dimension(end,rightEnd,`${(right/.3048).toFixed(1)} ft`,0)+
        `<circle cx="${start.x}" cy="${start.y}" r="2.4" fill="var(--acc)"/><circle cx="${end.x}" cy="${end.y}" r="2.4" fill="var(--acc)"/></g>`;
    };
    if(layer==='walls'){
      scene.walls.forEach(wall=>{
        const color=selected?.kind==='wall'&&selected.id===wall.id?'var(--acc)':'var(--svg-wall)';
        const length=Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y);
        const segments=wall.removed?[{startM:0,endM:length}]:wall.solidSegments;
        const openPartition=wall.removed&&!scene.openings.some(opening=>opening.wallId===wall.id&&opening.kind!=='passage');
        const openEdge=!!wall.openEdge&&!wall.removed;
        out+=`<g ${attrs('wall',wall.id,openEdge?'Open verandah edge':wall.exterior?'Exterior wall':'Internal partition')}>`;
        segments.forEach(part=>{
          const a=Model.wallPoint(wall,part.startM),b=Model.wallPoint(wall,part.endM),s={x1:a.x,y1:a.y,x2:b.x,y2:b.y};
          if(openEdge){
            out+=line(s,'var(--svg-bg)',Math.max(1,wall.thicknessM*scale),'stroke-linecap="butt"');
            out+=line(s,selected?.kind==='wall'&&selected.id===wall.id?'var(--acc)':'var(--svg-line-strong)',2,'stroke-dasharray="5 4"');
          }else{
            out+=line(s,wall.removed?(openPartition?'var(--ok)':'transparent'):color,wall.removed?1.2:Math.max(1,wall.thicknessM*scale),
              openPartition?'stroke-dasharray="5 4"':'stroke-linecap="butt"');
          }
          out+=line(s,'transparent',Math.max(12,wall.thicknessM*scale),'pointer-events="stroke"');
        });
        out+=`<title>${escape(openEdge?'Open verandah / corridor railing edge':openPartition?'Open partition: select to inspect':wall.exterior?'Exterior wall':'Internal boundary: structural role unverified')}</title></g>`;
      });
      return out;
    }
    scene.openings.forEach(opening=>{
      const wall=scene.walls.find(item=>item.id===opening.wallId);
      if(!wall||opening.kind==='passage')return;
      const kind=opening.kind==='window'?'window':'door';
      const label=`${kind==='door'?'Door':'Window'}: ${opening.widthM.toFixed(2)} m${kind==='door'?' nominal schematic span':''}`;
      const customSource=[opening.sourceId,...(opening.sourceIds||[])].find(id=>
        root.__roomPlanner?.plan.customOpenings?.some(item=>item.id===id));
      const custom=!!customSource,sourceId=customSource||opening.sourceId;
      const isSelected=selected?.kind===kind&&selected.id===opening.id;
      out+=`<g ${attrs(kind,opening.id,label)} data-room-id="${escape(sourceId)}"${kind==='door'?' data-opening-drag="door" style="cursor:move;touch-action:none"':''}>`;
      if(isSelected)out+=openingGuide(opening,wall);
      out+=line(opening.segment,'var(--svg-deep)',Math.max(4,wall.thicknessM*scale+1),'stroke-linecap="butt"');
      if(kind==='window'){
        out+=line(opening.segment,'var(--acc)',4)+line(opening.segment,'var(--svg-on-color)',1.1);
      }else if(opening.kind==='sliding'){
        const a=point(opening.segment.x1,opening.segment.y1),b=point(opening.segment.x2,opening.segment.y2);
        const length=Math.hypot(b.x-a.x,b.y-a.y),tx=(b.x-a.x)/length,ty=(b.y-a.y)/length;
        const nx=-ty*2,ny=tx*2,mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
        out+=`<line x1="${a.x+nx}" y1="${a.y+ny}" x2="${mx+nx+4*tx}" y2="${my+ny+4*ty}" stroke="var(--warn)" stroke-width="3"/>`+
          `<line x1="${mx-nx-4*tx}" y1="${my-ny-4*ty}" x2="${b.x-nx}" y2="${b.y-ny}" stroke="var(--warn)" stroke-width="3"/>`;
      }else{
        const door=Model.doorGeometry(opening,wall);
        for(const geometry of door.leaves||[door]){
        const hinge=point(geometry.hinge.x,geometry.hinge.y);
        const closed=point(geometry.closedEnd.x,geometry.closedEnd.y),open=point(geometry.openEnd.x,geometry.openEnd.y);
        const radius=geometry.radiusM*scale;
        out+=`<path d="M${closed.x} ${closed.y} A${radius} ${radius} 0 0 ${geometry.arcSweep} ${open.x} ${open.y}" fill="none" stroke="var(--warn)" stroke-width="1.2" pointer-events="none"/>`+
          `<line x1="${hinge.x}" y1="${hinge.y}" x2="${open.x}" y2="${open.y}" stroke="var(--warn)" stroke-width="2"/>`;
        }
      }
      out+=line(opening.segment,isSelected?'var(--acc)':'transparent',12,
        isSelected?'opacity=".2"':'pointer-events="stroke"');
      if(isSelected&&kind==='window'){
        const first=point(opening.segment.x1,opening.segment.y1),last=point(opening.segment.x2,opening.segment.y2);
        out+=`<circle cx="${first.x}" cy="${first.y}" r="7" fill="var(--panel)" stroke="var(--acc)" stroke-width="2" `+
          `data-opening-resize="start" style="cursor:ew-resize;touch-action:none"><title>Resize window from wall-start edge; snaps to 0.1 ft</title></circle>`+
          `<circle cx="${last.x}" cy="${last.y}" r="7" fill="var(--panel)" stroke="var(--acc)" stroke-width="2" `+
          `data-opening-resize="end" style="cursor:ew-resize;touch-action:none"><title>Resize window from wall-end edge; snaps to 0.1 ft</title></circle>`;
      }
      out+=`<title>${escape(label)}</title></g>`;
    });
    return out;
  };
  for(const name of ['renderRoomPlanner','roomSaveManualLayout']){
    const original=root[name];
    root[name]=function(...args){const result=original.apply(this,args);scheduleCapture();return result;};
  }
  const solarIds=['sunLatitude','sunLongitude','sunTimeZone','sunDate','sunTime','sunOccurrence'];
  const syncSolar=()=>{
    const latitude=document.getElementById('sunLatitude').valueAsNumber;
    const longitude=document.getElementById('sunLongitude').valueAsNumber;
    const timeZone=document.getElementById('sunTimeZone').value.trim();
    const sunSelection={date:document.getElementById('sunDate').value,time:document.getElementById('sunTime').value,
      occurrence:document.getElementById('sunOccurrence').value};
    root.HomeSun.calculate({latitude,longitude,timeZone,...sunSelection});
    const current=controller.getProject().site;
    if(current.latitude!==latitude||current.longitude!==longitude||current.timeZone!==timeZone||
      JSON.stringify(controller.getProject().environment.sunSelection)!==JSON.stringify(sunSelection))
      controller.execute({type:'update-solar-inputs',site:{latitude,longitude,timeZone},sunSelection});
  };
  document.getElementById('sunApplyProject')?.addEventListener('click',()=>{
    const status=document.getElementById('sunProjectStatus');
    try{syncSolar();status.textContent='Solar location and time applied to this project. Verify site coordinates in Site; this is not a survey.';}
    catch(error){status.textContent=`Not applied: ${error.message}`;}
  });
  document.getElementById('sunUseProject')?.addEventListener('click',()=>{
    const project=controller.getProject(),site=project.site,saved=project.environment.sunSelection;
    const values=[String(site.latitude),String(site.longitude),site.timeZone,
      saved?.date||document.getElementById('sunDate').value,
      saved?.time||document.getElementById('sunTime').value,saved?.occurrence||''];
    solarIds.forEach((id,i)=>{document.getElementById(id).value=values[i];});
    document.getElementById('sunLatitude').dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('sunProjectStatus').textContent='Project defaults copied into this exploration. Further edits stay here until explicitly applied.';
  });
  controller.subscribe(event=>{
    if(event.type==='selection'){
      const focused=document.activeElement,within=focused?.closest?.('#roomPlan');
      const source=within?focused.closest('[data-planner-id],[data-room-id]'):null;
      const semantic=source?.dataset.plannerId,sourceId=source?.dataset.roomId;
      const ctx=root.__roomPlanner;
      if(ctx)roomSvgPlan(ctx.plate,ctx.g,ctx.plan);
      const target=semantic?document.querySelector(`#roomPlan [data-planner-id="${CSS.escape(semantic)}"]`):
        sourceId?document.querySelector(`#roomPlan [data-room-id="${CSS.escape(sourceId)}"][tabindex]`):null;
      target?.focus({preventScroll:true});
      return;
    }
    if(event.type==='project'||event.type==='restore')
      document.dispatchEvent(new CustomEvent('homeplanner:project-context'));
    const status=document.getElementById('plannerBridgeStatus'),floor=event.project.floors.find(item=>item.id===event.project.activeFloorId);
    if(status&&floor){
      const limit=root.__roomPlanner?.plate.maxFloors??root.__roomPlanner?.plate.floors;
      status.textContent=`Editing ${floor.name}. ${event.project.floors.length} independent floor layout(s). ${
        Number.isFinite(limit)&&event.project.floors.length>limit?'The floor count exceeds the currently selected regulatory allowance. ':''}Stacked layouts do not establish structural safety or an approved building height.`;
    }
  });
  root.renderRoomPlanner(root.__last);
  controller.refresh();
})(globalThis);
