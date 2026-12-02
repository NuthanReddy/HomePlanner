'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE||'playwright');
async function main(){
  const browser=await chromium.launch({channel:'msedge'});
  const context=await browser.newContext({viewport:{width:1366,height:900}});
  await context.routeWebSocket('**/*',socket=>socket.close());
  let reloads=0,version=1,undone=false;
  const site={width:10,depth:12,units:'m',facing:'N',roads:{N:12,E:null,S:null,W:null},
    road_units:{N:'m',E:'m',S:'m',W:'m'},category:'B',use:'res',height_m:9,floor_height_m:3,floors:3,
    stilt:false,tdr:false,compounding:false,custom_setbacks:false,setback_front_m:null,setback_rear_m:null,
    setback_left_m:null,setback_right_m:null,split_edge:null,split_fraction:null,latitude:null,longitude:null,
    time_zone:null,location_source:'unknown',location_accuracy_m:null,weather_source:'location',obstacles:[]};
  const costs={land_inr_m2:null,construction_inr_m2:null,stilt_inr_m2:null,land_sro_inr_m2:null,
    registration_percent:null,gst_percent:null,estimate_scope:'partial',flat_sro_inr_m2:null,
    lrs_mode:null,lrs_rebate:null,brs_mode:null,brs_violated_m2:null,stilt_rate_mode:'explicit'};
  const requests=[];
  await context.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    requests.push({path,method:route.request().method()});
    let body,status=200;
    if(path.endsWith('/auth/session'))body={user_id:'fixture',csrf_token:'fixture'};
    else if(path==='/api/v1/projects')body={items:[{id:'fixture',name:'Site Fixture',version:1,created_at:1700000000,updated_at:1700000000}]};
    else if(path.endsWith('/design'))body={project_id:'fixture',version:0,document:null};
    else if(path.endsWith('/workspace/commands')){
      const command=route.request().postDataJSON();
      assert.equal(command.expected_version,version);
      assert(['undo','redo','site'].includes(command.action));
      if(command.action==='site'){
        assert(Math.abs(command.value.latitude-17.342722222222222)<1e-12);
        assert(Math.abs(command.value.longitude-78.63641666666666)<1e-12);
        assert.equal(command.value.location_source,'manual');
        Object.assign(site,command.value,{time_zone:'Asia/Kolkata'});
      }
      assert.equal(route.request().headers()['x-csrf-token'],'fixture');
      undone=command.action==='undo';version++;
      body={project_id:'fixture',version,can_undo:!undone,can_redo:undone,
        document:{schema_version:1,site,costs,materials:await materials}};
    }
    else if(path.endsWith('/workspace')){
      reloads++;
      // Obtain the current materials schema from the page's local module below.
      body={project_id:'fixture',version,can_undo:!undone,can_redo:undone,
        document:{schema_version:1,site,costs,materials:await materials}};
    }else if(path.endsWith('/evaluation'))body={project_id:'fixture',version,
      feasibility:{status:'computed',messages:[],gross_area_m2:120,net_area_m2:120,built_up_m2:180,
        usable_m2:60,floors:3,effective_road_m:12},
      costs:{status:'prerequisites',messages:[]},utilization:{status:'prerequisites',messages:[]}};
    else if(path.endsWith('/site/options'))body={time_zones:[],time_zone_labels:{},sources:[]};
    else if(path.endsWith('/plot-options'))body={heights:[9],max_floors:3,message:''};
    else {status=404;body={detail:'Not part of fixture'};}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
  let resolveMaterials;
  const materials=new Promise(resolve=>{resolveMaterials=resolve;});
  try{
    const page=await context.newPage();
    await page.goto(`${process.env.HOMEPLANNER_BROWSER_ORIGIN||'http://127.0.0.1:5173'}/platform.html`);
    resolveMaterials(await page.evaluate(async()=> (await import('/src/platform/materials-api.ts')).emptyMaterials()));
    await page.getByRole('button',{name:/Site Fixture Last saved/}).click();
    await page.getByRole('heading',{name:'Buildable Area',exact:true}).waitFor().catch(async error=>{
      throw new Error(`${error.message}\n${await page.locator('body').innerText()}\n${JSON.stringify(requests)}`);
    });
    const nav=page.getByRole('navigation',{name:'Site sections'});
    assert.equal(await nav.getByRole('button',{name:'Plot',exact:true}).count(),1);
    const top=await nav.boundingBox(),main=await page.locator('.project-workspace').boundingBox();
    assert.ok(top.y-main.y<8,'Site tabs must lead the content');
    const headingBox=await page.getByRole('heading',{name:'Site',exact:true}).boundingBox();
    assert.ok(headingBox.width<=1,'Site heading must not consume visible space');
    assert.equal(await page.getByRole('button',{name:'Undo Site workspace change',exact:true}).isVisible(),true);
    assert.equal(await page.locator('details').filter({hasText:'Site History & Reload'}).count(),0);
    await page.getByRole('button',{name:'Undo Site workspace change'}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Site workspace history"] .workspace-action-status')?.title.includes('revision 2'));
    assert(await page.getByRole('button',{name:'Undo Site workspace change'}).isDisabled());
    await page.getByRole('button',{name:'Redo Site workspace change'}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Site workspace history"] .workspace-action-status')?.title.includes('revision 3'));
    const latitude=page.getByRole('textbox',{name:'Latitude (degrees)',exact:true});
    const longitude=page.getByRole('textbox',{name:'Longitude (degrees)',exact:true});
    const beforePaste=requests.filter(r=>r.path.endsWith('/workspace/commands')).length;
    await latitude.evaluate(node=>{
      const data=new DataTransfer();data.setData('text','17°20\'33.8"N 78°38\'11.1"E');
      node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    assert.equal(await latitude.inputValue(),'17°20\'33.8"N');
    assert.equal(await longitude.inputValue(),'78°38\'11.1"E');
    assert.equal(requests.filter(r=>r.path.endsWith('/workspace/commands')).length,beforePaste,'DMS paste applied without confirmation.');
    await latitude.fill('17°60\'0"N');
    await page.getByRole('button',{name:'Apply plot inputs',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'minutes and seconds must be below 60'}).waitFor();
    assert.equal(requests.filter(r=>r.path.endsWith('/workspace/commands')).length,beforePaste);
    await latitude.fill('17°20\'33.8"N');
    await page.getByRole('button',{name:'Apply plot inputs',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Site workspace history"] .workspace-action-status')?.title.includes('revision 4'));
    assert(Math.abs(Number(await latitude.inputValue())-17.342722222222222)<1e-12);
    assert(Math.abs(Number(await longitude.inputValue())-78.63641666666666)<1e-12);
    await nav.getByRole('button',{name:'Environment',exact:true}).click();
    await page.setViewportSize({width:1920,height:900});
    const weatherLayout=await page.locator('.environment-weather').evaluate(node=>{
      const surroundings=document.querySelector('.surroundings').getBoundingClientRect();
      const bounds=node.getBoundingClientRect();
      const settings=node.querySelector('fieldset').getBoundingClientRect();
      const select=node.querySelector('select').getBoundingClientRect();
      return {below:bounds.top>=surroundings.bottom,height:bounds.height,settingsHeight:settings.height,selectWidth:select.width};
    });
    assert(weatherLayout.below,'Weather settings must follow Nearby Buildings & Trees.');
    assert(weatherLayout.height<250,`Weather controls waste vertical space: ${weatherLayout.height}px`);
    assert(weatherLayout.settingsHeight<130,`Weather settings failed to form a compact row: ${weatherLayout.settingsHeight}px`);
    assert(weatherLayout.selectWidth<=320,'Weather source stretched across the wide workspace.');
    const notes=page.locator('.environment-notes');
    assert(await notes.count()>=1);
    assert.equal(await notes.first().getAttribute('open'),null);
    assert.equal(await notes.last().getAttribute('open'),null);
    assert.ok(await page.getByRole('button',{name:/Fetch weather/}).isVisible());
    await page.getByRole('combobox',{name:'Weather source',exact:true}).selectOption('manual');
    assert(await page.getByRole('button',{name:'Undo Site workspace change'}).isDisabled(),'Drafts must still gate history.');
    assert(await page.getByRole('button',{name:'Redo Site workspace change'}).isDisabled());
    const beforeReload=reloads;
    await page.getByRole('button',{name:'Reload server; keep drafts'}).click();
    await page.waitForFunction(()=>document.querySelector('[aria-label="Site workspace history"] .workspace-action-status')?.title.includes('Server reloaded.'));
    assert.equal(reloads,beforeReload+1);
    assert.equal(await page.getByRole('combobox',{name:'Weather source',exact:true}).inputValue(),'manual','Reload must retain unapplied fields.');
    await page.getByRole('button',{name:'Discard unapplied drafts',exact:true}).click();
    assert.equal(await page.getByRole('combobox',{name:'Weather source',exact:true}).inputValue(),'location');
    if(process.env.HOMEPLANNER_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR,'workspace-actions-desktop.png')});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    await nav.getByRole('button',{name:'Plot',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    assert.ok(requests.every(r=>r.method==='GET'||r.path.endsWith('/plot-options')||r.path.endsWith('/workspace/commands')),'Presentation must not save or run studies');
    assert.equal(requests.filter(r=>r.path.endsWith('/workspace/commands')).length,3);
    const header=page.locator('.project-header');
    await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));
    assert((await header.boundingBox()).y>=0,'Quick actions must remain visible when scrolling.');
    assert.equal(await header.getByRole('button',{name:'Reload server; keep drafts'}).count(),0);
    assert(await page.locator('.site-workspace-tools').getByRole('button',{name:'Reload server; keep drafts'}).isVisible());
    if(process.env.HOMEPLANNER_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.HOMEPLANNER_SCREENSHOT_DIR,'workspace-actions-mobile.png')});
    await page.getByRole('navigation',{name:'Project workspaces'}).getByRole('button',{name:'Design',exact:true}).click();
    await page.getByRole('navigation',{name:'Design sections'}).getByRole('button',{name:'AI Plans',exact:true}).click();
    for(const viewport of [{width:1920,height:1080},{width:1366,height:900},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      await page.evaluate(()=>scrollTo(0,0));
      const gap=await page.evaluate(()=>{
        const header=document.querySelector('.project-header').getBoundingClientRect();
        const next=document.querySelector(innerWidth<=640?'.project-nav':'.project-workspace').getBoundingClientRect();
        return next.top-header.bottom;
      });
      assert(gap>=-1&&gap<=1,`AI workspace leaves ${gap}px of empty space below the header at ${viewport.width}px.`);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'AI workspace overflows.');
    }
    console.log('Site tab order, visible icon history/save controls, reload, sticky header and mobile width passed.');
  }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
