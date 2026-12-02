(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.HomePlannerAirflowUI = api;
    if (root.document?.currentScript?.hasAttribute('data-homeplanner-manual')) return;
    if (root.document?.readyState === 'loading')
      root.document.addEventListener('DOMContentLoaded', () => api.mount(), { once: true });
    else api.mount();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  const IMPORT_LIMIT = 1000000, HISTORY_LIMIT = 12, SCENARIO_LIMIT = 24;
  const copy = value => JSON.parse(JSON.stringify(value));
  const refKey = ref => ref ? JSON.stringify([ref.floorId, ref.entityId]) : '';
  const operationCommand = kind => kind === 'window' ? 'update-window'
    : ['hinged', 'sliding'].includes(kind) ? 'update-door' : null;
  const canonical = value => JSON.stringify(value, function (_, item) {
    return item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item;
  });
  const frozen = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.values(value).forEach(frozen); Object.freeze(value);
    }
    return value;
  };
  const inputNames = { densityKgM3: 'air density', volumeM3: 'clear room volume',
    freeAreaM2: 'operating free area', cd: 'discharge coefficient (Cd)', pressurePa: 'signed pressure forcing',
    openFraction: 'operating fraction' };
  const inputHelp = {
    densityKgM3: 'Use the Python density card above for a location/weather estimate, or enter a documented constant in kg/m³.',
    volumeM3: 'Use whole house fills a plan-volume estimate from usable area and wall height. Override here if you have a better clear-volume value.',
    freeAreaM2: 'Area air can pass through, not glass area. Enter documented operating area within the cap below; do not multiply by the fraction again.',
    cd: 'Describes opening flow restriction. Enter an applicable measured or documented coefficient, not a material preset.',
    pressurePa: 'Enter documented additional forcing: positive drives from → to, negative reverses it. Zero means no imposed forcing; a wind rose cannot supply this.'
  };
  function readableValue(value) {
    if (value === null || value === undefined || value === 'unknown') return 'Not supplied';
    if (typeof value === 'number') return Number.isFinite(value) ? String(Number(value.toPrecision(7))) : 'Unavailable';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'object') return 'See Technical details';
    return ({ 'not-run': 'Not run', 'not-selected': 'Not selected', converged: 'Converged',
      nonconverged: 'Not converged — diagnostic only', 'numerical-error': 'Numerical failure — diagnostic only',
      blocked: 'Inputs needed', active: 'Active', disabled: 'Disabled', complete: 'Complete', partial: 'Partly available',
      unavailable: 'Unavailable', 'outside-zero-Pa': 'Outside = 0 Pa', 'arbitrary-zero-Pa': 'Selected reference room = 0 Pa',
      closed: 'Closed — zero area' })[value] || String(value);
  }
  function referenceLabel(ref, state, kind = 'rooms') {
    const items = state.inventory?.[kind] || [], item = items.find(item => refKey(item.ref) === refKey(ref));
    const floor = state.floors?.find(floor => floor.id === ref?.floorId);
    let name = item?.label && item.label !== ref?.entityId ? item.label : '';
    if(name&&kind==='rooms'&&items.filter(other=>other.ref.floorId===ref.floorId&&other.label===item.label).length>1){
      const key=state.preview?.roomRows?.find(row=>refKey(row.roomRef)===refKey(ref))?.shortKey||
        `R${items.indexOf(item)+1}`;
      name+=` · ${key}`;
    }
    if (!name && item && kind === 'openings') {
      const rooms = (item.candidateAdjacency || []).filter(side => side.kind === 'room')
        .map(side => state.inventory.rooms.find(room => refKey(room.ref) === refKey(side)))
        .filter(Boolean).map(room => room.label && room.label !== room.ref.entityId ? room.label
          : `Room ${state.inventory.rooms.indexOf(room) + 1}`);
      const kindName = { hinged: 'Hinged door', sliding: 'Sliding door', window: 'Window', passage: 'Passage' }[item.kind] || 'Opening';
      name = `${rooms.length ? rooms.join(' ↔ ') + ' · ' : ''}${kindName} ${items.indexOf(item) + 1}`;
    }
    return `${floor?.name || (floor ? `Floor ${state.floors.indexOf(floor) + 1}` : 'Floor unavailable')} / ${name ||
      (item ? `Room ${items.indexOf(item) + 1}` : kind === 'openings' ? 'Opening unavailable' : 'Room unavailable')}`;
  }
  function dilutionTime(dilution,percentage){
    if(!dilution)return 'Unavailable';
    if(dilution.limitation==='no-inflow')return 'No dilution — zero solved inflow';
    if(dilution.limitation==='no-outdoor-path')return 'No dilution — no outdoor-air path';
    return dilution[`t${percentage}Minutes`]??'Not reached within seven days';
  }
  function dilutionReason(dilution){
    if(!dilution)return 'Unavailable — see metric finding';
    if(dilution.limitation==='no-inflow')
      return 'Zero solved inflow: the current steady scenario supplies no replacement air. More elapsed time alone cannot flush this zone.';
    if(dilution.limitation==='no-outdoor-path')
      return 'No directed outdoor-air supply path: transfer circulation alone does not remove the initial excess.';
    return [90,95,99].some(percent=>dilution[`t${percent}Minutes`]===null)
      ?'Positive outdoor-air supply path, but a requested removal threshold was not reached in the seven-day calculation horizon.'
      :'Reached with current flows under the ideal mixing assumptions.';
  }
  function readableMessage(value, state) {
    let text = typeof value === 'string' ? value : value?.message || 'Review this input in Technical details.';
    for (const kind of ['rooms', 'openings']) for (const item of state.inventory?.[kind] || []) {
      const label = referenceLabel(item.ref, state, kind);
      text = text.split(refKey(item.ref)).join(label).split(item.key).join(label);
    }
    for (const zone of state.draft?.zones || [])
      text = text.split(JSON.stringify(['zone', zone.id])).join(referenceLabel(zone.room, state));
    for (const [index, link] of (state.draft?.links || []).entries()) {
      const label = link.opening ? referenceLabel(link.opening, state, 'openings') : `Manual connection ${index + 1}`;
      text = text.split(JSON.stringify(['link', link.id])).join(label);
      text = text.split(`Opening ${link.id} `).join(`Opening ${label} `);
    }
    text = text.replace(/(?:scenario\.)?(zones|links)\[(\d+)\]\./g, (_, kind, index) => {
      const record = state.draft?.[kind]?.[Number(index)];
      return record?.room ? `${referenceLabel(record.room, state)} — `
        : record?.opening ? `${referenceLabel(record.opening, state, 'openings')} — ` : `${kind === 'zones' ? 'Room' : 'Connection'} ${Number(index) + 1} — `;
    });
    text = text.replace(/\bscenario\.(?=densityKgM3\b)/g, '');
    for (const [key, name] of Object.entries(inputNames)) text = text.replace(new RegExp(`\\b${key}\\b`, 'g'), name);
    return text;
  }
  function visibleFindings(state) {
    const structured = [...(state.inventory?.findings || []), ...(state.result?.findings || []),
      ...(state.preparedInputs?.issues || []),
      ...(state.result?.planField?.findings || []), ...(state.inventory?.sourceDiagnostics || []),
      ...(state.inventory?.sourceFloorDiagnostics || []).flatMap(floor =>
        (floor.diagnostics || []).map(item => ({ ...item, floorId: floor.floorId })))];
    const normalize = text => {
      let message = String(text).replace(/^(?:blocking|warning|info):\s*/i, '').trim();
      for (const floor of state.floors || []) if (message.startsWith(`Floor ${floor.id}: `))
        message = message.slice(`Floor ${floor.id}: `.length);
      return message;
    };
    const messageOf = item => typeof item === 'string' ? item : item?.message ||
      'Additional source information is available in Technical details.';
    const originals = new Set(structured.map(item => normalize(messageOf(item))));
    const rows = structured.slice(), seen = new Set();
    for (const warning of [...(state.result?.warnings || []), ...(state.preview?.warnings || [])]) {
      const message = typeof warning === 'string' ? warning : warning?.message;
      if (message && !originals.has(normalize(message))) rows.push({ message: normalize(message) });
    }
    rows.sort((a, b) => Number(b.severity === 'blocking') - Number(a.severity === 'blocking'));
    return rows.flatMap(item => {
      const match = item.path?.match(/^(zones|links)\[(\d+)\]/);
      const record = match && state.draft[match[1]]?.[Number(match[2])];
      const ref = record?.room || record?.opening || item.reference || item.roomRef || item.openingRef;
      const kind = record?.opening || state.inventory?.openings.some(item => refKey(item.ref) === refKey(ref)) ? 'openings' : 'rooms';
      const inventoryItem = state.inventory?.[kind]?.find(candidate => refKey(candidate.ref) === refKey(ref));
      const floor = state.floors?.find(floor => floor.id === item.floorId || item.path === `floors[${JSON.stringify(floor.id)}]`);
      const anchor = item.path?.match(/\.anchors\.(from|to)/)?.[1];
      const location = (inventoryItem ? referenceLabel(ref, state, kind)
        : record?.kind === 'manual' ? `Manual connection ${Number(match[2]) + 1}` : floor?.name || floor?.id || '') +
        (anchor ? ` — ${anchor} anchor` : '');
      const message = readableMessage(normalize(messageOf(item)), state);
      const key = `${location}|${message}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [`${item.severity === 'blocking' ? 'Needed to run — ' : ''}${location ? location + ': ' : ''}${message}`];
    });
  }
  function numeric(value) {
    if (value === '' || value === null || typeof value === 'string' && !value.trim()) return null;
    if (!['number', 'string'].includes(typeof value) ||
        typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))
      throw new TypeError('Enter a decimal number; blank means unknown, not zero.');
    const result = Number(value);
    if (!Number.isFinite(result)) throw new TypeError('Enter a finite number.');
    return result;
  }
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    // Only textual values need spreadsheet formula protection; signed numbers stay numeric.
    if (typeof value !== 'number' && /^[\s]*[=+\-@\t\r\n]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function csv(result) {
    const rows = [
      ['Airflow selected-network evidence', 'Not CFD; not room airspeed; not complete fresh-air delivery'],
      ['status', result.status], ['balanced', result.balanced],
      ...Object.entries(result.provenance || {}).map(([key, value]) => [key, value]),
      ['scenario (full explicit inputs)', JSON.stringify(result.scenario)],
      ['inventory (full captured physical inputs and diagnostics)', JSON.stringify(result.inventory)],
      ['solverInput (exact normalized inputs; null if blocked)', JSON.stringify(result.solverInput)],
      [],
      ['room zone ID', 'floor ID', 'room ID', 'pressure (Pa)', 'inflow (m³/s)', 'outflow (m³/s)',
        'direct outside inflow (m³/s)', 'transfer inflow (m³/s)', 'direct outside inflow ACH (1/h)',
        'net outflow residual (m³/s)', 'mass residual (kg/s)', 'numerical status']
    ];
    for (const row of result.zoneResults || []) rows.push([row.id, row.roomRef?.floorId, row.roomRef?.entityId,
      row.pressurePa, row.inflowM3s, row.outflowM3s, row.directOutsideInflowM3s, row.transferInflowM3s,
      row.directOutsideInflowACH, row.netOutflowM3s, row.massResidualKgS, row.numericalStatus]);
    rows.push([], ['link ID', 'kind', 'from zone', 'to zone', 'state', 'signed from → to flow (m³/s)',
      'aperture-mean speed (m/s; not room airspeed)', 'effective free area (m²)', 'forcing (Pa)', 'numerical status']);
    for (const row of result.flowResults || []) rows.push([row.id, row.kind, row.from, row.to, row.state,
      row.m3s, row.meanOpeningSpeedMps, row.effectiveAreaM2, row.pressurePa, row.numericalStatus]);
    if (result.planField) {
      rows.push([], ['2D potential-flow field', result.planField.status, 'Uncalibrated depth average; not measured room velocity or validated CFD'],
        ['Field assumptions', result.planField.assumptions],
        ['Cell', 'Floor', 'Room', 'site x (m)', 'site y (m)', 'x velocity estimate (m/s)', 'y velocity estimate (m/s)',
          'speed estimate (m/s)', 'conservation residual (m³/s)']);
      for (const cell of result.planField.cells) rows.push([cell.id, cell.floorId, cell.roomRef.entityId, cell.point.x, cell.point.y,
        cell.velocityMps.x, cell.velocityMps.y, cell.speedMps, cell.conservationResidualM3s]);
      rows.push([], ['Zone', 'Usable area (m²)', 'Uniform model depth = declared volume / usable area (m)', 'Field status']);
      for (const room of result.planField.rooms) rows.push([room.zoneId, room.usableAreaM2, room.modelDepthM, room.status]);
    }
    if(result.metrics){
      rows.push([],['Ventilation and ideal dilution assumptions',result.metrics.assumptions],
        ['Whole-house outdoor metrics',JSON.stringify(result.metrics.wholeHouse)],
        ['Zone','Outdoor (L/s)','Transfer (L/s)','Outdoor ACH (1/h)','Field evaluated (%)',
          'Area-weighted mean speed (m/s)','P10 (m/s)','P50 (m/s)','P90 (m/s)',
          'Ideal 90% removal (min)','Ideal 95% removal (min)','Ideal 99% removal (min)','Dilution limitation',
          'Normalized excess remaining at 7 days (%)']);
      for(const room of result.metrics.rooms)rows.push([room.zoneId,room.directOutsideLps,
        room.transferInflowLps,room.directOutsideACH,room.evaluatedAreaPct,room.meanSpeedMps,
        room.p10SpeedMps,room.p50SpeedMps,room.p90SpeedMps,room.dilution?.t90Minutes,
        room.dilution?.t95Minutes,room.dilution?.t99Minutes,room.dilution?.limitation,room.dilution?.remainingPctAtHorizon]);
      rows.push(['Metric findings',JSON.stringify(result.metrics.findings)]);
    }
    rows.push([], ['finding code', 'qualified path', 'severity', 'message']);
    for (const row of result.findings || []) rows.push([row.code, row.path, row.severity, row.message]);
    rows.push([], ['Original solver state (see JSON for full inventory and inputs)', JSON.stringify(result.solver)]);
    return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }
  function describeDisplay({ inventory, result, preview, previewError, error, busy, floorId, draft, wholeHouseOnly }) {
    const status = (code, message) => ({ code, message });
    if (busy) return status('running', result
      ? 'Comparing detached window options; the baseline map and saved Design remain unchanged.'
      : `Calculating the ${wholeHouseOnly ? 'whole-house' : 'selected'} network. Previous arrows are cleared until this run is verified.`);
    if (previewError) return status('unavailable', previewError);
    if (!inventory && error) return status('unavailable', error);
    if (!inventory) return status('not-prepared', wholeHouseOnly
      ? 'Run whole-house airflow uses every room across all registered floors of the current Design. Review flow inputs; no airflow has been calculated.'
      : 'Use whole house to select existing rooms and estimate volumes, or Prepare inventory for manual selection. No airflow has been calculated.');
    if (!inventory.rooms.length) return status('empty', 'No rooms are available to study. Add and place rooms in Design → Layout, then prepare inventory again.');
    if (!result) return status('not-run', draft.zones.length
      ? 'No current airflow result. Review room volumes, air density and enabled opening inputs, then Run scenario. Blank values are unknown, not zero.'
      : wholeHouseOnly ? 'Whole-house inventory only. Review inputs, then Run whole-house airflow; rooms are included automatically.'
        : 'Inventory only — select Room to add in Scenario, rooms & opening inputs. Supply its clear volume and air density, then add and explicitly enable compatible openings.');
    if (result.status === 'blocked') return status('blocked',
      'No flow calculated: inputs are needed. Each issue is listed once in Findings below. Review Scenario, rooms & opening inputs, then run again.');
    if (result.status !== 'converged' || !result.balanced || result.solver?.converged !== true)
      return status('diagnostic', 'No trusted flow arrows: the solver did not produce a balanced result. Review its findings and residuals; diagnostic numbers are not a ventilation assessment.');
    const rows = (preview?.openingRows || []).filter(row => row.inScope && row.selected);
    if (!rows.length && !result.zones.some(zone => zone.roomRef?.floorId === floorId))
      return status('other-floor', 'The selected network is on another floor. Choose its Preview floor to see the result; the analytical room selection is unchanged.');
    if (result.planField) {
      const field = result.planField, cells = (preview?.fieldRows || []).filter(cell => cell.inScope);
      if (!cells.length) return status('field-unavailable', 'The pressure-network result is available, but no velocity field can be shown here. Review Findings and the 2D model inputs; the network tables remain available.');
      if (cells.every(cell => cell.speedMps === 0))
        return status('zero-flow', 'The selected network has a computed zero-velocity potential field on this floor. Blue cells are known zero; no direction arrows are expected. This does not predict single-sided exchange.');
      return status(field.status === 'partial' ? 'field-partial' : 'result',
        `${cells.length} computed depth-averaged velocity cells and ${rows.filter(row => row.directionVector).length} signed opening-flow arrows. ` +
        'The color scale uses this result’s actual m/s values. This reduced potential-flow estimate is not validated CFD or measured occupant-level velocity.' +
        (field.status === 'partial' ? ' Some regions are unavailable; review Findings.' : ''));
    }
    if (!rows.length || rows.every(row => row.m3s === 0))
      return status('zero-flow', 'Converged selected network: zero net flow on this floor, so no flow arrows are expected. Review enabled links and signed pressure forcing. A single opening does not model single-sided exchange.');
    const arrows = rows.filter(row => row.directionVector).length;
    return status('result', arrows
      ? `${arrows} signed opening-flow arrows shown. Exact m³/s, aperture-mean speed and room balances are in the result tables; these are not room airspeeds or CFD.`
      : 'Signed connection results are available in the tables. Dashed manual connections show supplied anchors, not a measured airflow path or an invented physical opening.');
  }
  function createController(bridge, runtime = root, options = {}) {
    const wholeHouseOnly = options.wholeHouseOnly === true;
    if (!bridge?.getProject || !bridge?.getDrawingScene)
      throw new Error('Airflow needs the HomePlanner project bridge with getDrawingScene(). Reload the workbench.');
    const foundation = () => {
      const value = runtime.HomePlannerAirflow;
      if (!value?.normalizeScenario || !value?.discover || !value?.compare)
        throw new Error('Load building-physics.js and planner-airflow.js before preparing or editing airflow.');
      return value;
    };
    let project = bridge.getProject(), inventory = null, result = null, preview = null, windowStudy = null, coverageBand = null;
    let displayFloorId = null;
    let busy = false, error = '', previewError = '', message = wholeHouseOnly
      ? options.getWeatherEstimate ? 'Every room on every registered floor is included. Run prepares weather-assisted inputs with labelled assumptions; no room selection is needed.'
        : 'Every room on every registered floor is included automatically. Review explicit flow inputs, then run.'
      : 'Prepare geometry, then add the rooms and openings you want to study.';
    let generation = 0, serial = 0, runner = null, disposed = false, timer = null, rejectCancelled = null;
    let weatherFetching = false;
    function weatherSourceKey(value) {
      return canonical({ site: value.site, weather: value.environment?.weather ?? null,
        account: options.getWeatherContextKey?.() ?? null });
    }
    let observedWeatherKey = weatherSourceKey(project);
    const projects = new Map(), listeners = new Set();
    const nextId = prefix => `${prefix}-${++serial}`;
    const newScenario = label => ({ version: 1, id: nextId('scenario'), label, densityKgM3: null,
      planField: { enabled: true, spacingM: .5 }, zones: [], links: [] });
    function session() {
      if (!projects.has(project.id)) {
        const draft = newScenario('Scenario 1');
        projects.set(project.id, { selected: draft.id, drafts: new Map([[draft.id, draft]]), history: [], baseline: null,
          preparedInputs: new Map(), weatherEstimates: new Map() });
      }
      return projects.get(project.id);
    }
    const draft = () => session().drafts.get(session().selected);
    session();
    const notify = () => { if (!disposed) listeners.forEach(listener => listener(getState())); };
    function clearTimer() { if (timer !== null) (runtime.clearTimeout || root.clearTimeout)(timer); timer = null; }
    function cancelWork() {
      generation++; clearTimer();
      if (rejectCancelled) rejectCancelled(new Error('Cancelled.'));
      rejectCancelled = null;
      if (busy) { try { runner?.cancel(); } catch (_) { /* Token still prevents publication. */ } }
      busy = false; weatherFetching = false;
    }
    function invalidate(text) {
      cancelWork(); result = null; preview = null; windowStudy = null; error = ''; previewError = ''; if (text) message = text;
    }
    function buildPreview() {
      preview = null; previewError = '';
      const display = runtime.HomePlannerAirflowDisplay;
      if (!inventory) return;
      if (!display?.createView || !display?.createInventoryView) {
        previewError = 'Plan renderer unavailable. Load planner-airflow-display.js, then prepare again. Native inputs and evidence tables remain available; no WebGL is required.';
        return;
      }
      try {
        const floorId = inventory.floors.length ? displayFloorId || project.activeFloorId : null;
        preview = result ? display.createView(result, { floorId })
          : display.createInventoryView(inventory, { floorId });
      } catch (cause) { previewError = `Plan preview unavailable: ${cause.message} Review the tables or choose another preview floor; no geometry was clipped or guessed.`; }
    }
    function adopt(nextProject, nextInventory = null) {
      const switched = nextProject.id !== project.id;
      const changed = !switched && inventory && nextInventory &&
        inventory.physicalFingerprint !== nextInventory.physicalFingerprint;
      const navigated = nextProject.activeFloorId !== project.activeFloorId;
      const nextWeatherKey = weatherSourceKey(nextProject);
      const weatherChanged = nextWeatherKey !== observedWeatherKey &&
        (weatherFetching || session().weatherEstimates.has(session().selected));
      observedWeatherKey = nextWeatherKey;
      if (switched || changed || weatherChanged) invalidate(switched
        ? 'Project changed. Session scenarios restored; prepare this project explicitly.'
        : weatherChanged ? 'Site, saved weather or applied version changed. Refresh the weather-assisted estimate; previous inputs were retained but output is stale.'
          : 'Physical inputs changed (including usable area or modeled operation). Previous output is stale; review clear volumes/free areas and run again.');
      project = nextProject; session();
      if (switched || !project.floors.some(floor => floor.id === displayFloorId)) displayFloorId = null;
      if (switched) inventory = null;
      else if (nextInventory) inventory = nextInventory;
      if (changed || navigated) buildPreview();
      return { switched, changed };
    }
    function capture() {
      try {
        const nextProject = bridge.getProject();
        const scene = frozen(copy(bridge.getDrawingScene()));
        const nextInventory = foundation().discover(scene);
        if (nextInventory.projectId !== nextProject.id) throw new Error('Project and drawing scene identities disagree. Reload the project bridge.');
        adopt(nextProject, nextInventory);
        inventory = nextInventory;
        return { scene, inventory: nextInventory };
      } catch (cause) {
        invalidate('Physical inputs could not be verified. Current output revoked; prepare again.');
        inventory = null; error = cause.message || String(cause); notify(); throw cause;
      }
    }
    function sync() {
      if (disposed) return false;
      try {
        const nextProject = bridge.getProject();
        if (nextProject.id !== project.id) adopt(nextProject);
        else if (inventory || busy || result) capture();
        else adopt(nextProject);
        notify(); return true;
      } catch (cause) {
        invalidate('Project inputs could not be verified. Output revoked; prepare again.');
        inventory = null; error = cause.message; notify(); return false;
      }
    }
    const unsubscribe = bridge.subscribe?.(sync);
    function getState() {
      const data = session();
      return {
        projectId: project.id, revision: project.revision, floorId: displayFloorId || project.activeFloorId,
        activeFloorId: project.activeFloorId, wholeHouseOnly,
        floors: (project.floors || []).map(floor => ({ id: floor.id, name: floor.name })),
        selectedScenarioId: data.selected,
        scenarios: [...data.drafts].map(([id, value]) => ({ id, label: value.label || id })),
        draft: copy(draft()), inventory, result, preview, windowStudy, busy, error, previewError, message,
        preparedInputs: data.preparedInputs.get(data.selected) || null,
        projectWeather: runtime.HomePlannerAirflowInputs?.weather(project) || null,
        displayStatus: describeDisplay({ inventory, result, preview, previewError, error, busy,
          floorId: displayFloorId || project.activeFloorId, draft: draft(), wholeHouseOnly }),
        history: data.history.map(item => ({ id: item.id, label: item.result.scenario.label || item.result.scenario.id,
          status: item.result.status, revision: item.result.provenance.revision })),
        baselineId: data.baseline?.id || null,
        comparison: data.baseline && result ? foundation().compare(data.baseline.result, result) : null
      };
    }
    function attempt(action) {
      try {
        if (disposed) throw new Error('Airflow workbench is disposed.');
        // Forms stay usable before any geometry capture.
        if (bridge.getProject().id !== project.id) adopt(bridge.getProject());
        const value = action(); error = ''; notify(); return value;
      } catch (cause) { error = cause.message || String(cause); notify(); return null; }
    }
    function replaceDraft(value) {
      const normalized = foundation().normalizeScenario(value);
      if (canonical(normalized) !== canonical(draft())) {
        invalidate('Scenario changed. Run explicitly to update results.');
        session().drafts.set(session().selected, normalized); buildPreview();
      }
      return copy(normalized);
    }
    function edit(action) { return attempt(() => { const value = copy(draft()); action(value); return replaceDraft(value); }); }
    function lookup(collection, ref) {
      if (!inventory) throw new Error('Prepare inventory first. No geometry or outside adjacency is invented.');
      const value = inventory[collection].find(item => refKey(item.ref) === refKey(ref));
      if (!value) throw new Error('This exact floor/object reference is unavailable. Prepare inventory and choose again.');
      return value;
    }
    function endpoints(opening, value = draft()) {
      if (opening.adjacencyStatus !== 'known' || !opening.candidateAdjacency) return [];
      return opening.candidateAdjacency.map(candidate => candidate.kind === 'outside' ? 'outside'
        : value.zones.find(zone => refKey(zone.room) === refKey(candidate))?.id || null);
    }
    function selectScenario(id) {
      return attempt(() => {
        if (!session().drafts.has(id)) throw new Error('Choose an existing scenario.');
        if (session().selected !== id) { invalidate('Scenario selected. Run explicitly.'); session().selected = id; buildPreview(); }
        return true;
      });
    }
    function prepare() {
      if (wholeHouseOnly) return useWholeHouse();
      return attempt(() => {
        capture(); message = inventory.rooms.length
          ? `${inventory.rooms.length} rooms and ${inventory.openings.length} openings found. Geometry inventory only — no airflow analysis. Review the scenario inputs below.`
          : 'No room geometry found. Add and place rooms in Design → Layout, then prepare again; no airflow analysis was run.';
        buildPreview(); return inventory;
      });
    }
    function prepareHouse(captured, useAreas = false) {
      const inputs = runtime.HomePlannerAirflowInputs;
      if (!inputs?.build) throw new Error('Load planner-airflow-inputs.js to use whole-house plan inputs.');
      let prepared = inputs.build(captured.inventory, captured.scene, project, draft(),
        session().preparedInputs.get(session().selected));
      if (useAreas) prepared = inputs.useOpeningAreas(prepared);
      const estimate = session().weatherEstimates.get(session().selected);
      if (estimate) {
        if (estimate.sourceKey !== weatherSourceKey(project))
          throw new Error('Site, saved weather or applied version changed. Refresh the weather-assisted estimate before running; stale forcing was not used.');
        prepared = inputs.estimateWeather(prepared, captured.inventory, captured.scene, estimate,
          session().preparedInputs.get(session().selected)?.weatherEstimate);
      }
      replaceDraft(prepared.scenario);
      session().preparedInputs.set(session().selected, frozen(prepared));
      return prepared;
    }
    function useWholeHouse(useAreas = false) {
      return attempt(() => {
        const prepared = prepareHouse(capture(), useAreas);
        message = `Whole house selected: ${prepared.scenario.zones.length} rooms, ${prepared.scenario.links.length} links. ` +
          `${prepared.volumes.filter(row => row.volumeM3 !== null).length} plan-volume estimates; manual overrides retained. ` +
          (options.getWeatherEstimate ? 'Run prepares missing weather-assisted flow inputs together. Manual overrides are optional.'
            : 'Review remaining flow inputs, then Run scenario.');
        buildPreview(); return prepared;
      });
    }
    async function estimateWeather(mode, terrain, acknowledged = false, envelopeMode = 'constant') {
      let token;
      try {
        if (disposed) throw new Error('Airflow workbench is disposed.');
        if (acknowledged !== true) throw new Error('Review and accept the weather, terrain and opening-loss assumptions first.');
        const inputs = runtime.HomePlannerAirflowInputs;
        if (!inputs?.estimateWeather || !inputs.terrains[terrain] || !options.getWeatherEstimate)
          throw new Error('Weather-assisted transport or reviewed terrain is unavailable. Supply explicit scenario inputs instead.');
        invalidate('Preparing a weather-assisted whole-house estimate. Previous scenario inputs are kept until a current response is verified.');
        const captured = capture(), sourceKey = weatherSourceKey(project), scenarioKey = canonical(draft());
        const projectId = project.id, selected = session().selected;
        const saved = mode === 'saved' ? copy(project.environment?.weather ?? null) : null;
        if (mode === 'saved' && !saved) throw new Error('No saved weather dataset. Import weather or explicitly fetch current Site weather.');
        const sample = saved ? inputs.weatherRecord(saved) : undefined;
        busy = true; weatherFetching = true; token = ++generation; notify();
        const cancelled = new Promise((_, reject) => { rejectCancelled = reject; });
        const timeout = new Promise((_, reject) => {
          timer = (runtime.setTimeout || root.setTimeout)(() =>
            reject(new Error('Weather input calculation timed out. Previous scenario inputs were kept.')), 30000);
        });
        const output = await Promise.race([options.getWeatherEstimate(mode, sample), cancelled, timeout]);
        if (disposed || token !== generation) return null;
        const latest = capture();
        if (token !== generation || project.id !== projectId || selected !== session().selected ||
            sourceKey !== weatherSourceKey(project) || scenarioKey !== canonical(draft()) ||
            latest.inventory.physicalFingerprint !== captured.inventory.physicalFingerprint) return null;
        if (mode === 'current' && !output?.weather)
          throw new Error('Current weather calculation returned no wind/atmosphere record. Previous inputs were kept.');
        const estimate = { ...copy(output), weather: mode === 'saved' ? saved : copy(output.weather),
          terrain, envelopeMode, sourceMode: mode, acknowledged: true, sourceKey };
        const previous = session().preparedInputs.get(selected);
        const prepared = inputs.estimateWeather(inputs.build(captured.inventory, captured.scene, project, draft(), previous),
          captured.inventory, captured.scene, estimate, previous?.weatherEstimate);
        foundation().normalizeScenario(prepared.scenario);
        clearTimer(); rejectCancelled = null; busy = false; weatherFetching = false;
        replaceDraft(prepared.scenario);
        session().weatherEstimates.set(selected, frozen(estimate));
        session().preparedInputs.set(selected, frozen(prepared));
        message = 'Weather inputs prepared with reviewed assumptions. Running all rooms on all floors; remaining unknowns stay visible.';
        notify();
        return await run();
      } catch (cause) {
        if (token !== undefined && (disposed || token !== generation)) return null;
        clearTimer(); rejectCancelled = null; busy = false; weatherFetching = false;
        error = cause.message || String(cause);
        message = 'Weather-assisted estimate not applied. Previous scenario inputs were kept; no atmospheric or pressure fallback was generated.';
        buildPreview(); notify(); return null;
      }
    }
    async function runWithWeather(terrain = 'open', source = 'auto', refresh = false,
      envelopeMode = wholeHouseOnly ? 'per-floor' : 'constant') {
      try {
        const captured = capture(), inputs = runtime.HomePlannerAirflowInputs;
        if (!captured.inventory.rooms.length)
          throw new Error('No current room geometry. Place rooms in Design; no weather request or airflow calculation was made.');
        const value = inputs.build(captured.inventory, captured.scene, project, draft(),
          session().preparedInputs.get(session().selected)).scenario;
        const estimate = session().weatherEstimates.get(session().selected);
        const missing = value.densityKgM3 == null || value.links.some(link => link.enabled !== false &&
          [link.cd, link.freeAreaM2, link.pressurePa].some(number => number == null));
        if (!refresh && (estimate && estimate.sourceKey === weatherSourceKey(project) && estimate.terrain === terrain &&
            estimate.envelopeMode === envelopeMode &&
            (source === 'auto' || estimate.sourceMode === source) ||
            !estimate && !missing)) return run();
        let mode = source, savedIssue = null;
        if (source === 'auto') {
          try {
            inputs.weatherRecord(project.environment?.weather);
            mode = 'saved';
          } catch (cause) { mode = 'current'; savedIssue = cause.message; }
        }
        const output = await estimateWeather(mode, terrain, true, envelopeMode);
        if (savedIssue && output) {
          const prepared = session().preparedInputs.get(session().selected);
          if (prepared) session().preparedInputs.set(session().selected, frozen({ ...copy(prepared),
            issues: [...prepared.issues, { message: `Current Site weather used because saved weather was not applicable: ${savedIssue}` }] }));
          notify();
        }
        return output;
      } catch (cause) { error = cause.message || String(cause); buildPreview(); notify(); return null; }
    }
    async function run() {
      let token;
      try {
        if (disposed) throw new Error('Airflow workbench is disposed.');
        cancelWork();
        const captured = capture();
        if (wholeHouseOnly || session().preparedInputs.has(session().selected)) prepareHouse(captured);
        const scenario = foundation().normalizeScenario(draft());
        const scenarioKey = canonical(scenario), projectId = project.id;
        if (!runtime.HomePlannerAirflowRunner?.createRunner)
          throw new Error('Airflow worker runner unavailable. Load planner-airflow-runner.js and enable Workers; there is no main-thread fallback.');
        if (!runner) runner = runtime.HomePlannerAirflowRunner.createRunner(runtime);
        result = null; preview = null; windowStudy = null; error = ''; busy = true; token = ++generation;
        message = `Running an explicit ${wholeHouseOnly ? 'whole-house' : 'selected-network'} pressure calculation in a worker…`;
        buildPreview(); notify();
        const timeoutMs = 120000;
        const timeout = new Promise((_, reject) => {
          timer = (runtime.setTimeout || root.setTimeout)(() => {
            if (token === generation) {
              reject(new Error('Airflow worker timed out. Review numerical field spacing or retry; no fallback result was generated.'));
              try { runner.cancel(); } catch (_) { /* Timeout already rejects. */ }
            }
          }, timeoutMs);
        });
        const cancelled = new Promise((_, reject) => { rejectCancelled = reject; });
        const output = await Promise.race([runner.run({ scene: captured.scene, scenario,
          expectedPhysicalFingerprint: captured.inventory.physicalFingerprint }), timeout, cancelled]);
        if (disposed || token !== generation) return null;
        clearTimer(); rejectCancelled = null;
        // Re-read actual geometry, not revision or a supplied cache fingerprint, at publication.
        const latest = capture();
        if (token !== generation || project.id !== projectId || canonical(draft()) !== scenarioKey ||
            latest.inventory.physicalFingerprint !== captured.inventory.physicalFingerprint) { notify(); return null; }
        if (output?.kind !== 'AirflowResult' || output.provenance?.projectId !== projectId ||
            output.provenance.physicalFingerprint !== captured.inventory.physicalFingerprint ||
            canonical(output.scenario) !== scenarioKey)
          throw new Error('Worker returned a mismatched snapshot. Result discarded; reload the worker and retry.');
        busy = false; result = frozen(copy(output));
        const history = session().history;
        history.push({ id: nextId('snapshot'), result });
        if (history.length > HISTORY_LIMIT) history.shift();
        message = result.status === 'converged' && result.balanced ? `Converged ${wholeHouseOnly ? 'whole-house' : 'selected-network'} result. Not CFD.`
          : result.status === 'blocked' ? 'Inputs needed before airflow can be calculated. Review Findings below.'
            : `${readableValue(result.status)}: diagnostic only — not a balanced ventilation assessment. Review Findings below.`;
        buildPreview(); notify(); return result;
      } catch (cause) {
        if (token !== undefined && (disposed || token !== generation)) return null;
        clearTimer(); rejectCancelled = null; busy = false; result = null; preview = null;
        error = cause.message || String(cause); message = 'No current result. Correct inputs or worker availability and run again.';
        buildPreview(); notify(); return null;
      }
    }
    async function compareWindows(minimum=null,maximum=null) {
      let token;
      try{
        sync();
        if(!result?.balanced||result.status!=='converged')throw new Error('Run a balanced current whole-house scenario before comparing windows.');
        if(disposed||busy)throw new Error('Finish or cancel the active study first.');
        if(!runtime.HomePlannerBridge?.createController||!runtime.HomePlannerModel)
          throw new Error('Shared command validation is unavailable; no window geometry was guessed.');
        if(minimum!==null||maximum!==null)foundation().metrics.coverage(result,minimum,maximum);
        const captured=capture(),source=copy(project),scenario=copy(draft()),scenarioKey=canonical(scenario),baseline=result;
        const inputs=runtime.HomePlannerAirflowInputs,previous=session().preparedInputs.get(session().selected);
        const estimate=session().weatherEstimates.get(session().selected);
        const proposals=inputs.windowCandidates(captured.scene,runtime.HomePlannerModel);
        if(!proposals.candidates.length)throw new Error('No open, physically hosted windows can be compared. Open intended windows explicitly and run again.');
        if(!runner)runner=runtime.HomePlannerAirflowRunner.createRunner(runtime);
        cancelWork();token=++generation;busy=true;error='';windowStudy=null;
        const study={status:'running',minimumMps:minimum,maximumMps:maximum,
          baselineFingerprint:baseline.provenance.inputFingerprint,rows:[],findings:proposals.findings,
          assumptions:['Detached sampled same-host moves and 25%/50% width increases, validated through the existing Design command. No saved geometry is changed.',
            'Same boundary inputs and weather sample as the baseline; manual aerodynamic-area and forcing overrides are retained.',
            'Compare conditional potential-field coverage and network flow, not a guaranteed optimum, turbulent mixing or year-round comfort.',
            'Offsets are measured from the oriented host wall start. Structural, regulatory, manufacturer and professional review remain necessary.']};
        const cancelled=new Promise((_,reject)=>{rejectCancelled=reject;});
        const timeout=new Promise((_,reject)=>{
          timer=(runtime.setTimeout||root.setTimeout)(()=>{
            if(token===generation){reject(new Error('Window comparison exceeded its ten-minute budget; no completed recommendation study was published.'));runner.cancel();}
          },600000);
        });
        let live=copy(source.legacy);
        const detached=runtime.HomePlannerBridge.createController({
          capture:()=>copy(live),restore:value=>{live=copy(value);},render:()=>{}
        },runtime.HomePlannerModel);
        const baselineCoverage=minimum!==null?foundation().metrics.coverage(baseline,minimum,maximum):[];
        function summary(output,coverage){
          const rooms=output.metrics.rooms,area=rooms.reduce((sum,room)=>sum+room.evaluatedAreaM2,0);
          return {outsideLps:output.metrics.wholeHouse.directOutsideLps,
            outdoorACH:output.metrics.wholeHouse.directOutsideACH,
            t95Minutes:output.metrics.wholeHouse.t95AllRoomsMinutes,
            dilutionStatus:output.metrics.status==='partial'?'unavailable':
              rooms.some(room=>room.dilution?.limitation)?'no-replacement-path':'available',
            evaluatedAreaM2:area,
            coveragePct:coverage.length&&area>0?rooms.reduce((sum,room)=>sum+
              (coverage.find(row=>row.zoneId===room.zoneId)?.withinPct||0)*room.evaluatedAreaM2,0)/area:null};
        }
        study.baseline=summary(baseline,baselineCoverage);
        for(const [index,proposal] of proposals.candidates.entries()){
          if(disposed||token!==generation)return null;
          message=`Comparing window option ${index+1} of ${proposals.candidates.length} in a worker; Design remains unchanged.`;
          notify();
          let scene,candidateProject;
          try{
            detached.replaceProject(source);
            detached.execute({type:'select-floor',id:proposal.openingRef.floorId});
            detached.execute({type:'update-window',id:proposal.openingRef.entityId,
              offsetM:proposal.offsetM,widthM:proposal.widthM});
            candidateProject=detached.getProject();scene=detached.getDrawingScene();
          }catch(cause){
            study.rows.push({...proposal,status:'invalid-geometry',message:cause.message});
            continue;
          }
          const candidateInventory=foundation().discover(scene);
          let prepared=inputs.build(candidateInventory,scene,candidateProject,scenario,previous);
          if(estimate)prepared=inputs.estimateWeather(prepared,candidateInventory,scene,estimate,previous?.weatherEstimate);
          const output=await Promise.race([runner.run({scene,scenario:prepared.scenario,
            expectedPhysicalFingerprint:candidateInventory.physicalFingerprint}),cancelled,timeout]);
          if(disposed||token!==generation)return null;
          const latest=capture();
          if(token!==generation||project.id!==source.id||canonical(draft())!==scenarioKey||
            latest.inventory.physicalFingerprint!==captured.inventory.physicalFingerprint)return null;
          const row={...proposal,status:output.status,
            operatingFreeAreaM2:output.links.find(link=>refKey(link.openingRef)===refKey(proposal.openingRef))?.effectiveAreaM2??null};
          if(!output.balanced||output.status!=='converged'){
            row.message='Candidate did not produce a balanced flow result; no improvement is asserted.';
          }else{
            const coverage=minimum!==null?foundation().metrics.coverage(output,minimum,maximum):[];
            row.result=summary(output,coverage);
            const sameArea=Math.abs(row.result.evaluatedAreaM2-study.baseline.evaluatedAreaM2)<1e-7&&
              output.metrics.rooms.every(room=>Math.abs(room.evaluatedAreaM2-
                (baseline.metrics.rooms.find(base=>base.zoneId===room.zoneId)?.evaluatedAreaM2??-1))<1e-7);
            row.coverageDeltaPct=sameArea&&row.result.coveragePct!==null&&study.baseline.coveragePct!==null
              ?row.result.coveragePct-study.baseline.coveragePct:null;
            row.outdoorDeltaLps=row.result.outsideLps-study.baseline.outsideLps;
            row.roomChanges=output.metrics.rooms.map(room=>{
              const base=baseline.metrics.rooms.find(base=>base.zoneId===room.zoneId);
              const candidateBand=coverage.find(item=>item.zoneId===room.zoneId)?.withinPct;
              const baseBand=baselineCoverage.find(item=>item.zoneId===room.zoneId)?.withinPct;
              return {roomRef:room.roomRef,outdoorDeltaLps:room.directOutsideLps-base.directOutsideLps,
                coverageDeltaPct:Math.abs(room.evaluatedAreaM2-base.evaluatedAreaM2)<1e-7&&
                  candidateBand!=null&&baseBand!=null?candidateBand-baseBand:null,
                fieldStatus:room.fieldStatus,fieldMessage:room.fieldMessage,
                t95Minutes:room.dilution?.t95Minutes??null,dilution:room.dilution};
            });
            row.message=!sameArea?'Field availability changed; coverage delta is not comparable. Inspect unavailable rooms.'
              :row.coverageDeltaPct>0?'Increased sampled speed-band coverage under this scenario; review room-level trade-offs.'
                :row.outdoorDeltaLps>1e-6?'Increased modelled outdoor inflow under this scenario; no coverage improvement is established.'
                  :'No improvement established for this sample; a larger aperture or same-facade move is not guaranteed to improve flow.';
          }
          study.rows.push(row);
        }
        clearTimer();rejectCancelled=null;busy=false;study.status='complete';windowStudy=frozen(study);
        message=`Compared ${study.rows.length} sampled window options. Current Design and baseline result are unchanged.`;
        notify();return windowStudy;
      }catch(cause){
        if(token!==undefined&&(disposed||token!==generation))return null;
        clearTimer();rejectCancelled=null;busy=false;windowStudy=null;error=cause.message||String(cause);
        message='Window comparisons unavailable. Baseline evidence was not replaced by guessed improvements.';
        notify();return null;
      }
    }
    function exportData(kind) {
      return attempt(() => {
        sync();
        const BlobClass = runtime.Blob || root.Blob;
        if (!BlobClass) throw new Error('Local Blob downloads are unavailable in this browser.');
        let text, mime;
        if (kind === 'scenario') { text = JSON.stringify(draft(), null, 2); mime = 'application/json'; }
        else {
          if (!result || busy) throw new Error('Run the current scenario before exporting current evidence.');
          if (kind === 'json') {
            const evidence={...result,...(windowStudy?{windowStudy}:{})};
            if(coverageBand)evidence.speedBandCoverage={...coverageBand,source:'User-selected exploratory speed target; not thermal-comfort compliance.',
              rooms:foundation().metrics.coverage(result,coverageBand.minimumMps,coverageBand.maximumMps)};
            text = JSON.stringify(evidence, null, 2); mime = 'application/json';
          }
          else if (kind === 'csv') { text = csv(result); mime = 'text/csv;charset=utf-8'; }
          else if (kind === 'svg' && preview?.svg) { text = preview.svg; mime = 'image/svg+xml'; }
          else throw new Error('Choose JSON, CSV, or an available SVG preview.');
        }
        return { blob: new BlobClass([text], { type: mime }),
          fileName: `airflow-${kind === 'scenario' ? 'scenario' : 'evidence'}.${kind === 'scenario' ? 'json' : kind}` };
      });
    }
    return {
      getState, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      sync, prepare, run, exportData, useWholeHouse, estimateWeather, runWithWeather, compareWindows,
      setCoverageBand(minimumMps,maximumMps){
        return attempt(()=>{
          coverageBand=null;
          if(minimumMps!==null&&maximumMps!==null){
            if(!result)throw new Error('Run current airflow before recording coverage evidence.');
            foundation().metrics.coverage(result,minimumMps,maximumMps);
            coverageBand={minimumMps,maximumMps};
          }
          return true;
        });
      },
      setDisplayFloor(id) {
        return attempt(() => {
          if (!project.floors.some(floor => floor.id === id)) throw new Error('Choose a registered display floor.');
          displayFloorId = id; buildPreview(); return true;
        });
      },
      openAll(kind) {
        return attempt(() => {
          const captured = capture();
          if (!['door', 'window'].includes(kind)) throw new Error('Choose doors or windows.');
          const candidates = inventory.openings.filter(opening => operationCommand(opening.kind) === `update-${kind}`);
          const openings = candidates.filter(opening => captured.scene.scenes.find(floor => floor.floorId === opening.ref.floorId)
            ?.walls.some(wall => wall.id === opening.wallRef?.entityId && !wall.removed &&
              wall.openings.some(item => item.id === opening.ref.entityId)));
          if (!openings.length) throw new Error(`No modeled ${kind}s are available in the current house.`);
          if (!bridge.execute) throw new Error('Physical opening editing is unavailable.');
          bridge.execute({ type: 'set-opening-operations', openings: openings.map(opening => copy(opening.ref)), openFraction: 1 });
          sync(); message = `${openings.length} ${kind}s opened across all floors in one Undoable project edit. ` +
            (openings.length !== candidates.length ? `${candidates.length - openings.length} unresolved ${kind}s could not be edited; repair their hosts in Design. ` : '') +
            'Run whole-house airflow again; windows/doors alone do not guarantee through-flow.';
          notify(); return true;
        });
      },
      useOpeningAreaEstimates() { return useWholeHouse(true); },
      useProjectWeather() {
        return attempt(() => {
          const weather = runtime.HomePlannerAirflowInputs?.weather(bridge.getProject());
          if (!weather) throw new Error('Load planner-airflow-inputs.js to read saved project weather.');
          message = weather.message; return weather;
        });
      },
      cancel() { invalidate('Cancelled. No new result was published.'); buildPreview(); notify(); },
      clearResult() {
        invalidate('Result cleared. Scenario inputs and inventory are retained; Run scenario to recalculate.');
        buildPreview(); notify();
      },
      setDraft(patch) {
        const prepared = session().preparedInputs.get(session().selected);
        const changed = edit(value => {
          Object.assign(value, patch);
          if (Object.hasOwn(patch, 'densityKgM3') && patch.densityKgM3 !== null && prepared?.weatherEstimate &&
              !Object.hasOwn(patch, 'sources'))
            value.sources = { ...(value.sources || {}), densityKgM3: 'User-supplied constant density override; document its applicable state.' };
        });
        if (changed && prepared?.weatherEstimate && Object.hasOwn(patch, 'densityKgM3')) {
          const next = copy(prepared); next.weatherEstimate.densityManaged = false;
          session().preparedInputs.set(session().selected, frozen(next)); notify();
        }
        return changed;
      },
      invalidateWeatherSelection() {
        invalidate('Weather source or estimate assumptions changed. Run explicitly to update the whole-house estimate.');
        buildPreview(); notify();
      },
      replaceDraft(value) { return attempt(() => replaceDraft(value)); },
      selectScenario,
      addScenario(label = 'New scenario', clone = false) {
        return attempt(() => {
          if (session().drafts.size >= SCENARIO_LIMIT) throw new Error(`Keep at most ${SCENARIO_LIMIT} session scenarios per project.`);
          const value = clone ? { ...copy(draft()), id: nextId('scenario'), label } : newScenario(label);
          const normalized = foundation().normalizeScenario(value), id = value.id;
          const prepared = clone && session().preparedInputs.get(session().selected);
          const estimate = clone && session().weatherEstimates.get(session().selected);
          if (prepared) session().preparedInputs.set(id, frozen({ ...copy(prepared), scenario: normalized }));
          if (estimate) session().weatherEstimates.set(id, estimate);
          session().drafts.set(id, normalized); selectScenario(id); return id;
        });
      },
      renameScenario(label) { return edit(value => { value.label = label; }); },
      deleteScenario(id, confirmed = false) {
        return attempt(() => {
          if (!confirmed) throw new Error('Confirm deletion of this session scenario.');
          if (!session().drafts.has(id)) throw new Error('Scenario no longer exists.');
          if (session().drafts.size === 1) throw new Error('Keep at least one scenario.');
          if (session().selected === id) selectScenario([...session().drafts.keys()].find(key => key !== id));
          session().drafts.delete(id); session().preparedInputs.delete(id); session().weatherEstimates.delete(id); return true;
        });
      },
      importScenario(text, append = false) {
        return attempt(() => {
          if (typeof text !== 'string' || text.length > IMPORT_LIMIT) throw new Error(`Scenario JSON must be text under ${IMPORT_LIMIT} characters.`);
          const value = foundation().normalizeScenario(JSON.parse(text));
          if (!append) {
            const replaced = replaceDraft(value);
            session().preparedInputs.delete(session().selected);
            session().weatherEstimates.delete(session().selected);
            return replaced;
          }
          if (session().drafts.size >= SCENARIO_LIMIT) throw new Error('Scenario limit reached; delete a session scenario first.');
          const id = nextId('scenario');
          session().drafts.set(id, value); selectScenario(id); return copy(value);
        });
      },
      addRoom(ref) {
        return edit(value => {
          const room = lookup('rooms', ref);
          value.zones.push({ id: nextId('room'), room: copy(room.ref), volumeM3: null, volumeSource: null });
        });
      },
      updateZone(id, patch) {
        return edit(value => {
          const zone = value.zones.find(item => item.id === id);
          if (!zone) throw new Error('Zone no longer exists.');
          if (Object.hasOwn(patch, 'volumeM3') && !Object.hasOwn(patch, 'volumeSource') &&
              session().preparedInputs.get(session().selected)?.volumes.some(row => row.zoneId === id))
            zone.volumeSource = 'User-supplied clear-volume override';
          Object.assign(zone, patch);
        });
      },
      removeZone(id) {
        const value = edit(value => { value.zones = value.zones.filter(item => item.id !== id); });
        if (value) { session().preparedInputs.delete(session().selected); notify(); }
        return value;
      },
      openingEndpoints(ref) { return attempt(() => endpoints(lookup('openings', ref))); },
      addOpening(ref) {
        return edit(value => {
          const opening = lookup('openings', ref), pair = endpoints(opening, value);
          if (pair.length !== 2 || pair.some(id => id === null))
            throw new Error('Add both physically adjacent rooms first. Unknown adjacency cannot be replaced by outside.');
          value.links.push({ id: nextId('opening'), kind: 'opening', opening: copy(opening.ref),
            from: pair[0], to: pair[1], enabled: false, freeAreaM2: null, cd: null, pressurePa: null, notes: null });
        });
      },
      addManual() {
        return edit(value => value.links.push({ id: nextId('manual'), kind: 'manual',
          enabled: false, freeAreaM2: null, cd: null, pressurePa: null, openFraction: null, notes: null }));
      },
      updateLink(id, patch) {
        const value = edit(value => {
          const link = value.links.find(item => item.id === id);
          if (!link) throw new Error('Link no longer exists.');
          if (Object.hasOwn(patch, 'freeAreaM2') && !Object.hasOwn(patch, 'notes') &&
              session().preparedInputs.get(session().selected)?.openingAreas.some(row => row.linkId === id && row.applied))
            link.notes = 'User-supplied operating free-area override';
          Object.assign(link, patch);
        });
        const prepared = session().preparedInputs.get(session().selected);
        if (value && prepared && Object.hasOwn(patch, 'enabled')) {
          const next = copy(prepared);
          next.openingStates = (next.openingStates || []).filter(row => row.linkId !== id);
          session().preparedInputs.set(session().selected, frozen(next)); notify();
        }
        if (value && prepared?.weatherEstimate && ['cd', 'pressurePa'].some(name => Object.hasOwn(patch, name))) {
          const next = copy(prepared), row = next.weatherEstimate.links.find(row => row.id === id);
          if (row) for (const name of ['cd', 'pressurePa']) if (Object.hasOwn(patch, name)) delete row[name];
          session().preparedInputs.set(session().selected, frozen(next)); notify();
        }
        return value;
      },
      removeLink(id) {
        const value = edit(value => { value.links = value.links.filter(item => item.id !== id); });
        if (value) { session().preparedInputs.delete(session().selected); notify(); }
        return value;
      },
      setAnchor(id, side, field, value) {
        return edit(scenario => {
          if (!['from', 'to'].includes(side) || !['floorId', 'x', 'y', 'z'].includes(field))
            throw new Error('Choose an explicit anchor floor or coordinate.');
          const link = scenario.links.find(item => item.id === id);
          if (link?.kind !== 'manual') throw new Error('Only manual links have authored anchors.');
          link.anchors ||= {}; link.anchors[side] ||= {};
          if (field === 'floorId') link.anchors[side].floorId = value || null;
          else { link.anchors[side].point ||= {}; link.anchors[side].point[field] = numeric(value); }
        });
      },
      applyOperation(ref, fraction, confirmed = false) {
        return attempt(() => {
          if (!confirmed) throw new Error('Confirm the modeled-operation change. It mutates the physical project, not just this scenario.');
          capture();
          const opening = lookup('openings', ref), value = numeric(fraction);
          if (value === null || value < 0 || value > 1) throw new Error('Modeled open fraction must be explicitly between 0 and 1.');
          if (!bridge.execute || !operationCommand(opening.kind))
            throw new Error('This opening cannot be edited here. Use Design → Layout to edit its modeled operation.');
          bridge.execute({ type: 'set-opening-operations', openings: [copy(opening.ref)], openFraction: value });
          sync(); message = 'Modeled operation changed explicitly. Undo is available in Design. Review free area and run again.';
          return true;
        });
      },
      pinBaseline(id) {
        return attempt(() => {
          const snapshot = session().history.find(item => item.id === id);
          if (!snapshot) throw new Error('Choose an available result snapshot.');
          session().baseline = snapshot; return true;
        });
      },
      clearBaseline() { session().baseline = null; notify(); },
      dispose() {
        cancelWork(); disposed = true; runner?.dispose(); unsubscribe?.();
        listeners.clear(); projects.clear(); inventory = result = preview = null;
      }
    };
  }

  function mount(doc = root.document, runtime = doc?.defaultView || root, planner = runtime.HomePlanner, options = {}) {
    const wholeHouseOnly = options.wholeHouseOnly === true;
    const host = doc?.getElementById('workspaceAirflow');
    if (!host || host.homePlannerAirflow) return host?.homePlannerAirflow || null;
    let controller;
    try { controller = createController(planner, runtime, options); }
    catch (cause) { host.textContent = cause.message; return null; }
    const el = (tag, text = '', className = '') => {
      const node = doc.createElement(tag); node.textContent = text; if (className) node.className = className; return node;
    };
    const action = (text, id, callback) => {
      const node = el('button', text); node.type = 'button'; if (id) node.id = id;
      node.addEventListener('click', callback); return node;
    };
    const section = title => {
      const node = el('details'); node.append(el('summary', title)); return node;
    };
    let fieldSerial = 0, speedMinimum = null, speedMaximum = null;
    function field(parent, label, value, callback, options = null, type = 'text', id = '', help = '') {
      const wrapper = el('label', label), input = el(options ? 'select' : 'input');
      input.id = id || `hp-airflow-field-${++fieldSerial}`; wrapper.htmlFor = input.id;
      if (options) {
        for (const [key, text] of options) { const option = el('option', text); option.value = key; input.append(option); }
        if (value != null && value !== '' && !options.some(([key]) => key === value)) {
          const option = el('option', 'Unavailable — retained selection'); option.value = value; input.append(option);
        }
      } else { input.type = type; if (type === 'number') { input.step = 'any'; input.inputMode = 'decimal'; input.placeholder = 'Not supplied'; } }
      if (type === 'checkbox') input.checked = value === true; else input.value = value ?? '';
      input.addEventListener('change', () => {
        const restore = () => { if (type === 'checkbox') input.checked = value === true; else input.value = value ?? ''; };
        try {
          if (type === 'number' && input.validity?.badInput) throw new TypeError('Enter a complete finite decimal number.');
          if (callback(type === 'checkbox' ? input.checked : input.value) === null) restore();
        }
        catch (cause) { restore(); showError(`${cause.message} Change was not applied.`); }
      });
      wrapper.append(input);
      if (help) {
        const note = el('small', help, 'hp-airflow-input-help'); note.id = `${input.id}-help`;
        input.setAttribute('aria-describedby', note.id); wrapper.append(note);
      }
      parent.append(wrapper); return input;
    }
    const showError = text => { error.textContent = text; error.hidden = !text; };
    host.classList.add('hp-airflow');
    const header = el('div', '', 'hp-airflow-header');
    header.append(el('h2', 'Airflow workbench'), el('p', 'Optional pressure network + 2D velocity estimate · Not CFD or measured room airspeed. No airflow inputs are needed to export a floor plan.', 'hp-airflow-warning'));
    const toolbar = el('div', '', 'hp-airflow-toolbar');
    const wholeHouse = action('Use whole house', 'hp-airflow-whole-house', () => {
      if (controller.useWholeHouse()) settings.open = true;
    });
    const prepare = action('Prepare inventory', 'hp-airflow-prepare', () => {
      if (controller.prepare()) settings.open = true;
    });
    let estimateTerrain = 'open', estimateSource = 'auto', estimateEnvelope = 'per-floor';
    const weatherAssisted = wholeHouseOnly && typeof options.getWeatherEstimate === 'function';
    const run = action(wholeHouseOnly ? 'Run whole-house airflow' : 'Run scenario', 'hp-airflow-run', () =>
      weatherAssisted ? controller.runWithWeather(estimateTerrain, estimateSource, false, estimateEnvelope) : controller.run());
    const cancel = action('Cancel', 'hp-airflow-cancel', () => controller.cancel());
    const clear = action('Clear result', 'hp-airflow-clear', () => controller.clearResult());
    const reviewInputs = action(weatherAssisted ? 'Review optional overrides' : 'Review scenario inputs', 'hp-airflow-inputs', () => {
      settings.open = true; settings.children[0].focus();
    });
    const status = el('p', '', 'hp-airflow-status'); status.id = 'hp-airflow-status'; status.setAttribute('role', 'status');
    const error = el('p', '', 'hp-airflow-error'); error.id = 'hp-airflow-error'; error.setAttribute('role', 'alert'); error.hidden = true;
    if (!wholeHouseOnly) toolbar.append(wholeHouse, prepare);
    toolbar.append(run, cancel, clear, reviewInputs);
    const openDoors = action('Open all doors', 'hp-airflow-open-doors', () => controller.openAll('door'));
    const openWindows = action('Open all windows', 'hp-airflow-open-windows', () => controller.openAll('window'));
    toolbar.append(openDoors, openWindows);
    const topFields = el('div', '', 'hp-airflow-top-fields');
    const weatherSetup = el('div', '', 'hp-airflow-weather-setup');
    if (weatherAssisted) {
      weatherSetup.append(el('p', 'Run fills missing flow inputs using the latest complete saved weather, or explicitly fetches current weather at the applied Site. Fetch sends coordinates to Open-Meteo. Manual values and physical opening operation are retained.'),
        el('p', 'Estimate presets: per-floor rectangular low-rise wind approximation, with step shelter, inter-floor interference and turbulence omitted; unscreened-orifice Cd 0.65; geometric opening areas; selected terrain and an assumed open-country weather reference. Wind only, not validated for stepped houses or calibrated CFD. By running, you accept the selected labelled assumptions.'));
      const advanced = section('Weather source & estimate assumptions');
      field(advanced, 'Weather source', estimateSource, value => { estimateSource = value; controller.invalidateWeatherSelection(); }, [
        ['auto', 'Reuse saved weather; otherwise fetch current Site weather'],
        ['saved', 'Latest complete saved record (not current weather)'],
        ['current', 'Explicitly fetch current Site weather']
      ], 'text', 'hp-airflow-weather-source');
      field(advanced, 'Assumed site terrain (not inferred from location)', estimateTerrain, value => { estimateTerrain = value; controller.invalidateWeatherSelection(); },
        Object.entries(runtime.HomePlannerAirflowInputs.terrains).map(([key, value]) => [key, value.label]),
        'text', 'hp-airflow-weather-terrain');
      field(advanced, 'Exterior wind-pressure method', estimateEnvelope, value => { estimateEnvelope = value; controller.invalidateWeatherSelection(); }, [
        ['per-floor', 'Per-floor rectangular approximation (step effects omitted)'],
        ['constant', 'Strict constant rectangular whole-building envelope']
      ], 'text', 'hp-airflow-weather-envelope');
      advanced.append(action('Refresh weather inputs & run', 'hp-airflow-weather-refresh', () =>
        controller.runWithWeather(estimateTerrain, estimateSource, true, estimateEnvelope)));
      weatherSetup.append(advanced);
    }
    const scenarioSelect = field(topFields, 'Scenario', '', id => controller.selectScenario(id), [], 'text', 'hp-airflow-scenario');
    const floorSelect = field(topFields, wholeHouseOnly ? 'Display floor (analysis always includes all floors)' : 'Preview floor', '', id => {
      if (wholeHouseOnly) return controller.setDisplayFloor(id);
      if (!planner?.execute) throw new Error('Floor navigation requires the project bridge.');
      planner.execute({ type: 'select-floor', id });
    }, [], 'text', 'hp-airflow-floor');
    const preview = el('div', '', 'hp-airflow-preview'); preview.id = 'hp-airflow-preview';
    preview.setAttribute('role', 'region'); preview.setAttribute('aria-label', 'Airflow plan preview, with accessible result tables below');
    const displayStatus = el('p', '', 'hp-airflow-view-status'); displayStatus.id = 'hp-airflow-view-status';
    displayStatus.setAttribute('role', 'status');
    const requiredInputs = el('div', '', 'hp-airflow-required-inputs');
    requiredInputs.id = 'hp-airflow-required-inputs'; requiredInputs.hidden = true;
    requiredInputs.setAttribute('role', 'status');
    const legend = el('p', '', 'hp-airflow-legend');
    const settings = section(weatherAssisted ? 'Optional overrides: scenario, rooms & openings' : 'Scenario, rooms & opening inputs');
    const forms = el('div', '', 'hp-airflow-forms'); settings.append(forms);
    const findingsSection = section('Findings & limitations'), findings = el('ul');
    findingsSection.append(findings);
    const tablesSection = section('Room & opening result tables'), tables = el('div'); tablesSection.append(tables);
    const metricsHost=el('div','','hp-airflow-metrics');
    const evidence = section('Compare scenarios & download evidence'), evidenceBody = el('div'); evidence.append(evidenceBody);
    const expert = section('Technical details — scenario JSON import / export');
    const jsonLabel = el('label', 'Scenario JSON (maximum 1,000,000 characters; replacement is atomic)');
    const json = el('textarea'); json.id = 'hp-airflow-json'; json.rows = 8; json.maxLength = IMPORT_LIMIT;
    jsonLabel.htmlFor = json.id; jsonLabel.append(json);
    expert.append(jsonLabel, action('Replace current draft', 'hp-airflow-import', () => controller.importScenario(json.value)),
      action('Append as another scenario', '', () => controller.importScenario(json.value, true)),
      action('Export scenario JSON', '', () => download('scenario')));
    const links = el('div', '', 'hp-airflow-links');
    for (const [workspace, sectionName, label] of [['design', 'layout', 'Edit physical model in Design'],
      ['report', 'drawings', 'Open Report exports']]) {
      const link = el('a', label); link.href = `?workspace=${workspace}&section=${sectionName}`;
      link.dataset.workspace = workspace; link.dataset.section = sectionName; links.append(link);
    }
    const layout = el('div', '', 'hp-airflow-study-layout');
    const setup = el('aside', '', 'hp-airflow-study-setup');
    setup.setAttribute('aria-label', 'Airflow scenario setup');
    setup.append(settings);
    const map = el('section', '', 'hp-airflow-study-map');
    map.setAttribute('aria-label', 'Airflow preview and scenario controls');
    map.append(toolbar, el('p', 'Canvas D / W buttons toggle modeled doors / windows. Green means open. These and Open all edit the physical project; Undo is available. Run again to recalculate airflow.', 'hp-airflow-input-help'),
      weatherSetup, topFields, status, error, displayStatus, requiredInputs, preview, legend);
    layout.append(setup, map);
    host.replaceChildren(header, layout,
      metricsHost, findingsSection, tablesSection, evidence, expert, links);
    let imageURL = null, downloadURLs = new Set(), lastSVG = null, lastOpeningControls = '', formsKey = '', imageError = '', lastResult = null;
    function revokeDownloads() {
      for (const url of downloadURLs) runtime.URL.revokeObjectURL(url);
      downloadURLs.clear();
    }
    function download(kind) {
      const data = controller.exportData(kind);
      if (!data) return;
      try {
        const url = runtime.URL.createObjectURL(data.blob); downloadURLs.add(url);
        const anchor = el('a'); anchor.href = url; anchor.download = data.fileName;
        host.append(anchor); anchor.click(); anchor.remove();
        (runtime.setTimeout || root.setTimeout)(() => {
          if (downloadURLs.delete(url)) runtime.URL.revokeObjectURL(url);
        }, 1000);
      } catch (cause) { showError(`Download unavailable: ${cause.message}`); }
    }
    function selectOptions(select, values, selected) {
      select.replaceChildren(...values.map(([value, label]) => {
        const option = el('option', label); option.value = value; return option;
      })); select.value = selected;
    }
    const labelRef = referenceLabel;
    const plain = readableValue;
    const endpointLabel = (id, state) => id === 'outside' ? 'Outside'
      : state.draft.zones.some(zone => zone.id === id)
        ? labelRef(state.draft.zones.find(zone => zone.id === id).room, state) : id ? 'Unavailable room — repair endpoint' : 'Not selected';
    function renderForms(state) {
      const focus = doc.activeElement;
      const focusKey = forms.contains(focus) ? focus?.dataset?.control : null;
      const disclosures = [...forms.querySelectorAll('details')].map(node => node.open);
      const key = canonical({ draft: state.draft, selected: state.selectedScenarioId, inventory: state.inventory?.physicalFingerprint,
        floor: state.floorId, project: state.projectId, weather: state.projectWeather, wholeHouse: !!state.preparedInputs });
      if (key === formsKey) return;
      formsKey = key; forms.replaceChildren();
      const controls = el('div', '', 'hp-airflow-fields');
      field(controls, 'Scenario name', state.draft.label, label => controller.renameScenario(label));
      controls.append(action('New scenario', '', () => controller.addScenario()),
        action('Clone scenario', '', () => controller.addScenario(`${state.draft.label || 'Scenario'} copy`, true)),
        action('Delete scenario', '', () => {
          if (runtime.confirm?.('Delete this session-only scenario?'))
            controller.deleteScenario(state.selectedScenarioId, true);
        }));
      field(controls, 'Air density (kg/m³) · blank = unknown', state.draft.densityKgM3,
        value => controller.setDraft({ densityKgM3: numeric(value) }), null, 'number', '', wholeHouseOnly
          ? weatherAssisted ? 'Run calculates a sourced PsychroLib density from complete weather. This optional constant override is not measured indoor density.'
            : 'Enter a documented positive constant air density in kg/m³. Saved wind or location alone does not supply this value.'
          : inputHelp.densityKgM3);
      field(controls, 'Scenario notes / assumptions', state.draft.notes,
        value => controller.setDraft({ notes: value.trim() || null }));
      field(controls, 'Calculate a 2D potential-flow velocity estimate', state.draft.planField?.enabled === true,
        enabled => controller.setDraft({ planField: { ...(controller.getState().draft.planField || { spacingM: .5 }), enabled } }),
        null, 'checkbox', 'hp-airflow-field-enabled');
      field(controls, 'Maximum numerical field spacing (m)', state.draft.planField?.spacingM,
        value => controller.setDraft({ planField: { ...(controller.getState().draft.planField || { enabled: false }), spacingM: numeric(value) } }),
        null, 'number', 'hp-airflow-field-spacing');
      forms.append(el('p', 'The 2D field is a depth-averaged potential-flow estimate, not validated CFD. Its uniform depth is your declared clear room volume divided by the current usable floor area. It omits turbulence, jet mixing and furniture drag.'));
      const sources = section('Optional input sources');
      for (const name of ['densityKgM3', 'freeAreaM2', 'cd', 'pressurePa', 'openFraction'])
        field(sources, `${inputNames[name]} source`, state.draft.sources?.[name], value =>
          controller.setDraft({ sources: { ...(state.draft.sources || {}), [name]: value.trim() || null } }));
      forms.append(controls, sources, el('h3', wholeHouseOnly ? 'Whole-house rooms' : 'Selected rooms'));
      if (state.projectWeather) {
        const weather = section('Project wind reference');
        weather.append(el('p', state.projectWeather.message),
          action('Use project weather reference', 'hp-airflow-project-weather', () => controller.useProjectWeather()));
        forms.append(weather);
      }
      if (!wholeHouseOnly) {
        const roomChoices = [['', 'Choose an exact room on any floor'], ...(state.inventory?.rooms || [])
          .filter(room => !state.draft.zones.some(zone => refKey(zone.room) === refKey(room.ref)))
          .map(room => [refKey(room.ref), labelRef(room.ref, state)])];
        let roomChoice = '';
        field(forms, 'Room to add', '', value => { roomChoice = value; }, roomChoices);
        forms.append(action('Add room', 'hp-airflow-add-room', () => {
          if (!roomChoice) return showError('Choose a room first; prepare inventory if the list is empty.');
          const [floorId, entityId] = JSON.parse(roomChoice); controller.addRoom({ floorId, entityId });
        }));
      }
      for (const zone of state.draft.zones) {
        const row = el('fieldset', '', 'hp-airflow-fields');
        row.append(el('legend', labelRef(zone.room, state)));
        field(row, 'Clear room volume (m³) · blank = unknown', zone.volumeM3,
          value => controller.updateZone(zone.id, { volumeM3: numeric(value) }), null, 'number', '', inputHelp.volumeM3);
        field(row, 'Volume source / note', zone.volumeSource,
          value => controller.updateZone(zone.id, { volumeSource: value.trim() || null }));
        if (!wholeHouseOnly) {
          const refs = [['', 'Unknown / missing room'], ...(state.inventory?.rooms || [])
            .map(room => [refKey(room.ref), labelRef(room.ref, state)])];
          field(row, 'Exact room reference', refKey(zone.room), value => {
            const ref = value ? JSON.parse(value) : null;
            controller.updateZone(zone.id, { room: ref ? { floorId: ref[0], entityId: ref[1] } : null });
          }, refs);
          row.append(action('Remove room (retain links for repair)', '', () => controller.removeZone(zone.id)));
        }
        forms.append(row);
      }
      forms.append(el('h3', 'Selected opening links'), el('p',
        state.preparedInputs ? 'Whole-house selection includes known adjacent openings. Closed openings stay disabled; review remaining flow inputs.'
          : 'Add both adjacent rooms first. New manual selections are disabled until enabled.'));
      if (state.preparedInputs) forms.append(
        action('Use geometric opening areas (estimate)', 'hp-airflow-plan-areas', () => controller.useOpeningAreaEstimates()),
        el('p', 'Optional upper-bound areas from the current opening size and fraction; not verified aerodynamic free areas. Supplied values are preserved.'));
      if (!wholeHouseOnly) {
        let openingChoice = '';
        field(forms, 'Known opening to add', '', value => { openingChoice = value; }, [
          ['', 'Choose a known physical opening'], ...(state.inventory?.openings || [])
            .filter(opening => opening.adjacencyStatus === 'known' &&
              !state.draft.links.some(link => refKey(link.opening) === refKey(opening.ref)))
            .map(opening => [refKey(opening.ref), `${labelRef(opening.ref, state, 'openings')} (${opening.kind})`])
        ]);
        forms.append(action('Add opening link', 'hp-airflow-add-opening', () => {
          if (!openingChoice) return showError('Choose a known opening first. Unknown adjacency cannot be assumed exterior.');
          const [floorId, entityId] = JSON.parse(openingChoice); controller.addOpening({ floorId, entityId });
        }));
      }
      forms.append(action('Add explicit manual connection', 'hp-airflow-add-manual', () => controller.addManual()));
      const allEndpoints = [['', 'Choose endpoint explicitly'], ['outside', 'Outside'],
        ...state.draft.zones.map(zone => [zone.id, labelRef(zone.room, state)])];
      for (const link of state.draft.links) {
        const row = el('fieldset', '', 'hp-airflow-fields');
        row.append(el('legend', link.kind === 'manual' ? `Manual connection ${state.draft.links.indexOf(link) + 1}` : labelRef(link.opening, state, 'openings')));
        const opening = state.inventory?.openings.find(item => refKey(item.ref) === refKey(link.opening));
        const compatible = opening?.adjacencyStatus === 'known' ? opening.candidateAdjacency.map(candidate =>
          candidate.kind === 'outside' ? 'outside' : state.draft.zones.find(zone => refKey(zone.room) === refKey(candidate))?.id) : [];
        const endpoints = link.kind === 'manual' ? allEndpoints : allEndpoints.filter(([id]) => !id || compatible.includes(id));
        for (const side of ['from', 'to']) field(row, `${side === 'from' ? 'From' : 'To'} zone (positive flow orientation)`,
          link[side], value => controller.updateLink(link.id, { [side]: value || null }), endpoints);
        row.append(action('Reverse from / to orientation', '', () =>
          controller.updateLink(link.id, { from: link.to ?? null, to: link.from ?? null })));
        row.append(el('p', 'Reversing endpoints does not change the supplied forcing sign. Review signed pressure explicitly.'));
        field(row, 'Enabled — include this link', link.enabled, value => controller.updateLink(link.id, { enabled: value }), null, 'checkbox');
        if (link.enabled === undefined) row.append(
          el('p', 'Enablement is unspecified, not disabled. Explicitly enable the link or set it disabled.'),
          action('Set link explicitly disabled', '', () => controller.updateLink(link.id, { enabled: false })));
        for (const [key, label] of [['freeAreaM2', 'Operating free area (m²)'], ['cd', 'Discharge coefficient (0 < Cd ≤ 1)'],
          ['pressurePa', 'Signed from → to forcing (Pa)']])
          field(row, `${label} · blank = unknown`, link[key],
            value => controller.updateLink(link.id, { [key]: numeric(value) }), null, 'number', '', inputHelp[key]);
        field(row, 'Link notes / assumptions', link.notes,
          value => controller.updateLink(link.id, { notes: value.trim() || null }));
        if (link.kind === 'opening') {
          const current = opening?.operation?.openFraction;
          row.append(el('p', `Compiled gross area: ${plain(opening?.grossAreaM2)} m². Modeled open fraction: ${plain(current)}. ` +
            `Area cap: ${plain(current != null && opening?.grossAreaM2 != null ? current * opening.grossAreaM2 : null)} m² (read-only).`));
          if (current === 0) row.append(el('p', 'Modeled closed: positive free area is blocked. Explicitly edit modeled operation, set zero area, or disable.', 'hp-airflow-warning'));
          if (current == null) field(row, 'Unknown modeled state: explicit scenario open fraction (0–1)',
            link.openFraction, value => controller.updateLink(link.id, { openFraction: numeric(value) }), null, 'number');
          else if (link.openFraction != null) {
            row.append(el('p', `Retained scenario fraction: ${link.openFraction}; it cannot override the model.`),
              action('Clear retained scenario fraction', '', () => controller.updateLink(link.id, { openFraction: null })));
          }
          const operation = section('Edit modeled operation — physical project change');
          let nextFraction = '';
          field(operation, 'New modeled open fraction (0–1; affects every scenario)', '', value => { nextFraction = value; }, null, 'number');
          const apply = action('Apply operation to model…', '', () => {
            if (runtime.confirm?.(`Change physical modeled operation from ${plain(current)} to ${nextFraction || 'unknown'}? This edits the project for every scenario. It does not derive free area.`))
              controller.applyOperation(link.opening, nextFraction, true);
          });
          apply.disabled = !opening || !operationCommand(opening.kind) || !planner?.execute;
          operation.append(apply, el('p', 'This edits the exact opening on its own floor without changing the active Design floor. Undo is available. Unsupported or unresolved openings need repair in Design.'));
          row.append(operation);
        } else {
          row.append(el('p', 'Manual intent only: no shaft, penetration, containment or buoyancy is inferred. All anchor coordinates are absolute site-local metres.'));
          field(row, 'Explicit manual operating fraction (0–1)', link.openFraction,
            value => controller.updateLink(link.id, { openFraction: numeric(value) }), null, 'number');
          for (const side of ['from', 'to']) {
            field(row, `${side} anchor floor`, link.anchors?.[side]?.floorId,
              value => controller.setAnchor(link.id, side, 'floorId', value),
              [['', 'Choose registered floor'], ...state.floors.map(floor => [floor.id, floor.name])]);
            for (const axis of ['x', 'y', 'z']) field(row, `${side} anchor ${axis} (absolute site-local m)`,
              link.anchors?.[side]?.point?.[axis], value => controller.setAnchor(link.id, side, axis, value), null, 'number');
          }
        }
        row.append(action('Remove link', '', () => controller.removeLink(link.id))); forms.append(row);
      }
      // Restore keyboard position after controlled form updates; disclosure state is retained separately.
      [...forms.querySelectorAll('input,select,button')].forEach((node, index) => { node.dataset.control = String(index); });
      [...forms.querySelectorAll('details')].forEach((node, index) => { node.open = disclosures[index] || false; });
      if (focusKey) forms.querySelector(`[data-control="${focusKey}"]`)?.focus();
    }
    function table(title, columns, rows) {
      const region = el('div', '', 'hp-airflow-table-region'); region.tabIndex = 0;
      region.setAttribute('role', 'region'); region.setAttribute('aria-label', title);
      const node = el('table'), head = el('thead'), header = el('tr'), body = el('tbody');
      node.append(el('caption', title));
      columns.forEach(([label]) => { const cell = el('th', label); cell.scope = 'col'; header.append(cell); });
      head.append(header);
      let page = 0;
      function paint() {
        body.replaceChildren();
        for (const row of rows.slice(page * 100, (page + 1) * 100)) {
          const tr = el('tr'); columns.forEach(([, getter]) => {
            const value = getter(row);
            tr.append(el('td', plain(value), typeof value === 'number' ? 'hp-airflow-number' : ''));
          }); body.append(tr);
        }
      }
      node.append(head, body); region.append(node); paint();
      if (rows.length > 100) {
        const caption = el('p'), previous = action('Previous rows', '', () => { page--; update(); });
        const next = action('Next rows', '', () => { page++; update(); });
        function update() {
          paint(); previous.disabled = page === 0; next.disabled = (page + 1) * 100 >= rows.length;
          caption.textContent = `Rows ${page * 100 + 1}–${Math.min((page + 1) * 100, rows.length)} of ${rows.length}; exports retain all cells.`;
        }
        region.append(caption, previous, next); update();
      }
      return region;
    }
    function render(state) {
      status.textContent = readableMessage(state.message, state);
      displayStatus.textContent = readableMessage(state.displayStatus.message, state);
      displayStatus.setAttribute('data-state', state.displayStatus.code);
      showError([...new Set([state.error, state.previewError, imageError].filter(Boolean))].map(text => readableMessage(text, state)).join(' '));
      run.disabled = state.busy; cancel.disabled = !state.busy; prepare.disabled = state.busy;
      wholeHouse.disabled = state.busy;
      openDoors.disabled = state.busy || !planner?.execute;
      openWindows.disabled = state.busy || !planner?.execute;
      clear.disabled = !state.result && !state.busy;
      host.setAttribute('aria-busy', String(state.busy));
      selectOptions(scenarioSelect, state.scenarios.map(item => [item.id, item.label]), state.selectedScenarioId);
      selectOptions(floorSelect, state.floors.map(item => [item.id, item.name]), state.floorId);
      const svg = state.preview?.svg || null;
      const openingControls = canonical([state.busy, (state.inventory?.openings || [])
        .map(opening => [opening.ref, opening.operation.openFraction])]);
      const focusedOpening = doc.activeElement?.dataset?.openingKey;
      if (svg !== lastSVG || openingControls !== lastOpeningControls) {
        if (imageURL) runtime.URL.revokeObjectURL(imageURL);
        imageURL = null; imageError = ''; lastSVG = svg; lastOpeningControls = openingControls; preview.replaceChildren();
        if (svg) {
          const failed = message => {
            imageError = `Plan image unavailable: ${message}. Use the result tables below, then Prepare inventory to retry.`;
            preview.replaceChildren(el('p', imageError)); showError(imageError);
            if (imageURL) runtime.URL.revokeObjectURL(imageURL);
            imageURL = null; lastSVG = undefined;
          };
          try {
            imageURL = runtime.URL.createObjectURL(new runtime.Blob([svg], { type: 'image/svg+xml' }));
            const image = el('img'); image.src = imageURL;
            image.alt = state.result?.planField ? 'Computed 2D depth-averaged potential-flow velocity field, physical walls and openings. Not validated CFD; exact values and assumptions are in the tables.'
              : state.result ? 'Symbolic airflow opening directions on this floor. Read exact signed results in the tables below.'
              : 'Prepared room and opening inventory. No flow has been calculated and no flow arrows are shown.';
            image.addEventListener('error', () => { if (preview.contains(image)) failed('the SVG could not load'); });
            const canvas = el('div', '', 'hp-airflow-opening-canvas');
            canvas.setAttribute('style', `--airflow-plan-ratio:${state.preview.planAspectRatio || 1040/820}`);
            canvas.append(image);
            for (const row of state.preview?.operationTargets || []) {
              const opening = state.inventory?.openings.find(opening => refKey(opening.ref) === refKey(row.openingRef));
              if (!row.planPoint || !opening || !operationCommand(opening.kind)) continue;
              const isOpen = opening.operation.openFraction > 0;
              const label = `${isOpen ? 'Close' : 'Open'} ${labelRef(opening.ref, state, 'openings')} (edits project; Undo available)`;
              const button = action(opening.kind === 'window' ? 'W' : 'D', '', () =>
                controller.applyOperation(opening.ref, isOpen ? 0 : 1, true));
              button.className = 'hp-airflow-opening-control';
              button.dataset.openingKey = refKey(opening.ref);
              button.setAttribute('style', `left:${row.planPoint.x * 100}%;top:${row.planPoint.y * 100}%`);
              button.title = label; button.setAttribute('aria-label', label);
              button.setAttribute('aria-pressed', String(isOpen)); button.disabled = state.busy;
              canvas.append(button);
            }
            preview.append(canvas);
            if (focusedOpening) {
              const replacement = Array.from(canvas.querySelectorAll('button'))
                .find(button => button.dataset.openingKey === focusedOpening);
              replacement?.focus();
            }
          } catch (cause) { failed(cause.message); }
        }
      }
      if (!svg) preview.textContent = readableMessage(state.previewError || state.displayStatus.message, state);
      showError([...new Set([state.error, state.previewError, imageError].filter(Boolean))].map(text => readableMessage(text, state)).join(' '));
      legend.textContent = state.preview?.legend ? state.preview.legend.map(item =>
        readableMessage(typeof item === 'string' ? item : item.label || item.message, state)).join(' · ')
        : 'Symbolic diagram, not a physical-scale drawing. Unknown inputs are never replaced with defaults.';
      if (!state.result) revokeDownloads();
      renderForms(state);
      findings.replaceChildren();
      const currentFindings = visibleFindings(state);
      for (const finding of currentFindings) findings.append(el('li', finding));
      requiredInputs.replaceChildren();
      requiredInputs.hidden = state.result?.status !== 'blocked';
      if (!requiredInputs.hidden) {
        const needed = currentFindings.filter(message => message.startsWith('Needed to run'));
        const list = el('ul');
        for (const message of needed.slice(0, 5)) list.append(el('li', message.replace(/^Needed to run — /, '')));
        requiredInputs.append(el('strong', 'No velocity heatmap: required physical inputs are missing or invalid.'), list,
          el('p', needed.length > 5 ? `${needed.length} inputs need review across the house. All are listed in Findings & limitations below.`
            : 'The plan shows geometry only, not zero airflow. Supply these inputs and run again.'),
          action('Review required flow inputs', 'hp-airflow-review-required', () => {
            settings.open = true; settings.children[0].focus(); findingsSection.open = true;
          }));
      }
      if (state.result && state.result !== lastResult && (!state.result.balanced || state.result.planField?.status === 'unavailable')) {
        findingsSection.open = true; settings.open = true;
      }
      lastResult = state.result;
      const expandedRooms = new Set([...metricsHost.querySelectorAll('details')]
        .filter(node => node.dataset.roomKey && node.open).map(node => node.dataset.roomKey));
      tables.replaceChildren();metricsHost.replaceChildren();
      if(state.result?.metrics?.rooms.length){
        const metrics=state.result.metrics,summary=metrics.wholeHouse;
        const metricsSection=section('Coverage, ventilation & ideal dilution');
        metricsSection.open=true;
        metricsSection.append(el('p',`Whole-house outdoor inflow: ${plain(summary.directOutsideLps)} L/s · ${plain(summary.directOutsideACH)} outdoor ACH. Internal transfer is not counted as outdoor air.`),
          el('p','Choose your exploratory speed band to calculate area coverage. There is no universal optimal-home speed threshold; temperature, humidity, activity and occupant control also matter. The field is depth-averaged, not occupant-height comfort evidence.'));
        const targets=el('div','','hp-airflow-fields');
        field(targets,'Exploratory minimum speed (m/s)',speedMinimum,value=>{
          speedMinimum=numeric(value);controller.setCoverageBand(speedMinimum,speedMaximum);
        },null,'number','hp-airflow-coverage-min');
        field(targets,'Exploratory maximum speed (m/s)',speedMaximum,value=>{
          speedMaximum=numeric(value);controller.setCoverageBand(speedMinimum,speedMaximum);
        },null,'number','hp-airflow-coverage-max');
        metricsSection.append(targets);
        let coverage=[];
        if(speedMinimum!==null&&speedMaximum!==null){
          try{
            if(!runtime.HomePlannerAirflow?.metrics?.coverage)throw new Error('Local coverage calculator is unavailable; reload the analysis assets.');
            coverage=runtime.HomePlannerAirflow.metrics.coverage(state.result,speedMinimum,speedMaximum);
          }catch(cause){metricsSection.append(el('p',cause.message,'hp-airflow-error'));}
        }
        const selected=metrics.rooms.map(room=>({...room,coverage:coverage.find(row=>row.zoneId===room.zoneId)}));
        const area=selected.reduce((sum,room)=>sum+room.evaluatedAreaM2,0);
        const total=selected.reduce((sum,room)=>sum+(room.usableAreaM2||0),0);
        metricsSection.append(el('p',`Field-evaluated usable area: ${plain(total?100*area/total:null)}%. Unavailable areas are unknown, never zero speed or passing coverage.`));
        if(coverage.length)metricsSection.append(el('p',`Whole-house selected-band coverage over evaluated area: ${plain(area?selected.reduce((sum,room)=>sum+(room.coverage.withinPct||0)*room.evaluatedAreaM2,0)/area:null)}%. Band: ${speedMinimum}–${speedMaximum} m/s; user-selected exploratory target, not a standard.`));
        metricsSection.append(el('h3','Ideal multizone dilution reference — not actual full flushing'),
          ...metrics.assumptions.map(text=>el('p',text)),
          el('p','Seven days is a calculation horizon, not a recommended airing duration. No solved inflow means no replacement in this steady reference, even if it is run for longer. Repeated names with different R keys identify separate modelled spaces, not duplicate rows.'),
          el('p',`All rooms reach 95% removal in this reference: ${metrics.status==='partial'?'Unavailable — see metric finding':
            metrics.rooms.some(room=>room.dilution?.limitation)?'Not achievable with current flows — some zones have no replacement inflow or outdoor-air supply path':
              summary.t95AllRoomsMinutes===null?'Not reached within seven days':`${plain(summary.t95AllRoomsMinutes)} minutes`}.`),
          ...metrics.findings.map(finding=>el('p',finding.message,'hp-airflow-error')));
        metricsSection.append(el('h3','Room details'),
          el('p','Expand a room for its ventilation, coverage, dilution and numerical evidence. Each section contains only that room; whole-house summaries remain above.'));
        for (const room of selected) {
          const label = labelRef(room.roomRef, state);
          const detail = section(`${label} — airflow details`);
          detail.dataset.roomKey = refKey(room.roomRef);
          detail.open = expandedRooms.has(detail.dataset.roomKey);
          const zone = state.result.zoneResults.find(row => row.id === room.zoneId);
          const model = state.result.planField?.rooms.find(row => row.zoneId === room.zoneId);
          const values = [
            ['Outdoor air (L/s)', room.directOutsideLps],
            ['Transfer air (L/s)', room.transferInflowLps],
            ['Outdoor ACH (1/h)', room.directOutsideACH],
            ['Field-evaluated area (%)', room.evaluatedAreaPct],
            ['Within chosen band (%)', room.coverage?.withinPct ?? (coverage.length ? 'Unavailable field' : 'Choose speed band')],
            ['Below band (%)', room.coverage?.belowPct], ['Above band (%)', room.coverage?.abovePct],
            ['Area-weighted mean (m/s)', room.meanSpeedMps], ['P10 (m/s)', room.p10SpeedMps],
            ['P50 (m/s)', room.p50SpeedMps], ['P90 (m/s)', room.p90SpeedMps],
            ['Field limitation', room.fieldMessage ? readableMessage(room.fieldMessage, state) : room.fieldStatus],
            ['90% removal (minutes)', dilutionTime(room.dilution, 90)],
            ['95% removal (minutes)', dilutionTime(room.dilution, 95)],
            ['99% removal (minutes)', dilutionTime(room.dilution, 99)],
            ['Dilution explanation', dilutionReason(room.dilution)],
            ['Excess remaining at seven days (%)', room.dilution?.remainingPctAtHorizon]
          ];
          if (zone) values.push(
            ['Clear volume (m³)', zone.volumeM3], ['Pressure (Pa)', zone.pressurePa],
            ['Pressure gauge', zone.gauge || state.result.components.find(component => component.zoneIds.includes(zone.id))?.gauge],
            ['Inflow (m³/s)', zone.inflowM3s], ['Outflow (m³/s)', zone.outflowM3s],
            ['Residual (m³/s)', zone.netOutflowM3s], ['Mass residual (kg/s)', zone.massResidualKgS],
            ['No active connections', zone.sealed], ['Only one connection', zone.deadEnd],
            ['Connected to outside', zone.connectedToOutside]);
          if (model) values.push(['Usable area (m²)', model.usableAreaM2],
            ['Uniform model depth (m)', model.modelDepthM]);
          detail.append(table(`${label} — ventilation, coverage & ideal dilution`,
            [['Metric', row => row[0]], ['Value', row => row[1]]], values));
          metricsSection.append(detail);
        }
        const improve=section('Test window position & size improvements');
        improve.append(el('p','Explicitly compare detached same-wall position and width options with the current solved forcing. This does not edit Design, fetch new weather, open windows, or guarantee an optimal home. Choose a speed band above for coverage comparisons; without it, only ventilation and ideal dilution metrics are compared.'));
        const compare=action('Compare window improvements','hp-airflow-compare-windows',()=>controller.compareWindows(speedMinimum,speedMaximum));
        compare.disabled=state.busy||!state.result.balanced;
        improve.append(compare);
        if(state.windowStudy){
          improve.open=true;
          const study=state.windowStudy;
          improve.append(el('p',study.minimumMps===null?'No speed target supplied for this study; no coverage gain is asserted.'
            :`This completed comparison used the exploratory ${study.minimumMps}–${study.maximumMps} m/s band.`),
            ...study.assumptions.map(text=>el('p',text)));
          const rows=study.rows.slice().sort((a,b)=>(b.coverageDeltaPct??-Infinity)-(a.coverageDeltaPct??-Infinity)||
            (b.outdoorDeltaLps??-Infinity)-(a.outdoorDeltaLps??-Infinity));
          improve.append(table('Sampled window options — compared to the unchanged baseline, not automatically applied',[
            ['Window',row=>labelRef(row.openingRef,state,'openings')],['Change',row=>row.kind],
            ['Offset from host start (m)',row=>row.offsetM],['Width (m)',row=>row.widthM],['Height (m)',row=>row.heightM],
            ['Geometric area (sq ft)',row=>row.grossAreaSqFt],['Operating free area used (m²)',row=>row.operatingFreeAreaM2],
            ['Outdoor inflow gain (L/s)',row=>row.outdoorDeltaLps],['Coverage gain (percentage points)',row=>row.coverageDeltaPct??'Not comparable / target absent'],
            ['All rooms 95% dilution (minutes)',row=>!row.result||row.result.dilutionStatus==='unavailable'?'Unavailable':
              row.result.dilutionStatus==='no-replacement-path'?'Not achievable — no replacement-air path':
                row.result.t95Minutes??'Not reached within seven days'],
            ['Status / trade-off',row=>row.message||row.status]
          ],rows));
          const skipped=el('ul');
          for(const finding of study.findings)skipped.append(el('li',`${labelRef(finding.openingRef,state,'openings')}: ${finding.message}`));
          improve.append(skipped);
          for(const row of rows.filter(row=>row.roomChanges)){
            const rooms=section(`${labelRef(row.openingRef,state,'openings')} · ${row.kind} · ${plain(row.widthM)} m wide at ${plain(row.offsetM)} m — all-room trade-offs`);
            rooms.append(table('Room-level conditional changes',[
              ['Room',room=>labelRef(room.roomRef,state)],['Outdoor inflow change (L/s)',room=>room.outdoorDeltaLps],
              ['Coverage change (percentage points)',room=>room.coverageDeltaPct??'Unavailable / target absent'],
              ['95% reference dilution (minutes)',room=>dilutionTime(room.dilution,95)],
              ['Field limitation',room=>room.fieldMessage?readableMessage(room.fieldMessage,state):room.fieldStatus]
            ],row.roomChanges));improve.append(rooms);
          }
        }
        metricsSection.append(improve);
        metricsHost.append(metricsSection);
      }
      if (state.inventory) {
        const roomRows = (state.preview?.roomRows || state.result?.zoneResults ||
          state.inventory.rooms.map(room => ({ ...room, roomRef: room.ref }))).map(row => {
          if (state.result) return row;
          const zone = state.draft.zones.find(zone => refKey(zone.room) === refKey(row.roomRef));
          return { ...row, selected: !!zone, volumeM3: zone?.volumeM3 ?? null };
        });
        const openingRows = (state.preview?.openingRows || state.result?.flowResults ||
          state.inventory.openings.map(opening => ({ ...opening, openingRef: opening.ref }))).map(row => {
          if (state.result) return row;
          const link = state.draft.links.find(link => refKey(link.opening) === refKey(row.openingRef));
          return { ...row, selected: !!link, from: link?.from, to: link?.to,
            state: link ? link.enabled === false ? 'disabled' : 'not-run' : 'not-selected' };
        });
        const metric = (row, key) => row[key] ?? (row.selected === false || !state.result && !row.selected
          ? 'Not selected' : !state.result ? 'Not run' : state.result.status === 'blocked' ? 'Not calculated — inputs needed'
            : 'Unavailable — see Findings');
        tables.append(el('p', state.result
          ? `${plain(state.result.status)} · ${state.result.balanced ? 'Balanced selected network' : state.result.status === 'blocked' ? 'No flow calculated' : 'DIAGNOSTIC ONLY — not balanced'}`
          : wholeHouseOnly ? 'Not run — whole-house inventory. Review explicit flow inputs before calculating.'
            : 'Not run — inventory only. Select rooms and supply inputs before calculating.'),
          ...(!state.result?.metrics?.rooms.length ? [table('Rooms — Direct outside inflow ACH; not complete fresh-air delivery or a mixing estimate.', [
            ['Plan key', row => row.shortKey], ['Room', row => labelRef(row.roomRef, state)],
            ['Selected', row => row.selected ?? !!row.solverId],
            ['Clear volume (m³)', row => row.volumeM3 ?? (row.selected ? 'Needed to run' : 'Not supplied')], ['Pressure (Pa)', row => metric(row, 'pressurePa')],
            ['Pressure gauge', row => row.gauge || state.result?.components.find(component => component.zoneIds.includes(row.id))?.gauge],
            ['Inflow (m³/s)', row => metric(row, 'inflowM3s')], ['Outflow (m³/s)', row => metric(row, 'outflowM3s')],
            ['Direct outside inflow (m³/s)', row => metric(row, 'directOutsideInflowM3s')],
            ['Transfer inflow (m³/s)', row => metric(row, 'transferInflowM3s')],
            ['Direct outside ACH (1/h)', row => metric(row, 'directOutsideInflowACH')],
            ['Residual (m³/s)', row => metric(row, 'netOutflowM3s')], ['Mass residual (kg/s)', row => metric(row, 'massResidualKgS')],
            ['No active connections', row => row.sealed], ['Only one connection', row => row.deadEnd],
            ['Connected to outside', row => row.connectedToOutside]
          ], roomRows)] : []),
          table('Links — signed flow relative to authored from → to orientation', [
            ['Plan key', row => row.shortKey], ['Opening / connection', row => row.openingRef ? labelRef(row.openingRef, state, 'openings') : 'Manual connection'],
            ['From', row => endpointLabel(row.from, state)], ['To', row => endpointLabel(row.to, state)], ['State', row => row.state],
            ['Signed flow (m³/s)', row => metric(row, 'm3s')], ['Aperture-mean speed (m/s; NOT room airspeed)', row => row.meanOpeningSpeedMps ?? (row.effectiveAreaM2 === 0 ? 'Not applicable — zero area' : metric(row, 'meanOpeningSpeedMps'))],
            ['Free area (m²)', row => row.effectiveAreaM2], ['Numerical status', row => row.numericalStatus]
          ], openingRows));
        if (state.result?.planField) {
          tables.append(table('2D potential-flow cells — depth-averaged estimates, not measured room airspeeds', [
            ['Room', row => labelRef(row.roomRef, state)],
            ['Site x (m)', row => row.point.x], ['Site y (m)', row => row.point.y],
            ['x velocity estimate (m/s)', row => row.velocityMps.x], ['y velocity estimate (m/s)', row => row.velocityMps.y],
            ['Speed estimate (m/s)', row => row.speedMps], ['Conservation residual (m³/s)', row => row.conservationResidualM3s]
          ], state.preview?.fieldRows || state.result.planField.cells),
          ...(!state.result.metrics?.rooms.length ? [table('2D room model depths — declared volume divided by actual usable area', [
            ['Room', row => labelRef(row.roomRef, state)], ['Usable area (m²)', row => row.usableAreaM2],
            ['Uniform model depth (m)', row => row.modelDepthM], ['Field status', row => row.status], ['Reason', row => row.message ? readableMessage(row.message, state) : 'No reported limitation']
          ], state.result.planField.rooms)] : []));
        }
      } else tables.append(el('p', 'No current numerical result. Prepare inventory and run an explicit scenario.'));
      evidenceBody.replaceChildren();
      let baselineChoice = state.baselineId || '';
      field(evidenceBody, 'Baseline snapshot (session only)', baselineChoice, value => { baselineChoice = value; },
        [['', 'Choose a previous explicit run'], ...state.history.map(item =>
          [item.id, `${item.label} · ${item.status} · revision ${item.revision}`])]);
      evidenceBody.append(action('Pin baseline', 'hp-airflow-pin', () => controller.pinBaseline(baselineChoice)),
        action('Clear baseline', '', () => controller.clearBaseline()));
      if (state.comparison) {
        evidenceBody.append(el('p', state.comparison.comparable
          ? 'Comparable physical inputs and room set. Deltas are current minus baseline.'
          : `No numerical comparison: ${state.comparison.reasons.map(reason => ({
            'physical-inputs-changed': 'physical geometry or operation changed', 'zone-selection-changed': 'selected rooms changed',
            'project-changed': 'different projects', 'unbalanced-results': 'a result is not balanced'
          })[reason] || reason.replace(/-/g, ' ')).join(', ')}.`));
        if (state.comparison.comparable) evidenceBody.append(table('Comparable room deltas', [
          ['Room', row => labelRef(row.roomRef, state)],
          ['Direct outside inflow Δ (m³/s)', row => row.directOutsideInflowM3s],
          ['Total inflow Δ (m³/s)', row => row.inflowM3s]
        ], state.comparison.zoneDeltas));
      }
      for (const [kind, title] of [['json', 'Download full result JSON'], ['csv', 'Download result CSV'], ['svg', 'Download symbolic SVG']]) {
        const button = action(title, `hp-airflow-export-${kind}`, () => download(kind));
        button.disabled = !state.result || state.busy || kind === 'svg' && !state.preview?.svg;
        evidenceBody.append(button);
      }
      const provenance = section('Technical details — exact references, diagnostics & solver evidence');
      provenance.append(el('p', 'Unrounded values, original diagnostic codes and full captured inputs are retained here and in downloads. Canonical keys are equality encodings, not cryptographic hashes.'),
        el('pre', JSON.stringify({
          draft: state.draft, inventory: state.inventory, result: state.result,
          roomRows: state.preview?.roomRows, openingRows: state.preview?.openingRows,
          fieldRows: state.preview?.fieldRows, legend: state.preview?.legend, warnings: state.preview?.warnings,
          comparison: state.comparison, error: state.error, previewError: state.previewError,
          preparedInputs: state.preparedInputs, projectWeather: state.projectWeather
        }, null, 2)));
      evidenceBody.append(provenance);
    }
    const unsubscribe = controller.subscribe(render);
    const onRoute = () => controller.sync();
    runtime.addEventListener?.('popstate', onRoute);
    doc.addEventListener('homeplanner:workspace-change', onRoute);
    const dispose = controller.dispose;
    controller.dispose = () => {
      unsubscribe(); runtime.removeEventListener?.('popstate', onRoute);
      doc.removeEventListener('homeplanner:workspace-change', onRoute); dispose();
      if (imageURL) runtime.URL.revokeObjectURL(imageURL);
      imageURL = null; revokeDownloads(); delete host.homePlannerAirflow; host.replaceChildren();
    };
    host.homePlannerAirflow = controller;
    if (wholeHouseOnly) controller.prepare();
    render(controller.getState()); return controller;
  }
  return { createController, mount, numeric, csvCell, csv, IMPORT_LIMIT };
});
