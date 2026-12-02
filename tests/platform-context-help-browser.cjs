'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  await context.routeWebSocket(/.*/, () => {});
  await context.route('**/api/v1/**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ heights: [7,10], max_floors: 3, message: 'Explicit input fixture' }),
  }));
  await context.route('**/src/platform-main.tsx*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `import '/src/platform/platform.css';
      import {installContextHelp} from '/src/platform/context-help.ts';
      window.disposeHelp=installContextHelp(document.getElementById('root'));`,
  }));
  try {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5182';
    await page.goto(`${origin}/platform.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(()=>typeof window.disposeHelp==='function');
    await page.evaluate(async () => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { PlotInputs } = await import('/src/platform/PlotInputs.tsx');
      const { useState } = React;
      window.authoredChanges = 0;
      window.fieldClicks = 0;
      function Fixture() {
        const [value, setValue] = useState({
          width:'40',depth:'60',units:'ft',facing:'E',category:'B',use:'res',
          height_m:'7',floor_height_m:'3',floors:'2',roadE:'10',roadUnitE:'m',latitude:'17',longitude:'78',
        });
        const [disabled, setDisabled] = useState(false);
        window.setBusyFixture = setDisabled;
        return React.createElement('main', { style:{maxWidth:900,margin:'auto',padding:16} },
          React.createElement('nav', {className:'local-tabs','aria-label':'Site sections'},
            ['Plot','Environment','Regulatory Sources'].map(title => React.createElement('button', {
              key:title,onClick:()=>{window.authoredChanges++;},'aria-current':title==='Plot'?'page':undefined,
            },title))),
          React.createElement('h1', null, 'HomePlanner'),
          React.createElement('h2', {className:'visually-hidden',tabIndex:-1}, 'Site input fixture'),
          React.createElement(PlotInputs, {
            value, disabled, locating:false,id:'fixture',csrf:'fixture',
            onChange:(key,text)=>setValue(previous=>({...previous,[key]:text})),
            onUnits:()=>{},onDetect:()=>{window.authoredChanges++;},
            onSubmit:event=>{event.preventDefault();window.authoredChanges++;},
          }),
          React.createElement('section', {'aria-label':'Chart output fixture'},
            React.createElement('h3',null,'Test chart'),
            React.createElement('p',null,'This chart shows the supplied fixture geometry, not a measured result.'),
            React.createElement('svg', {'aria-label':'Supplied fixture chart',viewBox:'0 0 100 50',role:'img'},
              React.createElement('rect',{width:100,height:50,fill:'#eef5ff'}))),
          React.createElement('details',null,React.createElement('summary',null,'Scope notes'),
            React.createElement('p',null,'Unknown inputs remain unknown.')),
          React.createElement('section',{'aria-label':'Unheaded fixture panel'},
            React.createElement('p',null,'Read the current state without starting any analysis.')),
          React.createElement('div',{id:'imperative-host'}));
      }
      window.fixtureRoot = DOM.createRoot(document.getElementById('root'));
      window.fixtureRoot.render(React.createElement(Fixture));
    });
    const category = page.locator('legend').filter({hasText:/^Site Category$/});
    await category.waitFor();
    await page.getByRole('heading',{name:'HomePlanner',exact:true}).focus();
    await page.getByRole('tooltip',{name:'About HomePlanner'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button',{name:'Info about HomePlanner',exact:true}).count(),0);
    await page.getByRole('heading',{name:'Site input fixture',exact:true}).focus();
    assert.equal(await page.getByRole('tooltip').count(),0,'Hidden route heading opened incidental help.');
    const note = page.locator('[data-context-help-note]').filter({hasText:'Category B represents'});
    assert.equal(await note.isVisible(), false, 'Category guidance still occupies the input form.');
    await category.focus();
    const dialog = page.getByRole('tooltip', {name:'About Site Category'});
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /Category A requires the local body's notified/);
    assert.match(await dialog.innerText(), /Site category/);
    await page.keyboard.press('Escape');
    assert(await category.evaluate(node=>node===document.activeElement), 'Escape did not return focus.');
    assert.equal(await page.getByRole('button',{name:'Info about Site Category',exact:true}).count(),0);

    const details = page.locator('details').filter({has:page.getByText('Scope notes',{exact:true})});
    await page.getByText('Scope notes',{exact:true}).hover();
    await page.getByRole('tooltip',{name:'About Scope notes'}).waitFor();
    assert.equal(await details.getAttribute('open'), null, 'Info click toggled its disclosure.');
    await page.getByText('Scope notes',{exact:true}).focus();
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Environment',exact:true}).focus();
    await page.getByRole('tooltip',{name:'About Environment'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button',{name:'Info about Environment',exact:true}).count(),0,'Tabs still have redundant icons.');
    assert.equal(await page.evaluate(()=>window.authoredChanges),0,'Info navigated, submitted or started an action.');

    const input = page.getByLabel('East–west dimension (ft)');
    await input.fill('41.25');
    await page.locator('legend').filter({hasText:/^Plot$/}).focus();
    await page.getByRole('tooltip',{name:'About Plot'}).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await input.inputValue(),'41.25','Opening help discarded a form draft.');
    await page.evaluate(()=>window.setBusyFixture(true));
    await page.waitForFunction(()=>document.querySelector('input[type=number]').matches(':disabled'));
    assert(await input.isDisabled());
    await category.hover();
    await page.getByRole('tooltip',{name:'About Site Category'}).waitFor();
    await category.focus();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.setBusyFixture(false));
    await page.waitForFunction(()=>!document.querySelector('input[type=number]').matches(':disabled'));
    await page.getByRole('heading',{name:'Test chart',exact:true}).focus();
    assert.match(await page.getByRole('tooltip',{name:'About Test chart'}).innerText(), /supplied fixture geometry/);
    await page.keyboard.press('Escape');
    const chartTitle=page.getByRole('heading',{name:'Test chart',exact:true});
    await chartTitle.hover({position:{x:24,y:8}});
    await page.getByRole('tooltip',{name:'About Test chart'}).waitFor();
    const titleBox=await chartTitle.boundingBox();
    const tooltipBox=await page.getByRole('tooltip',{name:'About Test chart'}).boundingBox();
    assert(Math.abs(tooltipBox.x-titleBox.x)<=32,
      `Hover help is far from title text: title x=${titleBox.x}, popup x=${tooltipBox.x}.`);
    await chartTitle.focus();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button',{name:'Info about Supplied fixture chart',exact:true}).count(),0,
      'A titled chart duplicated its title help with an icon.');
    await page.getByRole('region',{name:'Unheaded fixture panel',exact:true}).focus();
    await page.getByRole('tooltip',{name:'About Unheaded fixture panel'}).waitFor();
    await page.keyboard.press('Escape');

    await page.evaluate(()=>{
      const host=document.getElementById('imperative-host');
      host.innerHTML='<fieldset><legend>Live input group</legend><label>Length (m)<input value="unapplied fixture"></label><p>Live controls retain their input drafts.</p></fieldset>';
      const input=host.querySelector('input');window.originalControl=input;input.addEventListener('click',()=>window.fieldClicks++);
    });
    await page.waitForFunction(()=>document.querySelector('#imperative-host legend')?.dataset.contextHelpTitle==='true');
    await page.locator('#imperative-host legend').focus();
    assert.equal(await page.evaluate(()=>window.originalControl===document.querySelector('#imperative-host input')),true);
    assert(!(await page.getByRole('tooltip',{name:'About Live input group'}).innerText()).includes('unapplied fixture'),
      'Help exposed the current input value instead of its label.');
    await page.keyboard.press('Escape');
    await page.locator('#imperative-host input').click();
    assert.equal(await page.evaluate(()=>window.fieldClicks),1,'Help detached a control listener.');
    await page.evaluate(()=>{document.querySelector('#imperative-host legend').textContent='Updated input group';});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.locator('#imperative-host legend').focus();
    await page.getByRole('tooltip',{name:'About Updated input group'}).waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(()=>document.getElementById('imperative-host').replaceChildren());
    assert.equal(await page.getByRole('button',{name:'Info about Updated input group',exact:true}).count(),0);

    const screenshotDirectory=process.env.HOMEPLANNER_SCREENSHOT_DIR;
    if(screenshotDirectory)await page.screenshot({path:require('node:path').join(screenshotDirectory,'context-help-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await category.focus();
    const box=await page.getByRole('tooltip',{name:'About Site Category'}).boundingBox();
    assert(box.x>=0&&box.x+box.width<=390,'Help overflows a narrow screen.');
    if(screenshotDirectory)await page.screenshot({path:require('node:path').join(screenshotDirectory,'context-help-mobile.png')});
    await page.mouse.click(2,2);
    await page.waitForFunction(()=>!document.querySelector('[data-context-help=popup]').matches(':popover-open'));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390,'Info controls caused horizontal page overflow.');
    await page.evaluate(()=>window.disposeHelp());
    assert.equal(await page.locator('[data-context-help]').count(),0,'Disposal left helper controls or popover behind.');
    assert.equal(await page.locator('[data-context-help-note]').filter({hasText:'Category B represents'}).isVisible(),true,
      'Disposal left guidance hidden without its info button.');
    assert.deepEqual(errors,[]);
    console.log('Info coverage, moved category guidance, keyboard/tap/outside dismissal, disabled inputs, live controls, draft retention and mobile bounds passed.');
  } finally { await context.close(); await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
