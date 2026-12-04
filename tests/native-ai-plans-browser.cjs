'use strict';
const assert=require('node:assert/strict');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5194';
const cpsat=process.env.HOMEPLANNER_AI_CPSAT==='1';
const backend=process.env.HOMEPLANNER_AI_BACKEND||'http://127.0.0.1:8004';
const expanded=process.env.HOMEPLANNER_AI_SERVICES==='1';

async function main({compact=false,bands=false}={}){
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({viewport:{width:1366,height:900}});
  const errors=[],requests=[],solves=[],solverResults=[];
  let missingRoute=false,legacySchema=false;
  try{
  let solverContext=null;
  if(cpsat){
    const headers={origin};
    const phone=`+1202555${String((process.pid+(compact?1:bands?2:0))%10000).padStart(4,'0')}`;
    const challenge=await context.request.post(`${backend}/api/v1/auth/challenges`,{headers,data:{phone}});
    assert.equal(challenge.status(),202,await challenge.text());
    const verification=await context.request.post(`${backend}/api/v1/auth/verify`,{headers,
      data:{challenge_id:(await challenge.json()).challenge_id,code:'123456'}});
    assert.equal(verification.status(),200,await verification.text());
    const csrf=(await verification.json()).csrf_token;
    const created=await context.request.post(`${backend}/api/v1/projects`,{headers:{...headers,'x-csrf-token':csrf},
      data:{name:'Disposable CP-SAT browser fixture'}});
    assert.equal(created.status(),201,await created.text());
    solverContext={projectId:(await created.json()).id,csrf};
  }
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/,route=>route.abort());
  await context.route('**/api/v1/**',async route=>{
    requests.push(route.request().url());
    if(!cpsat)return route.abort();
    assert(route.request().url().endsWith('/ai-plans/solve'),'Solver generated an unexpected project write.');
    const data=route.request().postDataJSON();
    assert(!JSON.stringify(data).includes('sourceKey'),'Full source identity/project JSON was transmitted to solver.');
    assert.deepEqual(data.adjacency,[{fromType:'kitchen',toType:'bathroom',relation:'forbidden'},
      {fromType:'kitchen',toType:'living',relation:'required'}]);
    assert.equal(data.rooms.find(room=>room.type==='kitchen').requiredEdges.length,2);
    assert(data.rooms.filter(room=>room.type!=='kitchen').every(room=>room.requiredEdges.length===0));
    if(missingRoute)return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({detail:'Not Found'})});
    if(legacySchema)return route.fulfill({status:422,contentType:'application/json',
      body:JSON.stringify({detail:[{type:'extra_forbidden',loc:['body','passageWidthM'],msg:'Extra inputs are not permitted'}]})});
    const task=route.fetch({url:backend+new URL(route.request().url()).pathname}).then(async response=>{
      solverResults.push(await response.json());return route.fulfill({response});
    });
    solves.push(task);
    return task;
  });
  await context.route('**/src/platform-main.tsx*',route=>route.fulfill({contentType:'text/javascript',body:"import '/src/platform/platform.css'"}));
    const classic=await context.newPage();
    await classic.goto(`${origin}/index.html`,{waitUntil:'domcontentloaded',timeout:120000});
    await classic.waitForFunction(()=>window.HomePlanner?.getScene()?.rooms.length>0,null,{timeout:120000});
    if(compact){
      await classic.evaluate(()=>{
        for(const [id,value] of [['pEW',30],['pNS',40]]){
          const input=document.getElementById(id);input.value=String(value);
          input.dispatchEvent(new Event('input',{bubbles:true}));
          input.dispatchEvent(new Event('change',{bubbles:true}));
        }
      });
      await classic.waitForFunction(()=>HomePlanner.getScene().floor.w<11&&HomePlanner.getScene().floor.h<8);
    }
    if(bands){
      await classic.evaluate(()=>{
        const doc=HomePlanner.getProject(),patch={frontCorr:1,backCorr:1,sideCorr:0};
        const expected=Object.fromEntries(Object.keys(patch).map(id=>[id,doc.legacy.controls[id].value]));
        HomePlanner.execute({type:'update-room-controls',projectId:doc.id,floorId:doc.activeFloorId,patch,expected});
      });
    }
    await classic.evaluate(()=>HomePlanner.execute({type:'add-floor',copyFromId:HomePlanner.getProject().activeFloorId,name:'Preserved second floor'}));
    const project=await classic.evaluate(()=>JSON.parse(HomePlanner.exportProject()));
    await classic.close();
    if(expanded)for(const legacy of [project.legacy,...project.floors.map(floor=>floor.legacy)]){
      for(const id of ['diningCount','diningW','diningD'])delete legacy.controls[id];
      if(legacy.context?.cfg){
        delete legacy.context.cfg.dining;
        delete legacy.context.cfg.counts.dining;
      }
    }
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`${origin}/platform.html`,{waitUntil:'domcontentloaded'});
    await page.evaluate(async ({project,solverContext})=>{
      const {default:React}=await import('/node_modules/.vite/deps/react.js');
      const {default:DOM}=await import('/node_modules/.vite/deps/react-dom_client.js');
      const {NativeDesign}=await import('/src/platform/NativeDesign.tsx');
      const {AIPlans}=await import('/src/platform/AIPlans.tsx');
      const cache={document:project};
      function Fixture(){
        const [planner,setPlanner]=React.useState(null),[active,setActive]=React.useState(true);
        const [generation,setGeneration]=React.useState(0);
        window.aiVisible=setActive;
        window.aiRemount=()=>setGeneration(value=>value+1);
        return React.createElement('main',null,
          React.createElement('div',{hidden:true},React.createElement(NativeDesign,{cache,
            onPlannerChange:value=>{window.aiPlanner=value;setPlanner(value)}})),
          React.createElement(AIPlans,{key:generation,planner,active,...solverContext,onUse:()=>{}}));
      }
      DOM.createRoot(document.getElementById('root')).render(React.createElement(Fixture));
    },{project,solverContext});
    await page.waitForFunction(()=>!!window.aiPlanner);
    const scope=page.getByRole('region',{name:'AI plans',exact:true});
    const advanced=scope.locator('details.ai-advanced');
    await scope.getByLabel('Bedrooms',{exact:true}).waitFor().catch(async error=>{
      throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${errors.join('\n')}`);
    });
    if(expanded){
      assert.deepEqual((await page.evaluate(()=>JSON.parse(aiPlanner.exportProject()))).legacy,project.legacy,
        'Opening an old saved Design authored Dining defaults or repacked existing Living geometry.');
      assert.equal(await scope.getByLabel('Dining',{exact:true}).inputValue(),'0');
    }
    const currentVersion=await page.evaluate(async()=>{
      const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
      const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner);
      const before=aiPlanner.exportProject();
      owner.apiVersion=1;aiRemount();
      return before;
    });
    await scope.getByRole('alert').waitFor();
    assert.match(await scope.getByRole('alert').innerText(),/older AI runtime/);
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),currentVersion);
    await page.evaluate(async()=>{
      const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
      (await loadDesignRuntime()).Design.getAIPlans(aiPlanner).apiVersion=6;aiRemount();
    });
    await scope.getByLabel('Bedrooms',{exact:true}).waitFor();
    assert.match(await scope.textContent(),/Default, mandatory: Kitchens must not adjoin Bathrooms/);
    for(const name of ['ai-optimization','ai-adjacency','ai-advanced'])
      assert.equal(await scope.locator(`details.${name}`).getAttribute('open'),null,'Optional controls were expanded initially.');
    assert.equal(await scope.getByRole('checkbox',{name:'Outer-wall rooms',exact:true}).count(),0);
    await scope.locator('details.ai-optimization > summary').click();
    const objectives=scope.getByRole('group',{name:'Additional optimization objectives',exact:true});
    assert.equal(await objectives.getByRole('checkbox',{name:'Light — unavailable',exact:true}).isEnabled(),false);
    assert.equal(await objectives.getByRole('checkbox',{name:'Energy — unavailable',exact:true}).isEnabled(),false);
    await objectives.getByRole('checkbox',{name:'Vastu',exact:true}).check();
    await scope.locator('details.ai-optimization > summary').click();
    await scope.locator('details.ai-optimization > summary').click();
    assert.equal(await objectives.getByRole('checkbox',{name:'Vastu',exact:true}).isChecked(),true,'Collapsing reset an objective.');
    assert.equal(await objectives.getByRole('checkbox',{name:'Usable room area',exact:true}).isChecked(),true);
    assert.match(await objectives.innerText(),/not distance to the building centre/);
    await scope.locator('details.ai-adjacency > summary').click();
    assert.equal(await scope.getByLabel('Adjacency 1 from room type',{exact:true}).inputValue(),'kitchen');
    assert.equal(await scope.getByLabel('Adjacency 2 from room type',{exact:true}).inputValue(),'pooja');
    await scope.getByLabel('Kitchens',{exact:true}).fill('0');
    await scope.getByRole('button',{name:'Add adjacency constraint',exact:true}).click();
    const diningOption=scope.getByLabel('Adjacency 3 from room type',{exact:true}).locator('option[value="dining"]');
    assert.equal(await diningOption.evaluate(option=>option.disabled),true);
    assert.match(await diningOption.textContent(),/count 0; increase above/);
    await scope.getByLabel('Dining',{exact:true}).fill('1');
    await page.waitForFunction(()=>document.querySelector('[aria-label="Adjacency 3 from room type"] option[value="dining"]')?.disabled===false);
    assert.equal(await diningOption.evaluate(option=>option.disabled),false);
    await scope.getByLabel('Dining',{exact:true}).fill('0');
    assert.notEqual(await scope.getByLabel('Adjacency 3 from room type',{exact:true}).inputValue(),'kitchen',
      'Adding an optional constraint selected a zero-count kitchen.');
    await scope.getByRole('button',{name:'Remove adjacency 3',exact:true}).click();
    await scope.getByLabel('Kitchens',{exact:true}).fill('1');
    await scope.getByRole('button',{name:'Add adjacency constraint',exact:true}).click();
    await scope.getByRole('button',{name:'Add adjacency constraint',exact:true}).click();
    const preflightBefore=await page.evaluate(()=>aiPlanner.exportProject());
    await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
    assert.match(await scope.getByRole('alert').innerText(),/duplicate|conflicting/);
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),preflightBefore);
    await scope.getByRole('button',{name:'Remove adjacency 4',exact:true}).click();
    await scope.getByLabel('Kitchens',{exact:true}).fill('0');
    assert.match(await scope.getByRole('note').first().innerText(),/Inactive for this campaign/);
    const inactiveBrief=await page.evaluate(async()=>{
      const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
      const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner),brief=owner.describe();
      return owner.solverRequest({...brief,counts:{...brief.counts,kitchen:0},seed:1,
        allowRotation:true,requireAccess:true,adjacency:[{fromType:'kitchen',toType:'living',relation:'required'}]},
        'inactive-rule-test',4);
    });
    assert.deepEqual(inactiveBrief.adjacency,[]);
    assert(inactiveBrief.rooms.some(room=>room.type==='bedroom'),'An unconstrained room type was omitted.');
    await scope.getByLabel('Kitchens',{exact:true}).fill('1');
    assert.equal(await advanced.getAttribute('open'),null);
    await advanced.getByText('Advanced constraints and search',{exact:true}).click();
    if(!cpsat)await scope.getByLabel('Plan generation engine',{exact:true}).selectOption('browser');
    else assert.equal(await scope.getByLabel('Plan generation engine',{exact:true}).inputValue(),'cpsat');
    const width=scope.getByLabel('Minimum width (ft)',{exact:true}).nth(2);
    const originalWidth=Number(await width.inputValue());
    const originalLivingWidth=Number(await scope.getByLabel('Minimum width (ft)',{exact:true}).first().inputValue());
    assert(Math.abs(originalWidth-Number(await page.evaluate(()=>aiPlanner.getProject().legacy.context.cfg.bed.minW))/.3048)<1e-8);
    await width.fill(String(originalWidth));
    await advanced.getByText('Advanced constraints and search',{exact:true}).click();
    const before=await page.evaluate(()=>aiPlanner.exportProject());
    if(cpsat){
      const rejected=await page.evaluate(async()=>{
        const runtime=await import('/src/platform/design-runtime.ts');
        const owner=(await runtime.loadDesignRuntime()).Design.getAIPlans(aiPlanner);
        const input={...owner.describe(),seed:1,allowRotation:true,requireAccess:true};
        const brief=owner.solverRequest(input,'synthetic-malformed-output',4);
        const placements=brief.rooms.map(room=>({id:room.id,rotated:false,
          carpet:{x:brief.core.x+.0635,y:brief.core.y+.0635,w:room.range.minW,h:room.range.minD}}));
        const bad=owner.acceptSolved(input,{placements});
        let duplicateRefused=false;
        try{owner.acceptSolved(input,{placements:placements.map(()=>placements[0])})}catch{duplicateRefused=true}
        return {bad,duplicateRefused};
      });
      assert.equal(rejected.bad.candidate,null);
      assert(rejected.bad.failures.some(message=>message.includes('overlap')));
      assert.equal(rejected.duplicateRefused,true);
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before);
    }
    const pending=await page.evaluate(()=>{
      const input=document.querySelector('#bedMinW');window.aiDraftOriginal=input.value;
      input.value=String(Number(input.value)+1);input.dispatchEvent(new Event('input',{bubbles:true}));
      return HomePlannerDrafts.hasPending(aiPlanner);
    });
    assert.equal(pending,true,'Fixture did not establish a real numeric Design draft.');
    await scope.getByLabel('Living',{exact:true}).fill('1');
    await scope.getByLabel('Bedrooms',{exact:true}).fill('2');
    await scope.getByLabel('Bathrooms',{exact:true}).fill('2');
    await scope.getByLabel('Pooja rooms',{exact:true}).fill('0');
    if(!expanded){
      await scope.getByLabel('Lifts',{exact:true}).fill('0');
      await scope.getByLabel('Staircases',{exact:true}).fill('0');
    }
    if(expanded){
      await scope.getByLabel('Dining',{exact:true}).fill('1');
      await scope.getByLabel('Lifts',{exact:true}).fill('1');
      await scope.getByLabel('Staircases',{exact:true}).fill('1');
      assert.equal(await scope.getByLabel('Staircase placement',{exact:true}).inputValue(),'external');
      const serviceRequest=await page.evaluate(async()=>{
        const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
        const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner),brief=owner.describe();
        const counts=Object.fromEntries(Object.keys(brief.counts).map(type=>[type,0]));
        counts.living=1;counts.lift=1;counts.staircase=1;
        const input={...brief,counts,seed:1,requireAccess:true,allowRotation:true,stairPlacement:'external',objectives:[]};
        const request=owner.solverRequest(input,'dedicated-services',4);
        return {types:request.rooms.map(room=>room.type),passage:request.passageWidthM,stairPlacement:request.stairPlacement};
      });
      assert.deepEqual(serviceRequest.types,['living','lift','staircase'],'Dedicated services were omitted from CP-SAT request.');
      assert.equal(serviceRequest.passage,.9144);
      assert.equal(serviceRequest.stairPlacement,'external');
    }
    if(!cpsat){
      if(!compact&&!bands){
        await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('.ai-plans fieldset[disabled]')&&
          document.querySelector('.ai-plans [role="status"]')?.textContent.includes('ranked by sampled Pareto'),null,{timeout:30000});
        assert.equal(await scope.locator('.ai-options').count(),0,'Pinned non-SE browser samples escaped strict corner acceptance.');
        assert.match(await scope.textContent(),/Vastu requires the geographic southeast corner/);
        assert.match(await scope.getByRole('status').innerText(),/does not prove infeasibility/);
        assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before);
      }
      await objectives.getByRole('checkbox',{name:'Vastu',exact:true}).uncheck();
    }
    await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.ai-plans fieldset[disabled]')&&
      (document.querySelector('.ai-options')||document.querySelector('.ai-plans [role="alert"]')||
      document.querySelector('.ai-plans [role="status"]')?.textContent.includes('ranked by sampled Pareto')),null,{timeout:30000})
      .catch(async error=>{throw new Error(`${error.message}\n${await page.locator('body').textContent()}\n${errors.join('\n')}`)});
    const options=scope.getByRole('group',{name:'Separate AI plan options',exact:true});
    if(compact&&!cpsat){
      assert.equal(await options.count(),0,'Compact fixture no longer exercises the bounded straight-spine no-result case.');
      assert.match(await scope.getByRole('status').innerText(),/None found within this budget; this does not prove infeasibility/);
      assert.match(await scope.textContent(),/No reserved front-to-rear internal passage|bathroom requires a physical outer wall/);
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before);
      assert.deepEqual(errors,[]);
      console.log('Compact browser fixture: no valid option within the bounded passage/access search; no infeasibility claim, relaxation or project mutation.');
      return;
    }
    assert(await options.count(),`No candidates:\n${await scope.textContent()}\n${errors.join('\n')}`);
    assert.equal(await options.locator('article').count(),compact?await options.locator('article').count():3,'Controlled feasible campaign did not return three distinct options.');
    if(compact){
      assert(await options.locator('article').count()>=1,'Compact 30x40 CP-SAT fixture returned no options.');
      assert.match(await options.textContent(),/Direct Living frontage entry/);
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before,'Compact fixture mutated Design.');
      assert.deepEqual(errors,[]);
      console.log('Compact 30-by-40-foot CP-SAT fixture: direct Living entry found valid connected options without relaxing exterior bathrooms or strict SE kitchen.');
      return;
    }
    assert.match(await options.textContent(),/ft² room area/);
    assert.match(await options.textContent(),/ft exterior-wall exposure/);
    if(cpsat){
      assert.match(await options.textContent(),/Vastu direction penalty/);
      assert.match(await options.textContent(),/kitchen geographic southeast planning-core corner enforced/);
    }
    assert.match(await options.textContent(),/Geographic directions: top/);
    assert.match(await options.textContent(),/Direct Living frontage entry|open front-edge corridor|connected internal passage/);
    assert(await options.locator('svg line.ai-door-line').count()>0,'Preview omitted actual door spans.');
    assert.match(await options.textContent(),/Required adjacency: kitchen -> living/);
    assert.match(await options.textContent(),/Forbidden adjacency: kitchen -> bathroom/);
    if(cpsat&&!expanded){
      const checked=await page.evaluate(async solutions=>{
        const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
        const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner),brief=owner.describe();
        const input={...brief,counts:{...brief.counts,living:1,bedroom:2},seed:1,
          allowRotation:true,requireAccess:true,fillCore:true,objectives:['vastu'],adjacency:[
            {fromType:'kitchen',toType:'living',relation:'required'}]};
        const acceptedSolutions=solutions.map(solution=>({solution,result:owner.acceptSolved(input,solution)}));
        const accepted=acceptedSolutions.find(item=>item.result.candidate);
        if(!accepted)return {candidate:null,failures:acceptedSolutions.flatMap(item=>item.result.failures)};
        const candidate=accepted.result.candidate;
        const request=owner.solverRequest(input,'strict-kitchen-corner',4);
        const kitchenId=request.rooms.find(room=>room.type==='kitchen').id;
        const moved=structuredClone(accepted.solution);
        const kitchen=moved.placements.find(room=>room.id===kitchenId);
        kitchen.carpet.x=brief.core.x+brief.core.w/2-kitchen.carpet.w/2;
        kitchen.carpet.y=brief.core.y+brief.core.h/2-kitchen.carpet.h/2;
        const rejected=owner.acceptSolved(input,moved);
        return {candidate,failures:accepted.result.failures,rejected,wall:request.internalWallM};
      },solverResults[0].candidates);
      assert(checked.candidate,`Strict solver result was independently rejected: ${checked.failures.join('; ')}`);
      assert.equal(checked.candidate.corridorRole,'none','Direct Living entry should not force an unnecessary middle corridor.');
      const candidate=checked.candidate,kitchen=candidate.rooms.find(room=>room.type==='kitchen'),r=kitchen.rect;
      const gaps={N:r.y-checked.wall/2-candidate.core.y,W:r.x-checked.wall/2-candidate.core.x,
        S:candidate.core.y+candidate.core.h-r.y-r.h-checked.wall/2,
        E:candidate.core.x+candidate.core.w-r.x-r.w-checked.wall/2};
      for(const [local,global] of Object.entries(candidate.directions))
        if(['S','E'].includes(global))assert(Math.abs(gaps[local])<=.00011,'Kitchen did not meet geographic SE core corner.');
      assert.equal(checked.rejected.candidate,null);
      assert(checked.rejected.failures.some(message=>message.includes('Vastu requires the geographic southeast corner')));
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before);
      const independentlyRejected=await page.evaluate(async solution=>{
        const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
        const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner);
        const brief=owner.describe();
        return owner.acceptSolved({...brief,counts:{...brief.counts,living:1,bedroom:2},seed:1,
          allowRotation:true,requireAccess:true,fillCore:true,objectives:['vastu'],adjacency:[
            {fromType:'kitchen',toType:'living',relation:'forbidden'}]},solution);
      },solverResults[0].candidates[0]);
      assert.equal(independentlyRejected.candidate,null);
      assert(independentlyRejected.failures.some(message=>message.includes('forbidden adjacency')));
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before);
    }
    assert(!/\bm²\b|\(m\)|\d m[,.; ]/.test(await scope.textContent()),'AI measurements still show metres.');
    await advanced.getByText('Advanced constraints and search',{exact:true}).click();
    assert.equal(Number(await width.inputValue()),originalWidth,'Generation changed the feet input to solver metres.');
    await advanced.getByText('Advanced constraints and search',{exact:true}).click();
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before,'Generation mutated Design.');
    await scope.getByRole('button',{name:'Select option 1',exact:true}).click();
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before,'Selection mutated Design.');
    const use=scope.getByRole('button',{name:'Use plan',exact:true});
    assert.equal(await use.isEnabled(),false);
    await page.evaluate(()=>aiVisible(false));
    await page.evaluate(()=>aiVisible(true));
    assert.equal(await scope.getByRole('button',{name:'Select option 1',exact:true}).getAttribute('aria-pressed'),'true');
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'AI plans overflow mobile.');
    await scope.getByLabel('I confirm replacing the active floor with the selected option',{exact:true}).check();
    await use.click();
    assert.match(await scope.getByRole('alert').innerText(),/pending Design drafts/);
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),before,'Blocked adoption mutated Design.');
    assert.equal(await page.evaluate(()=>document.querySelector('#bedMinW').value),String(Number(await page.evaluate(()=>aiDraftOriginal))+1));
    await page.evaluate(()=>document.querySelector('#roomProgrammeDrafts').homePlannerRoomInputs.discard());
    await use.click();
    assert.equal(await scope.getByRole('alert').count(),0,await scope.innerText());
    const adopted=await page.evaluate(()=>JSON.parse(aiPlanner.exportProject())),original=JSON.parse(before);
    assert.equal(adopted.id,original.id);
    assert.equal(adopted.activeFloorId,original.activeFloorId);
    assert.equal(adopted.revision,original.revision+1,'Adoption was not one transaction.');
    assert.deepEqual(adopted.floors.filter(f=>f.id!==adopted.activeFloorId),original.floors.filter(f=>f.id!==original.activeFloorId));
    assert.notDeepEqual(adopted.legacy.context.plan,original.legacy.context.plan);
    if(expanded){
      const physical=await page.evaluate(()=>{
        const scene=aiPlanner.getScene(),project=aiPlanner.getProject(),regions=HomePlannerRegions;
        const plan=project.legacy.context.plan,wall=project.legacy.context.cfg.walls.internal;
        const corridor=scene.rooms.find(room=>room.type==='corridor');
        const services=scene.rooms.filter(room=>room.reservesSpace);
        const hosts=scene.rooms.filter(room=>!room.reservesSpace&&!room.derivedSpace&&room.type!=='corridor');
        const stairs=plan.placed.filter(item=>item.req.type==='staircase').map(item=>HomePlannerCorridors.connection(item,plan.placed,wall));
        const doors=scene.openings.filter(opening=>['hinged','sliding','passage'].includes(opening.kind));
        const allowedDoor=room=>{
          const req=plan.placed.find(item=>item.req.id===room.sourceId)?.req;
          if(room.type==='staircase'||(room.type==='lift'&&room.liftEnclosure==='open'))return true;
          const targets=scene.rooms.filter(other=>req.accessMode==='ensuite'?other.sourceId===req.bedroomId:
            room.type==='living'?other.id===corridor.id:other.id===corridor.id||other.type==='living'||other.type==='dining');
          return targets.some(other=>doors.some(door=>door.roomId===room.id&&door.targetRoomId===other.id||
            door.targetRoomId===room.id&&door.roomId===other.id));
        };
        const liftRoom=scene.rooms.find(room=>room.type==='lift');
        return {
          counts:Object.fromEntries(['living','dining','bedroom','kitchen','bathroom','lift','staircase'].map(type=>
            [type,scene.rooms.filter(room=>room.type===type&&!room.derivedSpace).length])),
          serviceCount:services.length,
          liftOpen:liftRoom?.liftEnclosure==='open',
          liftWalls:scene.walls.filter(w=>w.id.includes('room:lift-1:')).length,
          exteriorBathrooms:scene.rooms.filter(room=>room.type==='bathroom').every(room=>scene.walls.some(wall=>wall.exterior&&wall.roomIds.includes(room.id))),
          doorsValid:scene.rooms.filter(room=>!room.derivedSpace&&room.type!=='corridor').every(allowedDoor),
          stairsValid:stairs.every(connection=>connection&&regions.area(regions.subtractRectangle(connection.approach,corridor.usableRegions??[corridor.rect]))<1e-7),
          corridorDepth:corridor.rect.h,
          corridorControl:Number(project.legacy.controls.corridorD.value)*.3048,
          reserved:hosts.reduce((sum,room)=>sum+(room.reservedAreaM2??0),0),
          areaError:hosts.reduce((sum,room)=>sum+Math.abs((room.grossAreaM2??regions.area([room.rect]))-
            regions.area(room.usableRegions??[room.rect])-(room.reservedAreaM2??0)),0),
          conflicts:services.some((service,index)=>services.slice(index+1).some(other=>regions.intersection(service.reservationFootprint,other.reservationFootprint))||
            (corridor.usableRegions??[corridor.rect]).some(clear=>regions.intersection(service.reservationFootprint,clear))),
          unresolved:scene.unresolvedOpenings,
          errors:scene.diagnostics.filter(item=>item.level==='error'),
          roundTrip:JSON.stringify(HomePlannerModel.buildScene(project.legacy.context,HomePlannerModel.parseProject(JSON.stringify(project))))===JSON.stringify(scene)
        };
      });
      assert.deepEqual(physical.counts,{living:1,dining:1,bedroom:2,kitchen:1,bathroom:2,lift:1,staircase:1});
      assert.equal(physical.serviceCount,2,'Expected 2 compiled service reservations (staircase + open lift).');
      assert.equal(physical.liftOpen,true,'AI lift should use open (non-enclosed) frame.');
      assert.equal(physical.liftWalls,0,'Open lift should not generate freestanding enclosing walls.');
      assert.equal(physical.exteriorBathrooms,true);
      assert.equal(physical.doorsValid,true);
      assert.equal(physical.stairsValid,true);
      assert(Math.abs(physical.corridorDepth-.9144)<1e-7,'Open front-edge corridor depth should match 3 ft.');
      assert(Math.abs(physical.corridorControl-physical.corridorDepth)<1e-7);
      assert.equal(physical.reserved,0,'Staircase or lift carved into an ordinary room instead of using dedicated space.');
      assert(physical.areaError<1e-7,'Host gross/net/reserved area identity failed.');
      assert.equal(physical.conflicts,false,'Service footprint conflicts with another reservation or passage.');
      assert.deepEqual(physical.unresolved,[]);
      assert.deepEqual(physical.errors,[]);
      assert.equal(physical.roundTrip,true,'Saved candidate did not round-trip to the same physical scene.');
      const unfit=await page.evaluate(async solution=>{
        const {loadDesignRuntime}=await import('/src/platform/design-runtime.ts');
        const owner=(await loadDesignRuntime()).Design.getAIPlans(aiPlanner),brief=owner.describe();
        const before=aiPlanner.exportProject();
        const result=owner.acceptSolved({...brief,seed:1,requireAccess:true,allowRotation:true,fillCore:true,
          objectives:['vastu'],ranges:{...brief.ranges,lift:{minW:30.48,minD:30.48,maxW:30.48,maxD:30.48}}},solution);
        return {result,unchanged:before===aiPlanner.exportProject()};
      },solverResults[0].candidates[0]);
      assert.equal(unfit.result.candidate,null);
      assert(unfit.result.failures.length>0);
      assert.equal(unfit.unchanged,true,'An unfit requested lift changed the current project.');
    }
    if(bands){
      const entry=await page.evaluate(()=>{
        const scene=aiPlanner.getScene();
        return scene.openings.find(opening=>['hinged','sliding','passage'].includes(opening.kind)&&
          scene.walls.some(wall=>wall.id===opening.wallId&&wall.exterior)&&
          scene.rooms.some(room=>room.id===opening.roomId&&['living','kitchen','pooja','passage','corridor'].includes(room.type)));
      });
      assert(entry,'Fixed frontage band did not receive an actual modeled entry aperture.');
    }
    assert.equal(await page.evaluate(()=>aiPlanner.undo()),true);
    const restored=await page.evaluate(()=>JSON.parse(aiPlanner.exportProject()));
    assert.deepEqual(restored.legacy,original.legacy,'Undo did not restore exact original authored floor.');
    assert.equal(await use.isEnabled(),false,'Stale proposal remained applicable after Undo.');
    assert.equal(await page.evaluate(()=>aiPlanner.redo()),true);
    assert.deepEqual((await page.evaluate(()=>JSON.parse(aiPlanner.exportProject()))).legacy,adopted.legacy);
    await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
    await page.evaluate(()=>[...document.querySelectorAll('.ai-plans button')].find(button=>button.textContent==='Cancel generation')?.click());
    await page.waitForTimeout(100);
    if(cpsat)await Promise.all(solves);
    assert.equal(await scope.locator('.ai-options').count(),0,'Cancelled campaign attached results late.');
    assert.match(await scope.getByRole('status').innerText(),/cancelled/);
    const unchanged=await page.evaluate(()=>aiPlanner.exportProject());
    await advanced.getByText('Advanced constraints and search',{exact:true}).click();
    await scope.getByLabel('Minimum width (ft)',{exact:true}).first().fill('100');
    await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
    await page.waitForFunction(cpsat=>cpsat
      ? document.querySelector('.ai-plans [role="alert"]')?.textContent.includes('fixed planning core')
      : document.querySelector('.ai-plans [role="status"]')?.textContent.includes('exceed the fixed planning area'),cpsat);
    assert.equal(await scope.locator('.ai-options').count(),0);
    if(!cpsat)assert.match(await scope.getByRole('status').innerText(),/1\/64 attempts/);
    assert.match(await scope.textContent(),/ft².*fixed planning core/);
    if(!cpsat)assert.equal(await scope.getByText('Rejected attempts and constraint explanations',{exact:true}).locator('..').getAttribute('open'),'');
    assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),unchanged,'A minimum-area rejection changed Design.');
    if(cpsat){
      await scope.getByLabel('Minimum width (ft)',{exact:true}).first().fill(String(originalLivingWidth));
      legacySchema=true;
      await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.ai-plans [role="alert"]')?.textContent.includes('older AI request schema'));
      assert.match(await scope.getByRole('alert').innerText(),/passage\/Dining fields/);
      assert.equal(await scope.locator('.ai-options').count(),0);
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),unchanged,'Schema refusal changed Design.');
      legacySchema=false;missingRoute=true;
      await scope.getByRole('button',{name:'Generate plans',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.ai-plans [role="alert"]')?.textContent.includes('no CP-SAT route'));
      assert.match(await scope.getByRole('alert').innerText(),/No browser fallback was run/);
      assert.equal(await scope.locator('.ai-options').count(),0);
      assert.equal(await page.evaluate(()=>aiPlanner.exportProject()),unchanged,'Unavailable CP-SAT changed Design.');
    }
    if(!cpsat)assert.deepEqual(requests,[]);
    else assert(requests.length>0,'CP-SAT API was never called.');
    assert.deepEqual(errors,[]);
    console.log(`Native AI plans ${cpsat?'real local CP-SAT':'browser search'} (${expanded?'Dining + lift + staircase':compact?'compact 30-by-40-foot site':bands?'fixed frontage/rear bands':'default site'}): three connected options, actual entry hosts, explicit area failure, feet inputs/results, detached generation/selection, retained navigation, mobile, explicit active-floor adoption, exact Undo/Redo and no project API writes pass.`);
  }finally{await context.unrouteAll({behavior:'wait'});await context.close();await browser.close();}
}
const run=process.env.HOMEPLANNER_AI_BANDS_ONLY
  ? main({bands:true})
  : expanded ? main()
  : main().then(()=>main({compact:true})).then(()=>main({bands:true}));
run.catch(error=>{console.error(error);process.exitCode=1});
