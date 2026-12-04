(function (root, factory) {
  'use strict';
  const api = factory(typeof module==='object'&&module.exports?require('./planner-corridors.js'):root.HomePlannerCorridors,
    typeof module==='object'&&module.exports?require('./planner-regions.js'):root.HomePlannerRegions);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomePlannerLayoutGenerator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Corridors, Regions) {
  'use strict';

  const requiredFunctions = [
    'subtractFree', 'occupiedBounds', 'serviceKeepClear', 'rectInside', 'carpetModule',
    'moduleClear', 'balconyTouches', 'balconyEligible', 'hardAdjacencyValid',
    'servicePlacementRank', 'directionPenalty', 'adjacencyPenalty', 'rolePenalty',
    'recalculatePlan', 'balconyAttachments', 'circulationAnalysis', 'scoreLess',
    'assignBalconies', 'optimizeLeftovers'
  ];
  function prohibitedRoomContact(a,b,epsilon=1e-7) {
    const types=[a.req.type,b.req.type];
    if(!types.includes('pooja')||!types.includes('bathroom'))return false;
    const x=Math.abs(a.module.x+a.module.w-b.module.x)<epsilon||
      Math.abs(b.module.x+b.module.w-a.module.x)<epsilon;
    const y=Math.abs(a.module.y+a.module.h-b.module.y)<epsilon||
      Math.abs(b.module.y+b.module.h-a.module.y)<epsilon;
    return (x&&Math.min(a.module.y+a.module.h,b.module.y+b.module.h)-Math.max(a.module.y,b.module.y)>epsilon)||
      (y&&Math.min(a.module.x+a.module.w,b.module.x+b.module.w)-Math.max(a.module.x,b.module.x)>epsilon);
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options))
      throw new Error('Layout generator requires explicit geometry and scoring dependencies.');
    for (const name of requiredFunctions)
      if (typeof options[name] !== 'function') throw new Error(`Layout generator dependency ${name} is unavailable.`);
    const intWall = options.internalWallM, eps = options.epsilon;
    if (!Number.isFinite(intWall) || intWall <= 0 || !Number.isFinite(eps) || eps <= 0)
      throw new Error('Layout generator requires positive internal-wall and epsilon values.');

    function order(requests, mode, variant = null) {
      const minArea = request => (request.range.minW + intWall) * (request.range.minD + intWall);
      const rank = { corridor: -1, living: 0, dining: 0, kitchen: 1, pooja: 2, bedroom: 3, bathroom: 4, staircase: 5, lift: 6 };
      const sorted = requests.slice().sort((a, b) => variant
        ? (variant.accessAware ? Number(b.type === 'living') - Number(a.type === 'living') : 0) ||
          variant.order[a.id] - variant.order[b.id]
        : mode === 'large'
        ? minArea(b) - minArea(a) || a.priority - b.priority || a.seq - b.seq
        : rank[a.type] - rank[b.type] || minArea(b) - minArea(a) || a.seq - b.seq);
      const ensuiteByBedroom = new Map(requests.filter(request =>
        request.type === 'bathroom' && request.accessMode === 'ensuite')
        .map(request => [request.bedroomId, request]));
      const result = sorted.filter(request => ['corridor','lift','staircase'].includes(request.type))
        .sort((a,b)=>['corridor','staircase','lift'].indexOf(a.type)-['corridor','staircase','lift'].indexOf(b.type));
      sorted.forEach(request => {
        if (['corridor','lift','staircase'].includes(request.type)) return;
        if (request.type === 'bathroom' && request.accessMode === 'ensuite' &&
            requests.some(parent => parent.id === request.bedroomId)) return;
        result.push(request);
        const ensuite = ensuiteByBedroom.get(request.id);
        if (ensuite) result.push(ensuite);
      });
      return result;
    }

    function packAttempt(g, requests, sizeMode, orderMode, index, initial = [], accessPassages = [], variant = null, servicePlacement = null) {
      const serviceRegions=servicePlacement?.regions??[g.core];
      if(!Array.isArray(serviceRegions))throw new Error('Service placement requires an array of host rectangles.');
      serviceRegions.forEach(rect=>Regions.area([rect]));
      let free = [{ ...g.core }], serviceFree = serviceRegions.map(rect=>({...rect}));
      const overflow = requests.filter(request => request.type === 'bathroom' && request.accessMode === 'overflow');
      const placed = initial.map(item => ({ ...item, carpet: { ...item.carpet }, module: { ...item.module } }));
      const unmet = overflow.slice();
      for (const item of placed) {
        if (item.req.reserveFootprint) serviceFree = options.subtractFree(serviceFree, options.occupiedBounds(item));
        else free = options.subtractFree(free, item.module);
      }
      const requestsInOrder = order(requests.filter(request => request.accessMode !== 'overflow'), orderMode, variant);
      let totalDeviation = 0;

      const branches = [];
      requestsInOrder.slice(0, variant?.depthLimit ?? requestsInOrder.length).forEach((request, depth) => {
        let best = null;
        const alternatives = [];
        const pad = request.reserveFootprint ? 2 * intWall : intWall;
        const placementContext = { placed, accessPassages };
        const keepClear = options.serviceKeepClear(placementContext, g);
        (request.reserveFootprint ? serviceFree : free).forEach(freeRect => {
          [false, true].forEach(rotated => {
            if (rotated && (variant?.allowRotation === false || servicePlacement?.allowRotation === false)) return;
            const range = request.range;
            const minW = rotated ? range.minD : range.minW;
            const minD = rotated ? range.minW : range.minD;
            const maxW = rotated ? range.maxD : range.maxW;
            const maxD = rotated ? range.maxW : range.maxD;
            const preferredW = (minW + maxW) / 2, preferredD = (minD + maxD) / 2;
            let carpetW = sizeMode === 'minimum' ? minW : Math.min(preferredW, freeRect.w - pad);
            let carpetD = sizeMode === 'minimum' ? minD : Math.min(preferredD, freeRect.h - pad);
            if (variant) {
              carpetW = Math.min(minW + (maxW - minW) * variant.size, freeRect.w - pad);
              carpetD = Math.min(minD + (maxD - minD) * variant.size, freeRect.h - pad);
            }
            if (carpetW < minW - eps || carpetD < minD - eps) return;
            carpetW = Math.min(carpetW, maxW);carpetD = Math.min(carpetD, maxD);
            if (request.type === 'staircase' && !request.corridorRequired && carpetW < carpetD - eps) return;
            const moduleW = carpetW + pad, moduleD = carpetD + pad;
            if (moduleW > freeRect.w + eps || moduleD > freeRect.h + eps) return;
            const poses = [
              [freeRect.x, freeRect.y], [freeRect.x + freeRect.w - moduleW, freeRect.y],
              [freeRect.x, freeRect.y + freeRect.h - moduleD],
              [freeRect.x + freeRect.w - moduleW, freeRect.y + freeRect.h - moduleD]
            ];
            if(variant?.beamPrefix){
              for(const item of placed){
                const rect=item.module;
                const xs=[rect.x,rect.x+rect.w-moduleW,rect.x-moduleW,rect.x+rect.w];
                const ys=[rect.y,rect.y+rect.h-moduleD,rect.y-moduleD,rect.y+rect.h];
                for(const x of xs)for(const y of [freeRect.y,freeRect.y+freeRect.h-moduleD,...ys])
                  poses.push([x,y]);
                for(const y of ys)for(const x of [freeRect.x,freeRect.x+freeRect.w-moduleW])
                  poses.push([x,y]);
              }
            }
            if(request.type==='staircase'&&request.corridorRequired){
              const stair={req:request,carpet:{x:freeRect.x+pad/2,y:freeRect.y+pad/2,w:carpetW,h:carpetD}};
              for(const candidate of Corridors.candidates(stair,placed,intWall))
                poses.push([candidate.rect.x-pad/2,candidate.rect.y-pad/2,candidate]);
            }
            if (request.type === 'lift' || request.type === 'staircase') {
              const companionType = request.type === 'lift' ? 'staircase' : 'lift';
              const companions = placed.filter(item => item.req.type === companionType).map(options.occupiedBounds);
              const references = companions.concat(request.type === 'lift' ? keepClear.map(item => item.rect) : []);
              for (const reference of references) {
                for (const y of [reference.y, reference.y + reference.h - moduleD, reference.y + (reference.h - moduleD) / 2])
                  poses.push([reference.x - moduleW, y], [reference.x + reference.w, y]);
                for (const x of [reference.x, reference.x + reference.w - moduleW, reference.x + (reference.w - moduleW) / 2])
                  poses.push([x, reference.y - moduleD], [x, reference.y + reference.h]);
              }
            }
            const seen = new Set();
            poses.forEach(([x, y, attachment]) => {
              const key = `${x.toFixed(6)}:${y.toFixed(6)}`;
              if (seen.has(key)) return;
              seen.add(key);
              if (!options.rectInside({ x, y, w: moduleW, h: moduleD }, freeRect)) return;
              const carpet = { x: x + pad / 2, y: y + pad / 2, w: carpetW, h: carpetD };
              const module = options.carpetModule(carpet);
              const placedRequest=attachment?{...request,corridorId:attachment.corridorId,stairEntryEdge:attachment.edge}:request;
              if(request.corridorRequired&&!Corridors.connection({req:placedRequest,carpet},placed,intWall))return;
              if (!options.moduleClear(module, request.id, placedRequest, placementContext, g)) return;
              const balconyTouches = (g.balconies || []).filter(balcony => options.balconyTouches(module, balcony));
              if (balconyTouches.length && !options.balconyEligible(request)) return;
              if (!options.hardAdjacencyValid(placed.concat({ req: request, module }))) return;
              if(variant&&placed.some(item=>prohibitedRoomContact(item,{req:request,module})))return;
              const deviation = Math.abs(carpetW * carpetD - preferredW * preferredD) /
                Math.max(preferredW * preferredD, eps);
              const short = Math.min(freeRect.w - moduleW, freeRect.h - moduleD);
              const long = Math.max(freeRect.w - moduleW, freeRect.h - moduleD);
              const serviceRank = options.servicePlacementRank(request,
                { x, y, w: moduleW, h: moduleD }, placed, keepClear);
              let accessPenalty = 0;
              if (variant?.accessAware) {
                const partial = { placed: placed.map(item => ({ ...item })).concat({
                  req: placedRequest, module, carpet, rotated
                }), unmet: [], free: options.subtractFree(free, module) };
                options.recalculatePlan(partial, g);
                accessPenalty = options.circulationAnalysis(g, partial).inaccessible.length;
              }
              const score = [
                ...(variant?.accessAware ? [accessPenalty] : []),
                ...serviceRank,
                ...(variant ? [
                  variant.directionWeight * options.directionPenalty(request, module, g) +
                  variant.poseWeight * ((x - g.core.x) / g.core.w * variant.x +
                    (y - g.core.y) / g.core.h * variant.y)
                ] : []),
                options.directionPenalty(request, module, g),
                options.adjacencyPenalty(request, module, placed),
                -balconyTouches.length,
                deviation,
                options.rolePenalty(request, x, y, moduleW, moduleD, g),
                short, long, y, x, rotated ? 1 : 0
              ];
              if (options.scoreLess(score, best?.score))
                best = { req: placedRequest, x, y, mw: moduleW, md: moduleD, cw: carpetW, cd: carpetD,
                  rotated, minW, minD, maxW, maxD, dev: deviation, score };
              if (variant?.beamPrefix) alternatives.push({
                req: placedRequest, x, y, mw: moduleW, md: moduleD, cw: carpetW, cd: carpetD,
                rotated, minW, minD, maxW, maxD, dev: deviation, score
              });
            });
          });
        });
        if (variant?.beamPrefix) {
          alternatives.sort((a,b) => options.scoreLess(a.score,b.score) ? -1 : options.scoreLess(b.score,a.score) ? 1 : 0);
          const unique = [...new Map(alternatives.map(item => [
            `${item.x.toFixed(7)}:${item.y.toFixed(7)}:${item.cw.toFixed(7)}:${item.cd.toFixed(7)}:${item.rotated}`,
            item
          ])).values()];
          branches.push(unique.length);
          best = unique[variant.beamPrefix[depth] ?? 0] ?? null;
        }
        if (!best) {
          unmet.push(request);
          return;
        }
        const carpet = { x: best.x + pad / 2, y: best.y + pad / 2, w: best.cw, h: best.cd };
        const module = options.carpetModule(carpet);
        if(best.req.type==='staircase'&&best.req.corridorRequired){
          const connection=Corridors.connection({req:best.req,carpet},placed,intWall);
          if(connection)best.req={...best.req,corridorId:connection.corridorId,stairEntryEdge:connection.edge};
        }
        placed.push({ ...best, module, carpet });
        totalDeviation += best.dev;
        if (request.reserveFootprint)
          serviceFree = options.subtractFree(serviceFree, options.occupiedBounds({ req: request, module, carpet }));
        else free = options.subtractFree(free, module);
      });

      const plan = { placed, unmet, free, totalDeviation, index };
      options.recalculatePlan(plan, g);
      const unattached = options.balconyAttachments(placed, g.balconies)
        .filter(attachment => !attachment.eligible.length || attachment.ineligible.length).length;
      const by = type => unmet.filter(item => item.type === type).length;
      const inaccessible = options.circulationAnalysis(g, plan).inaccessible.length;
      const directionPenalty = placed.reduce((sum, item) => sum + options.directionPenalty(item.req, item.module, g), 0);
      const score = [
        by('living'), by('dining'), inaccessible, by('bedroom'), by('kitchen'), by('pooja'),
        by('bathroom'), by('staircase'), by('lift'), unmet.length, unattached,
        directionPenalty, totalDeviation, -plan.carpetArea, plan.unassigned, index
      ];
      return { ...plan, score, ...(variant?.beamPrefix ? { branches } : {}) };
    }

    function packProgram(g, config, requests) {
      if (!Array.isArray(requests)) throw new Error('Layout generator requires an explicit request list.');
      const attempts = [
        ['preferred', 'large'], ['minimum', 'large'],
        ['preferred', 'service'], ['minimum', 'privacy']
      ].map((attempt, index) => packAttempt(g, requests, attempt[0], attempt[1], index));
      const best = attempts.reduce((current, attempt) =>
        options.scoreLess(attempt.score, current?.score) ? attempt : current, null);
      options.assignBalconies(best, g);
      options.optimizeLeftovers(best, g);
      options.assignBalconies(best, g, false);
      return options.recalculatePlan(best, g);
    }

    function searchVariant(requests, seed, allowRotation, accessAware) {
      if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
        throw new Error('Generation seed must be an unsigned 32-bit integer.');
      let state = seed >>> 0;
      const random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
      return {
        order: Object.fromEntries(requests.map(request => [request.id, random()])),
        size: (accessAware ? [0, 0, 0, .25, .5] : [0, .25, .5, .75, 1])[Math.floor(random() * 5)],
        directionWeight: .25 + random(), poseWeight: random() * 2,
        x: random() * 2 - 1, y: random() * 2 - 1, allowRotation, accessAware
      };
    }
    function packVariant(g, requests, seed, allowRotation = true, accessAware = false) {
      return packAttempt(g, requests, 'preferred', 'large', seed, [], [],
        searchVariant(requests, seed, allowRotation, accessAware));
    }

    function packBeam(g, requests, seed, allowRotation = true, accessAware = true) {
      const variant = searchVariant(requests, seed, allowRotation, accessAware);
      // Replay short placement prefixes to reuse the incumbent candidate and geometry checks.
      let frontier = [{ prefix: [] }], explored = 0, best = null;
      const width = 8, branchWidth = 4, budget = Math.min(768, Math.max(192, requests.length * width * branchWidth));
      for (let depth = 0; depth < requests.length && frontier.length && explored < budget; depth++) {
        const next = [], seen = new Set();
        for (const state of frontier) {
          let count = branchWidth;
          for (let choice = 0; choice < count && explored < budget; choice++) {
            const prefix = [...state.prefix, choice];
            const plan = packAttempt(g, requests, 'preferred', 'large', seed, [], [],
              { ...variant, beamPrefix: prefix, depthLimit: depth + 1 });
            explored++;
            count = Math.min(branchWidth, plan.branches[depth] ?? 0);
            if (plan.placed.length !== depth + 1 || plan.unmet.length) continue;
            if (!best || plan.placed.length > best.placed.length ||
                plan.placed.length === best.placed.length && options.scoreLess(plan.score, best.score)) best = plan;
            const key = JSON.stringify(plan.placed.map(item =>
              [item.req.id,item.module.x,item.module.y,item.module.w,item.module.h,item.rotated]));
            if (seen.has(key)) continue;
            seen.add(key);
            const remaining = requests.filter(request => !plan.placed.some(item => item.req.id === request.id));
            const minimumArea = remaining.reduce((sum,request) =>
              sum+(request.range.minW+intWall)*(request.range.minD+intWall),0);
            const usedArea = plan.placed.reduce((sum,item)=>sum+item.module.w*item.module.h,0);
            if (minimumArea > g.core.w*g.core.h-usedArea+eps) continue;
            next.push({ prefix, plan });
          }
        }
        next.sort((a,b)=>options.scoreLess(a.plan.score,b.plan.score)?-1:options.scoreLess(b.plan.score,a.plan.score)?1:0);
        frontier = next.slice(0,width);
      }
      if (!best) best = packVariant(g,requests,seed,allowRotation,accessAware);
      const missing = requests.filter(request=>!best.placed.some(item=>item.req.id===request.id));
      return { ...best, unmet: missing,
        alternatives: frontier.filter(state=>state.plan?.placed.length===requests.length).map(state=>state.plan),
        search: { method: 'bounded-beam', explored, budget, width } };
    }

    return Object.freeze({ order, packAttempt, packProgram, packVariant, packBeam });
  }

  function validateCandidate(plan, requests, core, scene, { allowRotation = true, requireAccess = true, internalWallM } = {}) {
    if(!Array.isArray(plan?.placed)||!Array.isArray(requests)||!requests.length)
      throw new Error('Candidate validation requires placed rooms and a nonempty request list.');
    if(!core||!['x','y','w','h'].every(key=>Number.isFinite(core[key]))||core.w<=0||core.h<=0)
      throw new Error('Candidate validation requires the finite, positive current room core.');
    for(const request of requests)
      if(!request?.range||!['minW','minD','maxW','maxD'].every(key=>Number.isFinite(request.range[key])&&request.range[key]>0)||
        request.range.minW>request.range.maxW||request.range.minD>request.range.maxD)
        throw new Error('Candidate validation requires positive, ordered request dimensions.');
    const epsilon = 1e-7, failures = [];
    const inside = rect => ['x','y','w','h'].every(key => Number.isFinite(rect?.[key])) &&
      rect.w > 0 && rect.h > 0 && rect.x >= core.x - epsilon && rect.y >= core.y - epsilon &&
      rect.x + rect.w <= core.x + core.w + epsilon && rect.y + rect.h <= core.y + core.h + epsilon;
    const overlap = (a,b) => a.x < b.x+b.w-epsilon && a.x+a.w > b.x+epsilon &&
      a.y < b.y+b.h-epsilon && a.y+a.h > b.y+epsilon;
    if (plan.unmet?.length) failures.push(`${plan.unmet.length} requested rooms could not fit.`);
    const ids = new Set();
    for (const item of plan.placed) {
      const request = requests.find(value => value.id === item.req.id);
      if (!request || ids.has(item.req.id)) { failures.push('Unexpected or duplicated room identity.'); continue; }
      ids.add(item.req.id);
      if(item.req.type!==request.type)failures.push(`${request.label}: unexpected room type.`);
      if (request.reserveFootprint && !inside(Regions.reservationBounds(item.carpet,item.module)))
        failures.push(`${request.label}: full service reservation is outside the current room core.`);
      if (!inside(item.module) || !inside(item.carpet)) failures.push(`${request.label}: outside the current room core.`);
      if(request.type!=='corridor'&&Number.isFinite(internalWallM)&&[
        item.module.x-item.carpet.x+internalWallM/2,item.module.y-item.carpet.y+internalWallM/2,
        item.module.w-item.carpet.w-internalWallM,item.module.h-item.carpet.h-internalWallM
      ].some(value=>Math.abs(value)>epsilon))
        failures.push(`${request.label}: the room module does not preserve the supplied wall allowance.`);
      const w = item.rotated ? item.carpet.h : item.carpet.w;
      const d = item.rotated ? item.carpet.w : item.carpet.h;
      if ((!allowRotation && item.rotated) || w < request.range.minW-epsilon || w > request.range.maxW+epsilon ||
          d < request.range.minD-epsilon || d > request.range.maxD+epsilon)
        failures.push(`${request.label}: dimensions violate the confirmed ranges.`);
    }
    if (ids.size !== requests.length) failures.push('The proposal does not contain every requested room.');
    for (let i=0;i<plan.placed.length;i++) for (let j=i+1;j<plan.placed.length;j++) {
      const a=plan.placed[i],b=plan.placed[j];
      const bounds=item=>item.req.reserveFootprint?Regions.reservationBounds(item.carpet,item.module):(item.req.type==='corridor'||item.req.liftEnclosure==='open')?item.carpet:item.module;
      if ((!!a.req.reserveFootprint===!!b.req.reserveFootprint||a.req.type==='corridor'||b.req.type==='corridor')&&overlap(bounds(a),bounds(b)))
        failures.push(`${a.req.label} and ${b.req.label}: wall modules or service reservations overlap.`);
      if(prohibitedRoomContact(a,b,epsilon))failures.push('Pooja and bathroom share a prohibited wall.');
    }
    if (scene) {
      failures.push(...scene.diagnostics.filter(item => item.level === 'error').map(item => item.message));
      if (scene.unresolvedOpenings.length) failures.push('Generated openings have unresolved physical hosts.');
      for (const request of requests) {
        if (request.type !== 'lift') continue;
        const room = scene.rooms.find(value => value.sourceId === request.id && !value.derivedSpace);
        if (room && (request.liftEnclosure !== undefined || room.liftEnclosure !== undefined) && request.liftEnclosure !== room.liftEnclosure)
          failures.push(`${request.label}: lift enclosure mismatch between request and compiled scene.`);
      }
      if (requireAccess && failures.length === 0) {
        const graph = new Map(scene.rooms.map(room => [room.id,new Set()]));
        const entry = new Set();
        for (const wall of scene.walls || []) {
          if (wall.exterior && wall.openEdge) {
            for (const id of wall.roomIds || [])
              if (scene.rooms.some(room => room.id === id && room.type === 'corridor')) entry.add(id);
          }
        }
        for (const opening of scene.openings.filter(item => ['hinged','sliding','passage'].includes(item.kind))) {
          if (!graph.has(opening.roomId)) continue;
          if (graph.has(opening.targetRoomId)) {
            graph.get(opening.roomId).add(opening.targetRoomId);
            graph.get(opening.targetRoomId).add(opening.roomId);
          } else if (scene.walls.find(wall => wall.id === opening.wallId)?.exterior) entry.add(opening.roomId);
        }
        const reachable = (blocked = new Set()) => {
          const found = new Set([...entry].filter(id => !blocked.has(id))), queue = [...found];
          for (let i=0;i<queue.length;i++) for (const next of graph.get(queue[i]) || [])
            if (!found.has(next) && !blocked.has(next)) { found.add(next);queue.push(next); }
          return found;
        };
        const all = reachable(), shared = reachable(new Set(scene.rooms.filter(room=>room.type==='bedroom').map(room=>room.id)));
        for (const request of requests) {
          const room = scene.rooms.find(value=>value.sourceId===request.id&&!value.derivedSpace);
          if(request.type==='staircase'&&request.corridorRequired){
            const item=plan.placed.find(item=>item.req.id===request.id),connection=Corridors.connection(item,plan.placed,internalWallM);
            const corridor=connection&&scene.rooms.find(item=>item.sourceId===connection.corridorId);
            if(!corridor||!all.has(corridor.id))failures.push(`${request.label}: no connected corridor with the full entry approach.`);
            continue;
          }
          if(request.type==='lift'&&(request.liftEnclosure==='open'||room?.liftEnclosure==='open')){
            if(!room||request.liftEnclosure!==room.liftEnclosure){
              failures.push(`${request.label}: lift enclosure mismatch between request and compiled scene.`);
              continue;
            }
            const lf=room.reservationFootprint||room.rect;
            const intervals={W:[],E:[],N:[],S:[]};
            for(const other of scene.rooms){
              if(!all.has(other.id)||!['corridor','passage'].includes(other.type))continue;
              for(const r of other.usableRegions||[other.rect]){
                if(Math.abs(lf.x-(r.x+r.w))<=.0002){
                  const lo=Math.max(lf.y,r.y),hi=Math.min(lf.y+lf.h,r.y+r.h);
                  if(hi>lo+epsilon)intervals.W.push([lo,hi]);
                }
                if(Math.abs((lf.x+lf.w)-r.x)<=.0002){
                  const lo=Math.max(lf.y,r.y),hi=Math.min(lf.y+lf.h,r.y+r.h);
                  if(hi>lo+epsilon)intervals.E.push([lo,hi]);
                }
                if(Math.abs(lf.y-(r.y+r.h))<=.0002){
                  const lo=Math.max(lf.x,r.x),hi=Math.min(lf.x+lf.w,r.x+r.w);
                  if(hi>lo+epsilon)intervals.N.push([lo,hi]);
                }
                if(Math.abs((lf.y+lf.h)-r.y)<=.0002){
                  const lo=Math.max(lf.x,r.x),hi=Math.min(lf.x+lf.w,r.x+r.w);
                  if(hi>lo+epsilon)intervals.S.push([lo,hi]);
                }
              }
            }
            const maxSpan=list=>{
              if(!list.length)return 0;
              const sorted=list.slice().sort((a,b)=>a[0]-b[0]);
              let best=0,lo=sorted[0][0],hi=sorted[0][1];
              for(let k=1;k<sorted.length;k++){
                if(sorted[k][0]<=hi+1e-5)hi=Math.max(hi,sorted[k][1]);
                else{best=Math.max(best,hi-lo);[lo,hi]=sorted[k];}
              }
              return Math.max(best,hi-lo);
            };
            const touchesCorridor=Object.values(intervals).some(list=>maxSpan(list)>=.85-1e-5);
            if(!touchesCorridor)failures.push(`${request.label}: open lift has no continuous flush access onto a connected corridor.`);
            continue;
          }
          if (!room || !all.has(room.id)) failures.push(`${request.label}: no modeled entrance/door connection.`);
          if (room && all.has(room.id) && request.accessMode === 'shared' && !shared.has(room.id))
            failures.push(`${request.label}: shared access passes through a bedroom.`);
          if (room && request.accessMode === 'ensuite') {
            const parent=scene.rooms.find(value=>value.sourceId===request.bedroomId);
            if (!parent || !graph.get(room.id)?.has(parent.id)) failures.push(`${request.label}: no door to its requested bedroom.`);
          }
        }
      }
    } else if (requireAccess) failures.push('Physical opening/access validation is unavailable.');
    return Object.freeze([...new Set(failures)]);
  }

  return Object.freeze({ create, validateCandidate });
});
