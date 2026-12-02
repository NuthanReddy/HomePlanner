'use strict';
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HOMEPLANNER_PLAYWRIGHT_MODULE || 'playwright');
const origin = process.env.HOMEPLANNER_BROWSER_ORIGIN || 'http://127.0.0.1:5173';

async function main() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/api/v1/**', route => route.fulfill({ status: 401, body: '{}' }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/index.html`);
    await page.waitForFunction(() => window.HomePlanner?.getScene()?.rooms.length);
    const project = await page.evaluate(() => {
      const planner = window.HomePlanner;
      document.getElementById('face').value = 'N'; buildRoadInputs();
      for (const [id, value] of Object.entries({ dunit: '1', pEW: '24', pNS: '24',
        livingCount: '1', bedCount: '1', kitchenCount: '1', bathCount: '1',
        poojaCount: '0', liftCount: '0', stairCount: '0', balconyCount: '1' })) {
        const input = document.getElementById(id);
        if (input.hasAttribute('data-room-setting')) window.HomePlannerRoomInputs.writeCommitted(input, value);
        else input.value = value;
      }
      render();
      const ctx = window.__roomPlanner, c = ctx.g.core, half = INT_WALL / 2;
      roomSaveManualLayout(ctx);
      const saved = roomManualLayouts.get(ctx.signature);
      saved.rooms = {
        'living-1': { x: c.x + half, y: c.y + half, w: 12, h: 6 },
        'bed-1': { x: c.x + half, y: c.y + 6 + 3 * half, w: 6, h: 6 },
        'kitchen-1': { x: c.x + 6 + 3 * half, y: c.y + 6 + 3 * half, w: 6, h: 6 },
        'bath-1': { x: c.x + 12 + 3 * half, y: c.y + half, w: 4, h: 4 },
      };
      saved.preserveRooms = true;
      saved.furniture = {}; saved.furnitureRooms = []; saved.openings = []; saved.wallOpenings = [];
      renderRoomPlanner(window.__last);
      planner.acceptLegacy();
      return JSON.parse(planner.exportProject());
    });
    await page.goto(`${origin}/platform.html`);
    await page.evaluate(async project => {
      const { default: React } = await import('/node_modules/.vite/deps/react.js');
      const { default: DOM } = await import('/node_modules/.vite/deps/react-dom_client.js');
      const { NativeDesign } = await import('/src/platform/NativeDesign.tsx');
      const { loadDesignRuntime } = await import('/src/platform/design-runtime.ts');
      const runtime = await loadDesignRuntime(), layout = runtime.Layout;
      runtime.Layout = { ...layout, mount: (svg, adapter) => {
        const setView = adapter.setView;
        adapter.setView = view => { window.componentView = view; setView(view); };
        return layout.mount(svg, adapter);
      } };
      document.getElementById('root').hidden = true;
      const host = document.createElement('main');
      host.style.cssText = 'padding:16px;max-width:1300px;margin:auto';
      document.body.append(host);
      window.componentCache = { document: project };
      DOM.createRoot(host).render(React.createElement(NativeDesign, {
        cache: window.componentCache, onPlannerChange: planner => { window.componentPlanner = planner; },
      }));
    }, project);
    await page.waitForFunction(() => !!window.componentPlanner);
    const library = page.getByRole('button', { name: 'Rooms & settings', exact: true });
    if (await library.getAttribute('aria-expanded') === 'true') await library.click();
    const results = [];
    for (const kind of ['balcony', 'bed', 'cupboard']) {
      const selected = await page.evaluate(kind => {
        const scene = window.componentPlanner.getScene();
        const item = kind === 'balcony' ? scene.balconies[0] : scene.furniture.find(item => item.type === kind);
        if (!item) throw new Error(`${kind} missing: ${JSON.stringify({ balconies: scene.balconies,
          furniture: scene.furniture, rooms: scene.rooms.map(room => room.type) })}`);
        return { kind: kind === 'balcony' ? 'balcony' : 'furniture', id: item.id };
      }, kind);
      const before = await page.evaluate(() => window.componentPlanner.exportProject());
      if (kind === 'balcony') await page.locator('#hp-editor-object-select').selectOption(JSON.stringify(selected));
      else {
        await page.getByRole('button', { name: 'Close properties', exact: true }).click();
        const source = selected.id.slice(selected.id.indexOf(':') + 1);
        await page.locator(`#roomPlan .room-furniture[data-room-id="${source}"]`).click();
        assert.deepEqual(await page.evaluate(() => window.componentPlanner.getSelection()), selected,
          `${kind} canvas click did not select its component.`);
      }
      await page.locator('#roomPlan').focus(); await page.keyboard.press('Delete');
      await page.getByRole('dialog').getByRole('button', { name: /Confirm .* deletion/ }).click();
      const state = await page.evaluate(selected => {
        const scene = window.componentPlanner.getScene();
        return { present: [...scene.balconies, ...scene.furniture].some(item => item.id === selected.id),
          message: document.querySelector('#plannerInspector').textContent };
      }, selected);
      results.push({ kind, ...state });
      if (!state.present) {
        await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
        assert(await page.evaluate(selected => [...window.componentPlanner.getScene().balconies,
          ...window.componentPlanner.getScene().furniture].some(item => item.id === selected.id), selected));
        assert.deepEqual(await page.evaluate(() => window.componentPlanner.getProject().legacy),
          JSON.parse(before).legacy);
        await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
        assert.equal(await page.evaluate(selected => [...window.componentPlanner.getScene().balconies,
          ...window.componentPlanner.getScene().furniture].some(item => item.id === selected.id), selected), false);
        await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
      }
    }
    console.log(JSON.stringify(results.map(result => ({ kind: result.kind, present: result.present,
      message: result.message.split('UndoRedo')[0] })), null, 2));
    if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
    await page.getByRole('button', { name: 'Components', exact: true }).click();
    await page.locator('#componentPicker').selectOption('door');
    await page.locator('.component-item[data-component="door"]').click();
    const drop = await page.evaluate(() => {
      const room = window.componentPlanner.getScene().rooms.find(room => room.type === 'bedroom');
      const node = document.querySelector(`#roomPlan .room-draggable[data-room-id="${room.sourceId}"]`);
      const bounds = node.getBoundingClientRect();
      return { x: bounds.x + bounds.width / 2, y: bounds.bottom };
    });
    const openingCount = await page.evaluate(() => window.componentPlanner.getScene().openings.length);
    await page.mouse.click(drop.x, drop.y);
    const doorResult = await page.evaluate(() => ({
      count: window.componentPlanner.getScene().openings.length,
      status: document.querySelector('#componentStatus').textContent,
    }));
    console.log(doorResult);
    assert.equal(doorResult.count, openingCount + 1, doorResult.status);
    assert(results.every(result => !result.present), 'Native component deletion failed.');
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    const baseline = await page.evaluate(() => window.componentPlanner.getProject());
    const conflict = structuredClone(baseline);
    const furniture = conflict.legacy.context.plan.furniture;
    const bed = furniture.find(item => item.type === 'bed');
    const cupboard = furniture.find(item => item.type === 'cupboard');
    const target = { x: cupboard.x, y: cupboard.y };
    cupboard.x = bed.x; cupboard.y = bed.y; cupboard.needsRelocation = true;
    conflict.floors.find(floor => floor.id === conflict.activeFloorId).legacy = structuredClone(conflict.legacy);
    await page.evaluate(project => window.componentPlanner.replaceProject(project), conflict);
    const node = page.locator(`#roomPlan .room-furniture[data-room-id="${cupboard.id}"]`);
    assert.equal(await node.getAttribute('stroke-dasharray'), '4 3');
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({
      kind: 'furniture', id: `${baseline.activeFloorId}:${cupboard.id}`,
    }));
    for (const axis of ['x', 'y']) {
      await page.locator(`#hp-editor-furniture-${axis}`).fill(String(target[axis]));
      await page.locator(`#hp-editor-furniture-${axis}`).press('Enter');
    }
    const repaired = await page.evaluate(id => window.componentPlanner.getProject().legacy.context.plan.furniture
      .find(item => item.id === id), cupboard.id);
    assert(Math.abs(repaired.x - target.x) < .02 && Math.abs(repaired.y - target.y) < .02,
      'Cupboard did not reach its previously valid position.');
    assert.equal(repaired.needsRelocation, false, 'A valid repositioned cupboard retains its red conflict flag.');
    assert.equal(await node.getAttribute('stroke-dasharray'), null, 'The repaired cupboard still looks conflicted.');
    await page.evaluate(project => window.componentPlanner.replaceProject(project), baseline);
    for (const item of baseline.legacy.context.plan.furniture) {
      await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({
        kind: 'furniture', id: `${baseline.activeFloorId}:${item.id}`,
      }));
      await page.getByRole('button', { name: 'Delete selected…', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm component deletion', exact: true }).click();
    }
    const matrixBase = await page.evaluate(() => window.componentPlanner.getProject());
    const matrix = [];
    const selectedTypes = process.env.HOMEPLANNER_COMPONENT_TYPES?.split(',');
    const resizable = ['cupboard','kitchen-counter','fan','refrigerator','washing-machine','dishwasher',
      'cooker','microwave','tv','ac','workstation','office-chair','projector','table-rack','stool',
      'sink','wash-basin','commode','shower'];
    async function choose(type) {
      if (await library.getAttribute('aria-expanded') !== 'true') await library.click();
      await page.getByRole('button', { name: 'Components', exact: true }).click();
      await page.locator('#componentPicker').selectOption(type);
      const tile = page.locator(`.component-icon-grid [data-component="${type}"]`);
      assert(await tile.isVisible(), `${type} placement icon is unavailable.`);
      await tile.scrollIntoViewIfNeeded();
      const close = page.getByRole('button', { name: 'Close properties', exact: true });
      if (await close.isVisible()) await close.click();
    }
    async function roomPoint(type, fx = .5, fy = .5) {
      return page.evaluate(({ type, fx, fy }) => {
        const room = window.componentPlanner.getScene().rooms.find(room => room.type === type);
        const bounds = document.querySelector(`#roomPlan .room-draggable[data-room-id="${room.sourceId}"]`).getBoundingClientRect();
        return { x: bounds.x + bounds.width * fx, y: bounds.y + bounds.height * fy };
      }, { type, fx, fy });
    }
    async function place(type, point, mode) {
      const tile = page.locator(`.component-item[data-component="${type}"]`);
      if (mode === 'click') {
        if (await tile.getAttribute('aria-pressed') !== 'true') await tile.click();
        else if (await library.getAttribute('aria-expanded') === 'true') await library.click();
        await page.mouse.click(point.x, point.y);
      } else {
        const source = await tile.boundingBox();
        await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
        await page.mouse.down();
        await page.mouse.move(source.x + source.width + 20, source.y + source.height / 2, { steps: 6 });
        await page.waitForTimeout(50);
        await page.mouse.move(point.x, point.y, { steps: 10 });
        await page.mouse.up();
      }
      await page.waitForTimeout(30);
    }
    for (const type of ['bed', 'cupboard', 'sofa', 'dining-table', 'study-table', 'chair', 'kitchen-counter',
      'fan', 'refrigerator', 'washing-machine', 'dishwasher', 'cooker', 'microwave', 'tv', 'ac',
      'workstation','office-chair','projector','table-rack','stool','sink','wash-basin','commode','shower']) {
      if (selectedTypes && !selectedTypes.includes(type)) continue;
      const roomType = type === 'bed' || type === 'cupboard' || type === 'study-table' ? 'bedroom'
        : ['kitchen-counter','refrigerator','washing-machine','dishwasher','cooker','microwave','sink'].includes(type) ? 'kitchen'
        : ['wash-basin','commode','shower'].includes(type) ? 'bathroom' : 'living';
      for (const mode of ['click', 'drag']) {
        console.log(`Checking ${type} ${mode}`);
        await page.evaluate(project => window.componentPlanner.replaceProject(project), matrixBase);
        await choose(type);
        const before = await page.evaluate(() => window.componentPlanner.getProject().revision);
        await place(type, await roomPoint(roomType), mode);
        const item = await page.evaluate(type => window.componentPlanner.getScene().furniture.find(item => item.type === type), type);
        assert(item, `${type} ${mode} add failed: ${await page.locator('#componentStatus').textContent()}`);
        assert.equal(await page.evaluate(() => window.componentPlanner.getProject().revision), before + 1,
          `${type} ${mode} add was not one transaction.`);
        const sourceId = item.sourceId;
        await page.locator(`#roomPlan .room-furniture[data-room-id="${sourceId}"]`).click();
        assert.deepEqual(await page.evaluate(() => window.componentPlanner.getSelection()), { kind: 'furniture', id: item.id });
        await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind: 'furniture', id: item.id }));
        await page.locator('#hp-editor-furniture-x').fill(String(item.rect.x + .05));
        await page.locator('#hp-editor-furniture-x').press('Enter');
        assert(Math.abs((await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id).rect.x, item.id))
          - item.rect.x - .05) < 1e-6, `${type} numeric move failed.`);
        await page.locator('#hp-editor-furniture-w').fill(String(item.rect.w - .05));
        await page.locator('#hp-editor-furniture-w').press('Enter');
        assert(Math.abs((await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id).rect.w, item.id))
          - item.rect.w + .05) < 1e-6, `${type} numeric resize failed.`);
        await page.getByRole('button', { name: type === 'bed' ? 'Reorient head +90°' : 'Rotate 90°', exact: true }).click();
        const rotated = await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id), item.id);
        assert(Math.abs(rotated.rect.h - (item.rect.w - .05)) < 1e-6, `${type} rotation failed.`);
        await page.getByRole('button', { name: 'Close properties', exact: true }).click();
        const movable = page.locator(`#roomPlan .room-furniture[data-room-id="${sourceId}"]`);
        const start = await movable.boundingBox();
        const beforeMove = await page.evaluate(() => window.componentPlanner.exportProject());
        await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
        await page.mouse.down();
        await page.mouse.move(start.x + start.width / 2 + 10, start.y + start.height / 2, { steps: 6 });
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), beforeMove, `${type} pointer preview mutated the project.`);
        await page.keyboard.press('Escape'); await page.mouse.up();
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), beforeMove, `${type} Escape did not cancel movement.`);
        await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
        await page.mouse.down();
        await page.mouse.move(start.x + start.width / 2 + 6, start.y + start.height / 2, { steps: 6 });
        await page.mouse.up();
        assert((await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id).rect.x, item.id)) > rotated.rect.x,
          `${type} pointer movement did not commit.`);
        if (resizable.includes(type)) {
          const resizeBox = await movable.boundingBox();
          const oldWidth = await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id).rect.w, item.id);
          await page.mouse.move(resizeBox.x + resizeBox.width + 3, resizeBox.y + resizeBox.height / 2);
          await page.mouse.down();
          await page.mouse.move(resizeBox.x + resizeBox.width + 13, resizeBox.y + resizeBox.height / 2, { steps: 6 });
          await page.mouse.up();
          assert((await page.evaluate(id => window.componentPlanner.getScene().furniture.find(item => item.id === id).rect.w, item.id)) > oldWidth,
            `${type} real edge resizing did not commit.`);
        }
        await page.locator('#roomPlan').focus();
        const copyBefore = await page.evaluate(() => window.componentPlanner.exportProject());
        await page.keyboard.press('Control+c');
        await page.keyboard.press('Control+v');
        assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), 'furniture');
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), copyBefore);
        const svgBox = await page.locator('#roomPlan').boundingBox();
        await page.mouse.click(svgBox.x + 10, svgBox.y + 10);
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), copyBefore, `${type} invalid paste mutated the source.`);
        assert.match(await page.locator('#componentStatus').textContent(), /Paste not placed/);
        assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), 'furniture');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), null);
        await page.keyboard.press('Control+v');
        const pasteTarget = await roomPoint(roomType, .8, .76);
        await page.mouse.click(pasteTarget.x, pasteTarget.y);
        const clones = await page.evaluate(() => window.componentPlanner.getScene().furniture);
        assert.equal(clones.length, 2, `${type} paste failed: ${await page.locator('#componentStatus').textContent()}`);
        const source = clones.find(copy => copy.id === item.id), copy = clones.find(copy => copy.id !== item.id);
        assert.equal(await page.evaluate(() => window.componentPlanner.getProject().revision), JSON.parse(copyBefore).revision + 1,
          `${type} paste was not one authored transaction.`);
        assert.deepEqual(await page.evaluate(id => window.componentPlanner.getProject().legacy.context.plan.furniture.find(item => item.id === id), item.sourceId),
          JSON.parse(copyBefore).legacy.context.plan.furniture.find(record => record.id === item.sourceId),
          `${type} paste modified its source record.`);
        assert.equal(copy.type, source.type);
        assert.equal(copy.rect.w, source.rect.w); assert.equal(copy.rect.h, source.rect.h);
        assert.equal(copy.headLocal, source.headLocal); assert.equal(copy.pinned, source.pinned);
        await page.locator('#roomPlan').focus(); await page.keyboard.press('Control+z');
        assert.equal(await page.evaluate(() => window.componentPlanner.getScene().furniture.length), 1);
        await page.keyboard.press('Control+Shift+z');
        assert.equal(await page.evaluate(() => window.componentPlanner.getScene().furniture.length), 2);
        await page.keyboard.press('Control+z');
        const properties = page.getByRole('button', { name: 'Properties', exact: true });
        if (await properties.getAttribute('aria-expanded') !== 'true') await properties.click();
        await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind: 'furniture', id: item.id }));
        const protectedInput = page.locator('#hp-editor-furniture-x');
        await protectedInput.focus(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
        assert.equal(await page.getByRole('dialog').count(), 0, `${type} text Delete opened component removal.`);
        await protectedInput.press('Escape');
        const saved = await page.evaluate(() => window.componentPlanner.exportProject());
        await page.locator('#roomPlan').focus(); await page.keyboard.press('Delete');
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), saved);
        await page.getByRole('button', { name: 'Delete selected…', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Confirm component deletion', exact: true }).click();
        assert.equal(await page.evaluate(id => window.componentPlanner.getScene().furniture.some(item => item.id === id), item.id), false);
        await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
        assert.deepEqual(await page.evaluate(() => window.componentPlanner.getProject().legacy), JSON.parse(saved).legacy);
        await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
        assert.equal(await page.evaluate(id => window.componentPlanner.getScene().furniture.some(item => item.id === id), item.id), false);
        await page.evaluate(project => window.componentPlanner.replaceProject(project), JSON.parse(saved));
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), saved, `${type} JSON restoration changed its saved source.`);
        matrix.push({ type, mode, canvasSelection: true, numericMove: true, numericResize: true, rotate: true, pointerMove: true,
          pointerCancel: true, copyPaste: true, invalidPaste: true, keyboardDelete: true, textDeleteProtected: true,
          cancelDelete: true, delete: true, undo: true, redo: true, jsonRestore: true,
          pointerResize: resizable.includes(type) ? 'passed' : 'unsupported' });
      }
    }
    await page.evaluate(project=>window.componentPlanner.replaceProject(project),matrixBase);
    await choose('bed');
    await page.getByRole('button',{name:'Edit new Bed defaults',exact:true}).click();
    await page.locator('#bedSize').selectOption('single');
    await page.locator('.component-defaults > summary').click();
    await place('bed',await roomPoint('bedroom'),'click');
    const singleCot=await page.evaluate(()=>window.componentPlanner.getScene().furniture.find(item=>item.type==='bed'));
    assert(singleCot,'Single cot preset did not place a bed.');
    assert.deepEqual([singleCot.rect.w,singleCot.rect.h].sort((a,b)=>a-b),
      [3*.3048,6.25*.3048],'Single cot did not retain its preset footprint.');
    assert.match(singleCot.label,/single/i);
    await page.evaluate(()=>window.componentPlanner.undo());
    assert.equal(await page.evaluate(()=>window.componentPlanner.getScene().furniture.length),0);
    for(const type of ['door','window']){
      await page.evaluate(project=>window.componentPlanner.replaceProject(project),matrixBase);
      await choose(type);
      const target=await page.evaluate(type=>{
        const planner=window.componentPlanner;
        for(const opening of planner.getScene().openings.filter(o=>['hinged','sliding','window'].includes(o.kind)))
          planner.execute({type:'delete-opening',id:opening.id});
        const scene=planner.getScene(),room=scene.rooms.find(r=>r.type==='bedroom');
        const wall=scene.walls.find(w=>w.roomIds.includes(room.id)&&
          (type!=='window'||w.exterior)&&Math.hypot(w.end.x-w.start.x,w.end.y-w.start.y)>1.5&&!w.openings.length);
        if(!wall)throw new Error(`No clear ${type} preset host.`);
        const midpoint=window.componentView.point((wall.start.x+wall.end.x)/2,(wall.start.y+wall.end.y)/2);
        const screen=new DOMPoint(midpoint.x,midpoint.y)
          .matrixTransform(document.getElementById('roomPlan').getScreenCTM());
        const a=window.componentView.point(wall.start.x,wall.start.y),b=window.componentView.point(wall.end.x,wall.end.y);
        const ctm=document.getElementById('roomPlan').getScreenCTM();
        const sa=new DOMPoint(a.x,a.y).matrixTransform(ctm),sb=new DOMPoint(b.x,b.y).matrixTransform(ctm);
        const capture=event=>{
          if(!event.target.closest?.('#roomPlan'))return;
          document.removeEventListener('click',capture,true);
          const svg=document.getElementById('roomPlan'),pointer=svg.createSVGPoint();
          pointer.x=event.clientX;pointer.y=event.clientY;
          const svgPoint=pointer.matrixTransform(svg.getScreenCTM().inverse());
          const local=window.componentView.toLocal(svgPoint.x,svgPoint.y),length=Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y);
          const along=((local.x-wall.start.x)*(wall.end.x-wall.start.x)+(local.y-wall.start.y)*(wall.end.y-wall.start.y))/length;
          const width=(type==='door'?3:4)*.3048;
          window.presetExpectedOffset=Math.max(0,Math.min(length-width,along-width/2));
        };
        document.addEventListener('click',capture,true);
        return {id:wall.id,length:Math.hypot(wall.end.x-wall.start.x,wall.end.y-wall.start.y),
          pixelLength:Math.hypot(sb.x-sa.x,sb.y-sa.y),x:screen.x,y:screen.y};
      },type);
      await page.locator(`[data-component-panel="${type}"] details`).evaluate(el=>{el.open=false;});
      assert(!await page.locator(type==='door'?'#manualDoorW':'#manualWindowW').isVisible(),
        'Preset placement required opening size inputs.');
      const revision=await page.evaluate(()=>window.componentPlanner.getProject().revision);
      await place(type,target,'click');
      const added=await page.evaluate(id=>window.componentPlanner.getScene().openings.find(o=>o.wallId===id),target.id);
      assert(added,await page.locator('#componentStatus').textContent());
      const width=(type==='door'?3:4)*.3048;
      assert(Math.abs(added.widthM-width)<1e-7);
      assert(Math.abs(added.heightM-(type==='door'?7:4)*.3048)<1e-7);
      const clickedOffset=await page.evaluate(()=>window.presetExpectedOffset);
      assert(Math.abs(added.offsetM-clickedOffset)<1e-7,
        `${type} opening did not centre on the actual wall click: ${added.offsetM} vs ${clickedOffset}.`);
      assert(Math.abs(added.offsetM-(target.length-width)/2)<=target.length/target.pixelLength,
        `${type} midpoint placement differs by more than one browser pointer pixel.`);
      assert.equal(await page.evaluate(()=>window.componentPlanner.getProject().revision),revision+1);
      await page.evaluate(()=>window.componentPlanner.undo());
      assert(!await page.evaluate(id=>window.componentPlanner.getScene().openings.some(o=>o.id===id),added.id));
    }
    for (const type of ['door', 'window', 'wall-opening']) {
      if (selectedTypes && !selectedTypes.includes(type)) continue;
      for (const mode of ['click', 'drag']) {
        console.log(`Checking ${type} ${mode}`);
        await page.evaluate(project => window.componentPlanner.replaceProject(project), matrixBase);
        await choose(type);
        if (type === 'window') {
          await page.getByRole('button',{name:'Edit new Window defaults',exact:true}).click();
          await page.locator('[data-component-panel="window"] details').evaluate(el=>{el.open=true;});
          await page.locator('#manualWindowW').fill('1.5'); await page.locator('#manualWindowW').press('Enter');
          await page.locator('.component-defaults > summary').click();
        }
        const before = await page.evaluate(() => window.componentPlanner.getScene().openings.map(item => item.id));
        const beforeInvalid = await page.evaluate(() => window.componentPlanner.exportProject());
        const empty = await roomPoint('living', .5, .5);
        await place(type, empty, mode);
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), beforeInvalid,
          `${type} incompatible ${mode} drop changed geometry.`);
        assert.match(await page.locator('#componentStatus').textContent(), /No valid wall|Drop closer|Use .*wall/);
        await choose(type);
        const point = type === 'door' ? await roomPoint('bedroom', .5, 1)
          : type === 'window' ? await roomPoint('bedroom', 0, .98) : await roomPoint('kitchen', .5, 0);
        await place(type, point, mode);
        const opening = await page.evaluate(ids => {
          const plan = window.componentPlanner.getProject().legacy.context.plan;
          const sources = [...(plan.customOpenings || []), ...(plan.wallOpenings || [])].map(item => item.id);
          return window.componentPlanner.getScene().openings.find(item => !ids.includes(item.id)
            && [item.sourceId, ...(item.sourceIds || [])].some(id => sources.includes(id)));
        }, before);
        assert(opening, `${type} ${mode} add failed: ${await page.locator('#componentStatus').textContent()}`);
        const kind = type === 'window' ? 'window' : type === 'wall-opening' ? 'wall' : 'door';
        const properties = page.getByRole('button', { name: 'Properties', exact: true });
        if (await properties.getAttribute('aria-expanded') !== 'true') await properties.click();
        await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind, id: kind === 'wall' ? opening.wallId : opening.id }));
        if (kind !== 'wall') {
          for (const [axis, value] of [['widthM', opening.widthM - .05], ['offsetM', opening.offsetM + (type === 'window' ? -.05 : .05)],
            ['heightM', opening.heightM - .05], ['openFraction', .5]]) {
            await page.locator(`#hp-editor-${kind}-${axis}`).fill(String(value));
            await page.locator(`#hp-editor-${kind}-${axis}`).press('Enter');
            assert(Math.abs((await page.evaluate(({ id, axis }) => window.componentPlanner.getScene().openings
              .find(item => item.id === id)[axis], { id: opening.id, axis })) - value) < 1e-6,
            `${type} ${mode} numeric ${axis} failed.`);
          }
          if (kind === 'door') {
            await page.locator('#hp-editor-door-hinge').selectOption('end');
            await page.locator('#hp-editor-door-swing').selectOption('right');
            assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.find(item => item.id === id).hinge, opening.id), 'end');
          } else {
            const sill = opening.sillM + .02;
            await page.locator('#hp-editor-window-sillM').fill(String(sill));
            await page.locator('#hp-editor-window-sillM').press('Enter');
            assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.find(item => item.id === id).sillM, opening.id), sill);
            const head = sill + opening.heightM - .06;
            await page.locator('#hp-editor-window-headM').fill(String(head));
            await page.locator('#hp-editor-window-headM').press('Enter');
            const edited = await page.evaluate(id => window.componentPlanner.getScene().openings.find(item => item.id === id), opening.id);
            assert(Math.abs(edited.sillM + edited.heightM - head) < 1e-6, 'Window numeric head edit did not preserve its sill.');
          }
          const group = page.locator(`#roomPlan [data-planner-id="${opening.id}"]`);
          const gestureNode = kind === 'window' ? group.locator('[data-opening-resize="start"]') : group.locator(':scope > line').last();
          const gestureBox = await gestureNode.boundingBox();
          const gestureStart = { x: gestureBox.x + gestureBox.width / 2, y: gestureBox.y + gestureBox.height / 2 };
          const gestureEnd = { x: gestureStart.x + (kind === 'door' ? 6 : 0), y: gestureStart.y - (kind === 'window' ? 6 : 0) };
          const beforeGesture = await page.evaluate(() => window.componentPlanner.exportProject());
          await page.mouse.move(gestureStart.x, gestureStart.y); await page.mouse.down();
          await page.mouse.move(gestureEnd.x, gestureEnd.y, { steps: 6 });
          assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), beforeGesture);
          await page.keyboard.press('Escape'); await page.mouse.up();
          assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), beforeGesture);
          await page.mouse.move(gestureStart.x, gestureStart.y); await page.mouse.down();
          await page.mouse.move(gestureEnd.x, gestureEnd.y, { steps: 6 }); await page.mouse.up();
          assert.equal(await page.evaluate(() => window.componentPlanner.getProject().revision), JSON.parse(beforeGesture).revision + 1,
            `${type} pointer ${kind === 'window' ? 'resize' : 'move'} did not commit once.`);
          if (kind === 'window') {
            const opticalFixture = await page.evaluate(id => {
              const project = JSON.parse(window.componentPlanner.exportProject());
              const raw = project.legacy.context.plan.customOpenings.find(item => item.id === id);
              Object.assign(raw, { optics: { mode: null, visibleTransmittance: null, source: null },
                windowType: null, operability: null });
              for (const [, layout] of project.legacy.manualLayouts)
                for (const record of layout.openings || [])
                  if (record.id === id) Object.assign(record, { optics: raw.optics, windowType: null, operability: null });
              project.floors.find(floor => floor.id === project.activeFloorId).legacy = structuredClone(project.legacy);
              project.environment.glazing = { vlt: null, source: null };
              return project;
            }, opening.sourceId);
            await page.evaluate(project => window.componentPlanner.replaceProject(project), opticalFixture);
            await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind, id: opening.id }));
          }
          const copySource = await page.evaluate(id => ({ opening: window.componentPlanner.getScene().openings.find(item => item.id === id),
            document: window.componentPlanner.getProject() }), opening.id);
          await page.locator('#roomPlan').focus();
          await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
          assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), kind);
          const unplaced = await page.evaluate(() => window.componentPlanner.exportProject());
          await page.mouse.click(empty.x, empty.y);
          assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), unplaced);
          assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), kind);
          assert.match(await page.locator('#componentStatus').textContent(), /Paste not placed/);
          const target = kind === 'window' ? await roomPoint('bedroom', 0, .04) : await roomPoint('bedroom', .7, 1);
          await page.mouse.click(target.x, target.y);
          const pasted = await page.evaluate(ids => window.componentPlanner.getScene().openings.find(item => !ids.includes(item.id)),
            copySource.document.legacy.context.plan.customOpenings.map(item => `${copySource.document.activeFloorId}:${item.id}`)
              .concat(before));
          assert(pasted, `${type} paste failed: ${await page.locator('#componentStatus').textContent()}`);
          assert.equal(await page.evaluate(() => window.componentPlanner.getProject().revision), copySource.document.revision + 1);
          for (const key of ['widthM', 'heightM', 'sillM', 'openFraction', ...(kind === 'door' ? ['hinge', 'swing'] : ['operableFraction'])])
            assert.equal(pasted[key], copySource.opening[key], `${type} copy changed ${key}.`);
          const copiedRaw = await page.evaluate(id => window.componentPlanner.getProject().legacy.context.plan.customOpenings
            .find(item => item.id === id), pasted.sourceId);
          if (kind === 'window') {
            assert.deepEqual(copiedRaw.optics, { mode: null, visibleTransmittance: null, source: null });
            assert.equal(copiedRaw.operability, null); assert.equal(copiedRaw.windowType, null);
            assert.deepEqual(await page.evaluate(() => window.componentPlanner.getProject().environment.glazing), { vlt: null, source: null });
          }
          assert.deepEqual(await page.evaluate(id => window.componentPlanner.getScene().openings.find(item => item.id === id), opening.id),
            copySource.opening, `${type} paste altered its source.`);
          await page.keyboard.press('Control+z');
          assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.some(item => item.id === id), pasted.id), false);
          await page.keyboard.press('Control+Shift+z');
          assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.some(item => item.id === id), pasted.id), true);
          await page.keyboard.press('Control+z');
          await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind, id: opening.id }));
        }
        const saved = await page.evaluate(() => window.componentPlanner.exportProject());
        const remove = page.getByRole('button', { name: kind === 'wall' ? 'Restore wall…' : 'Delete selected…', exact: true });
        const confirmation = kind === 'wall' ? page.locator('#plannerInspector') : page.getByRole('dialog');
        await remove.click();
        await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), saved);
        await remove.click();
        await confirmation.getByRole('button', { name: kind === 'wall' ? 'Confirm wall restoration' : /Confirm .* deletion/ }).click();
        assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.some(item => item.id === id), opening.id), false,
          `${type} ${mode} deletion failed for ${JSON.stringify(opening)}: ${await page.locator('#plannerInspector').textContent()}`);
        await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
        assert.deepEqual(await page.evaluate(() => window.componentPlanner.getProject().legacy), JSON.parse(saved).legacy);
        await page.getByRole('button', { name: 'Redo', exact: true }).first().click();
        assert.equal(await page.evaluate(id => window.componentPlanner.getScene().openings.some(item => item.id === id), opening.id), false);
        await page.evaluate(project => window.componentPlanner.replaceProject(project), JSON.parse(saved));
        assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), saved);
        matrix.push({ type, mode, numericProperties: kind === 'wall' ? 'connection through host wall' : 'passed',
          pointerMove: kind === 'door' ? 'passed' : 'unsupported',
          pointerResize: kind === 'window' ? 'passed' : 'unsupported',
          copyPaste: kind === 'wall' ? 'explicitly unsupported' : 'passed', cancelDelete: true,
          delete: true, undo: true, redo: true, jsonRestore: true });
      }
    }
    await page.evaluate(project => window.componentPlanner.replaceProject(project), matrixBase);
    const unsupported = await page.evaluate(() => {
      const scene = window.componentPlanner.getScene();
      return [{ kind: 'room', id: scene.rooms[0].id }, { kind: 'balcony', id: scene.balconies[0].id },
        { kind: 'wall', id: scene.walls[0].id }];
    });
    for (const selection of unsupported) {
      await page.locator('#hp-editor-object-select').selectOption(JSON.stringify(selection));
      await page.locator('#roomPlan').focus(); await page.keyboard.press('Control+c');
      assert.match(await page.locator('#componentStatus').textContent(), /Room, balcony, wall, passage and sliding-door clones are not supported/);
      await page.keyboard.press('Control+v');
      assert.match(await page.locator('#componentStatus').textContent(), /Copy a supported object/);
      assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), null);
    }
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify(unsupported[0]));
    const keyboardBaseline = await page.evaluate(() => window.componentPlanner.exportProject());
    await page.locator('#hp-editor-room-x').focus();
    for (const key of ['Control+c', 'Control+v', 'Delete']) await page.keyboard.press(key);
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.locator('#hp-editor-room-x').press('Escape');
    assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), keyboardBaseline);
    await page.evaluate(() => {
      const outside = document.createElement('button'); outside.id = 'outside-editor'; outside.textContent = 'Outside editor';
      document.body.append(outside);
    });
    await page.locator('#outside-editor').focus();
    for (const key of ['Control+c', 'Control+v', 'Delete', 'Control+z']) await page.keyboard.press(key);
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => window.componentPlanner.exportProject()), keyboardBaseline);
    await choose('chair'); await place('chair', await roomPoint('living'), 'click');
    const chair = await page.evaluate(() => window.componentPlanner.getScene().furniture.find(item => item.type === 'chair'));
    const properties = page.getByRole('button', { name: 'Properties', exact: true });
    if (await properties.getAttribute('aria-expanded') !== 'true') await properties.click();
    await page.locator('#hp-editor-object-select').selectOption(JSON.stringify({ kind: 'furniture', id: chair.id }));
    await page.locator('#roomPlan').focus();
    await page.evaluate(() => {
      const svg = document.querySelector('#roomPlan');
      svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true, isComposing: true }));
      const event = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true });
      event.preventDefault(); svg.dispatchEvent(event);
    });
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    await page.evaluate(() => window.componentPlanner.execute({ type: 'add-floor', name: 'Paste freshness floor' }));
    assert.equal(await page.locator('#roomPlan').getAttribute('data-paste-kind'), null);
    assert.match(await page.locator('#componentStatus').textContent(), /Paste cancelled/);
    assert.deepEqual(errors, []);
    console.log(`Native operations: ${matrix.length} component/type-placement paths passed. ${JSON.stringify(matrix)}`);
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
