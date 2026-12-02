(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./planner-regions.js'):root.HomePlannerRegions);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.HomePlannerCorridors=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(Regions){
  'use strict';
  const EPS=1e-7;
  const edges=stair=>stair.carpet.w>=stair.carpet.h?['W','E']:['N','S'];
  function bounds(stair,wall){
    const r=stair.carpet;
    const module=stair.module||{x:r.x-wall/2,y:r.y-wall/2,w:r.w+wall,h:r.h+wall};
    return stair.req.reserveFootprint?Regions.reservationBounds(r,module):module;
  }
  function moved(stair,rect){
    const dx=rect.x-stair.carpet.x,dy=rect.y-stair.carpet.y;
    return {...stair,carpet:rect,...(stair.module?{module:{...stair.module,x:stair.module.x+dx,y:stair.module.y+dy}}:{})};
  }
  function contains(outer,inner){
    return inner.x>=outer.x-EPS&&inner.y>=outer.y-EPS&&
      inner.x+inner.w<=outer.x+outer.w+EPS&&inner.y+inner.h<=outer.y+outer.h+EPS;
  }
  function connection(stair,placed,wall){
    const b=bounds(stair,wall),depth=stair.req.passageWidthM;
    if(!Number.isFinite(depth)||depth<=0)return null;
    const choices=stair.req.stairEntryEdge?[stair.req.stairEntryEdge]:edges(stair);
    for(const corridor of placed.filter(p=>p.req.type==='corridor')){
      if(stair.req.corridorId&&stair.req.corridorId!==corridor.req.id)continue;
      const c=corridor.carpet;
      for(const edge of choices){
        if(!edges(stair).includes(edge))continue;
        const approach=edge==='W'?{x:b.x-depth,y:b.y,w:depth,h:b.h}
          :edge==='E'?{x:b.x+b.w,y:b.y,w:depth,h:b.h}
          :edge==='N'?{x:b.x,y:b.y-depth,w:b.w,h:depth}
          :{x:b.x,y:b.y+b.h,w:b.w,h:depth};
        const touches=edge==='W'?Math.abs(b.x-c.x-c.w)<=EPS
          :edge==='E'?Math.abs(b.x+b.w-c.x)<=EPS
          :edge==='N'?Math.abs(b.y-c.y-c.h)<=EPS:Math.abs(b.y+b.h-c.y)<=EPS;
        if(touches&&contains(c,approach))return {corridorId:corridor.req.id,edge,approach};
      }
    }
    return null;
  }
  function candidates(stair,placed,wall){
    const r=stair.carpet,b=bounds(stair,wall),result=[];
    const left=r.x-b.x,top=r.y-b.y,right=b.x+b.w-r.x-r.w,bottom=b.y+b.h-r.y-r.h;
    for(const corridor of placed.filter(p=>p.req.type==='corridor')){
      const c=corridor.carpet;
      for(const edge of edges(stair)){
        const horizontal=edge==='W'||edge==='E';
        if(horizontal){
          if(c.h<b.h-EPS)continue;
          const y=Math.max(c.y+top,Math.min(r.y,c.y+c.h-r.h-bottom));
          result.push({rect:{...r,x:edge==='W'?c.x+c.w+left:c.x-r.w-right,y},edge,corridorId:corridor.req.id});
        }else{
          if(c.w<b.w-EPS)continue;
          const x=Math.max(c.x+left,Math.min(r.x,c.x+c.w-r.w-right));
          result.push({rect:{...r,x,y:edge==='N'?c.y+c.h+top:c.y-r.h-bottom},edge,corridorId:corridor.req.id});
        }
      }
    }
    return result.filter(candidate=>connection({...moved(stair,candidate.rect),
      req:{...stair.req,stairEntryEdge:candidate.edge,corridorId:candidate.corridorId}},placed,wall))
      .sort((a,b)=>(a.rect.x-r.x)**2+(a.rect.y-r.y)**2-(b.rect.x-r.x)**2-(b.rect.y-r.y)**2);
  }
  return Object.freeze({connection,candidates});
});
