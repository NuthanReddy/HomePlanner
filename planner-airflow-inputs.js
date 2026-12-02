(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomePlannerAirflowInputs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  const key = ref => JSON.stringify([ref?.floorId, ref?.entityId]);
  const positive = value => Number.isFinite(value) && value > 0;
  const AREA_NOTE = 'Geometric opening-area estimate: width × height × modeled open fraction; upper bound, not verified aerodynamic free area.';

  function weather(project) {
    const data = project.environment?.weather;
    function unavailable(message) {
      const wind = project.environment?.wind;
      if (wind?.source === 'manual' && Number.isFinite(wind.windSpeedMps) && wind.windSpeedMps >= 0 && wind.windSpeedMps <= 150 &&
          Number.isFinite(wind.windFromDeg) && wind.windFromDeg >= 0 && wind.windFromDeg <= 360)
        return { status: 'available', kind: 'hypothetical', timestamp: null, windSpeedMps: wind.windSpeedMps,
          windFromDeg: wind.windFromDeg % 360, source: { label: 'Saved Environment wind scenario' },
          message: `Saved hypothetical wind reference: ${wind.windSpeedMps} m/s from ${wind.windFromDeg % 360}°. Not measured weather or a pressure boundary.` };
      return { status: 'unavailable', message };
    }
    if (!Array.isArray(data?.records) || data.units?.windSpeedMps !== 'm/s' || data.units?.windFromDeg !== 'deg')
      return unavailable('No normalized project wind records. Import weather in Environment if needed; location alone is not a wind record.');
    const records = data.records.filter(row => row && Number.isFinite(Date.parse(row.timestamp)) &&
      Number.isFinite(row.windSpeedMps) && row.windSpeedMps >= 0 && row.windSpeedMps <= 150 &&
      !row.missing?.includes('windSpeedMps') &&
      (row.windSpeedMps === 0 || Number.isFinite(row.windFromDeg) && row.windFromDeg >= 0 && row.windFromDeg <= 360 &&
        !row.missing?.includes('windFromDeg')));
    const row = records.reduce((latest, row) => !latest || Date.parse(row.timestamp) > Date.parse(latest.timestamp) ? row : latest, null);
    if (!row) return unavailable('Saved weather has no valid wind record; missing wind is not calm.');
    const direction = Number.isFinite(row.windFromDeg) && row.windFromDeg >= 0 && row.windFromDeg <= 360 &&
      !row.missing?.includes('windFromDeg') ? row.windFromDeg % 360 : null;
    return { status: 'available', weatherId: data.id ?? null, kind: data.kind ?? 'unclassified',
      timestamp: row.timestamp, windSpeedMps: row.windSpeedMps, windFromDeg: direction,
      source: copy(data.source ?? null), latitude: data.latitude ?? null, longitude: data.longitude ?? null,
      referenceHeightM: data.source?.windReferenceHeightM ?? null,
      message: `Project weather reference: ${row.windSpeedMps} m/s${direction === null ? ' (calm; direction not supplied)' : ` from ${direction}°`} at ${row.timestamp} · ${typeof data.source === 'string' ? data.source : data.source?.label || data.source?.provider || 'Saved weather'}. Latest saved record, not live house wind; pressure coefficients are still required.` };
  }

  function build(inventory, drawingScene, project, draft, previous = null) {
    if (inventory?.kind !== 'AirflowInventory' || !Array.isArray(drawingScene?.scenes) ||
        inventory.projectId !== project.id || drawingScene.projectId !== project.id)
      throw new Error('Use the current project DrawingScene and its discovered airflow inventory.');
    const scenario = copy(draft), issues = [], volumes = [], openingAreas = [], openingStates = [];
    const floorScenes = new Map(drawingScene.scenes.map(floor => [floor.floorId, floor]));
    const occupied = new Set([...scenario.zones, ...scenario.links].map(row => row.id));
    function id(prefix) { let index = 1; while (occupied.has(`${prefix}-${index}`)) index++; const value = `${prefix}-${index}`; occupied.add(value); return value; }
    for (const room of inventory.rooms) {
      let zone = scenario.zones.find(zone => key(zone.room) === key(room.ref));
      const added = !zone;
      if (!zone) { zone = { id: id('house-room'), room: copy(room.ref), volumeM3: null }; scenario.zones.push(zone); }
      const floor = floorScenes.get(room.ref.floorId), area = room.usableAreaM2, height = floor?.wallHeightM;
      const volume = positive(area) && positive(height) && positive(area * height) ? area * height : null;
      const source = volume === null ? null :
        `Plan estimate: usable area ${area} m² × supplied wall height ${height} m; not measured clear volume`;
      const prior = previous?.projectId === project.id && previous.volumes?.find(item => item.zoneId === zone.id);
      const managed = added || zone.volumeM3 == null && !zone.volumeSource ||
        prior && zone.volumeM3 === prior.volumeM3 && zone.volumeSource === prior.volumeSource;
      if (managed) {
        zone.volumeM3 = volume;
        zone.volumeSource = source;
        volumes.push({ zoneId: zone.id, roomRef: copy(room.ref), usableAreaM2: area, wallHeightM: height ?? null,
          volumeM3: volume, volumeSource: source });
        if (volume === null) issues.push({ roomRef: copy(room.ref), message: !positive(area)
          ? 'No usable air area remains in this room.'
          : 'Supply this floor’s wall height in Design to estimate room volume.' });
      }
    }
    for (const opening of inventory.openings) {
      let link = scenario.links.find(link => key(link.opening) === key(opening.ref));
      const endpoints = opening.adjacencyStatus === 'known' && opening.candidateAdjacency?.map(side =>
        side.kind === 'outside' ? 'outside' : scenario.zones.find(zone => key(zone.room) === key(side))?.id);
      if (!endpoints || endpoints.length !== 2 || endpoints.some(endpoint => !endpoint)) {
        issues.push({ openingRef: copy(opening.ref), message: 'Opening adjacency needs repair in Design; no outside connection was assumed.' });
        continue;
      }
      const fraction = opening.operation?.openFraction;
      const added = !link;
      if (!link) {
        link = { id: id('house-opening'), kind: 'opening', opening: copy(opening.ref),
          from: endpoints[0], to: endpoints[1], enabled: fraction !== 0,
          freeAreaM2: null, cd: null, pressurePa: null };
        scenario.links.push(link);
      }
      const previousState = previous?.openingStates?.find(item => item.linkId === link.id);
      if (added || previousState && link.enabled === previousState.enabled) {
        link.enabled = fraction !== 0;
        openingStates.push({ linkId: link.id, enabled: link.enabled });
      }
      const cap = Number.isFinite(opening.grossAreaM2) && Number.isFinite(fraction)
        ? opening.grossAreaM2 * fraction : null;
      const proposal = { linkId: link.id, openingRef: copy(opening.ref), geometricCapM2: cap };
      openingAreas.push(proposal);
      const prior = previous?.projectId === project.id && previous.openingAreas?.find(item => item.linkId === link.id && item.applied);
      if (prior && link.freeAreaM2 === prior.geometricCapM2 && link.notes === prior.notes) {
        link.freeAreaM2 = cap;
        proposal.applied = true; proposal.notes = link.notes;
      }
    }
    return { scenario, projectId: project.id, physicalFingerprint: inventory.physicalFingerprint,
      volumes, openingAreas, openingStates, issues, weather: weather(project) };
  }

  function useOpeningAreas(prepared) {
    const value = copy(prepared);
    for (const proposal of value.openingAreas) {
      const link = value.scenario.links.find(link => link.id === proposal.linkId);
      if (!link || link.freeAreaM2 != null || !Number.isFinite(proposal.geometricCapM2)) continue;
      link.freeAreaM2 = proposal.geometricCapM2;
      link.notes = [link.notes, AREA_NOTE].filter(Boolean).join(' ');
      proposal.applied = true; proposal.notes = link.notes;
    }
    return value;
  }
  function weatherRecord(data) {
    const units = data?.units;
    if (!Array.isArray(data?.records) || units?.windSpeedMps !== 'm/s' || units.windFromDeg !== 'deg' ||
        units.temperatureC !== 'C' || units.rhPct !== '%' || units.pressurePa !== 'Pa')
      throw new Error('Saved weather needs normalized wind, temperature, RH and absolute surface-pressure units.');
    const valid = row => row && Number.isFinite(Date.parse(row.timestamp)) &&
      Number.isFinite(row.windSpeedMps) && row.windSpeedMps >= 0 && row.windSpeedMps <= 150 &&
      (row.windSpeedMps === 0 || Number.isFinite(row.windFromDeg) && row.windFromDeg >= 0 && row.windFromDeg <= 360) &&
      Number.isFinite(row.temperatureC) && row.temperatureC >= -100 && row.temperatureC <= 200 &&
      Number.isFinite(row.rhPct) && row.rhPct >= 0 && row.rhPct <= 100 &&
      Number.isFinite(row.pressurePa) && row.pressurePa >= 1000 && row.pressurePa <= 120000 &&
      !['windSpeedMps', ...(row.windSpeedMps ? ['windFromDeg'] : []), 'temperatureC', 'rhPct', 'pressurePa']
        .some(name => row.missing?.includes(name));
    const row = data.records.filter(valid).reduce((latest, item) =>
      !latest || Date.parse(item.timestamp) > Date.parse(latest.timestamp) ? item : latest, null);
    if (!row) throw new Error('No complete weather record has wind, temperature, RH and absolute pressure. Missing wind is not calm.');
    if (!positive(data.source?.windReferenceHeightM))
      throw new Error('Weather wind reference height is unknown. Supply a documented height; location alone is insufficient.');
    return { ...copy(row), windFromDeg: row.windSpeedMps === 0 ? null : row.windFromDeg % 360,
      weatherId: data.id ?? null, kind: data.kind ?? 'unclassified',
      referenceHeightM: data.source.windReferenceHeightM, source: copy(data.source),
      label: data.source.label || data.source.provider || 'Saved weather' };
  }

  // EnergyPlus 25.1 Swami/Chandra surface-average correlation, interpolated at 30 degrees.
  function pressureCoefficient(angleDeg, facadeWidth, adjacentWidth) {
    const ratio = Math.log(facadeWidth / adjacentWidth);
    function at(degrees) {
      const a = degrees * Math.PI / 180, s = Math.sin(a / 2), c = Math.cos(a / 2);
      return .6 * Math.log(1.248 - .703 * s - 1.175 * Math.sin(a) ** 2 +
        .131 * Math.sin(2 * a * ratio) ** 3 + .769 * c +
        .07 * ratio ** 2 * s ** 2 + .717 * c ** 2);
    }
    const angle = Math.abs(((angleDeg % 360 + 540) % 360) - 180), low = Math.floor(angle / 30) * 30;
    return at(low) + (at(Math.min(180, low + 30)) - at(low)) * (angle - low) / 30;
  }
  const terrains = Object.freeze({
    open: { alpha: .14, deltaM: 270, label: 'Flat open country' },
    rough: { alpha: .22, deltaM: 370, label: 'Rough wooded / urban-industrial terrain' },
    city: { alpha: .33, deltaM: 460, label: 'Towns and cities' },
    ocean: { alpha: .10, deltaM: 210, label: 'Ocean' }
  });
  function facadeSide(wall, box) {
    if (!wall || !box || !positive(wall.thicknessM)) return null;
    const a = wall.start, b = wall.end, tolerance = wall.thicknessM / 2 + 1e-7;
    if (![a?.x, a?.y, b?.x, b?.y, box.x, box.y, box.w, box.h].every(Number.isFinite)) return null;
    if (Math.abs(a.y - b.y) < 1e-7 && Math.abs(a.x - b.x) > 1e-7) {
      if (Math.abs(a.y - box.y) <= tolerance) return 0;
      if (Math.abs(a.y - box.y - box.h) <= tolerance) return 2;
    }
    if (Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) > 1e-7) {
      if (Math.abs(a.x - box.x - box.w) <= tolerance) return 1;
      if (Math.abs(a.x - box.x) <= tolerance) return 3;
    }
    return null;
  }
  function rectangularEnvelope(scene, perFloor) {
    const first = scene.scenes[0];
    if (!first?.building || !scene.scenes.length) return false;
    let height = 0, shorterSide = Infinity;
    for (const floor of scene.scenes) {
      const box = floor.building;
      if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y) || !positive(box.w) || !positive(box.h) ||
          !perFloor && !['x', 'y', 'w', 'h'].every(name => Math.abs(box[name] - first.building[name]) < 1e-7) ||
          !Number.isFinite(floor.floorElevationM) || floor.floorElevationM < 0 || !positive(floor.wallHeightM) ||
          !Number.isFinite(floor.headingDeg) || Math.abs(floor.headingDeg - first.headingDeg) > 1e-7) return false;
      height = Math.max(height, floor.floorElevationM + floor.wallHeightM);
      shorterSide = Math.min(shorterSide, box.w, box.h);
      const sides = [[], [], [], []], exterior = floor.walls.filter(wall => wall.exterior === true);
      for (const wall of exterior) {
        const side = facadeSide(wall, box);
        if (wall.removed || side === null) return false;
        const coordinate = side % 2 ? 'y' : 'x';
        sides[side].push([Math.min(wall.start[coordinate], wall.end[coordinate]),
          Math.max(wall.start[coordinate], wall.end[coordinate]), wall.thicknessM]);
      }
      for (let side = 0; side < 4; side++) {
        const start = side % 2 ? box.y : box.x, end = start + (side % 2 ? box.h : box.w);
        const intervals = sides[side].sort((a, b) => a[0] - b[0]);
        if (!intervals.length) return false;
        let covered = start, tolerance = 0;
        for (const [lo, hi, thickness] of intervals) {
          if (lo < start - thickness || hi > end + thickness || lo > covered + Math.max(thickness, tolerance) + 1e-7) return false;
          covered = Math.max(covered, hi); tolerance = thickness;
        }
        if (covered < end - tolerance - 1e-7) return false;
      }
    }
    return height < 3 * shorterSide;
  }
  function estimateWeather(prepared, inventory, scene, estimate, previous = null) {
    if (estimate?.acknowledged !== true || !terrains[estimate.terrain])
      throw new Error('Review and accept the wind-pressure, terrain and opening-loss assumptions before estimating.');
    const envelopeMode = estimate.envelopeMode ?? 'constant';
    if (!['constant', 'per-floor'].includes(envelopeMode))
      throw new Error('Select a supported wind-pressure envelope assumption.');
    const envelopeNote = envelopeMode === 'per-floor'
      ? 'Per-floor rectangular approximation: each actual floor exterior is treated as an isolated rectangular prism. ' +
        'This extends the constant-rectangle Cp method heuristically; step shelter, inter-floor interference and turbulence are not resolved. Not validated for stepped houses.'
      : 'Strict constant rectangular exterior envelope across all floors.';
    const sample = weatherRecord(estimate.weather);
    if (!positive(estimate.densityKgM3) || typeof estimate.densitySource !== 'string' || !estimate.densitySource)
      throw new Error('A sourced positive PsychroLib density is required; no latitude-based constant is substituted.');
    const value = useOpeningAreas(prepared), terrain = terrains[estimate.terrain], managed = [];
    const applicable = rectangularEnvelope(scene, envelopeMode === 'per-floor');
    const floors = new Map(scene.scenes.map(floor => [floor.floorId, floor]));
    const note = `Weather-assisted wind-only estimate at ${sample.timestamp} (${sample.kind}, ${sample.label}). ` +
      `${sample.windSpeedMps} m/s at ${sample.referenceHeightM} m FROM ${sample.windFromDeg ?? 'unspecified (calm)'} deg. ` +
      `Reviewed terrain: ${terrain.label}; weather reference assumed flat open country (alpha=0.14, delta=270 m). ` +
      'EnergyPlus 25.1 low-rise rectangular surface-average Cp at 30-degree intervals; p=Cp*rho*Vlocal^2/2. ' +
      envelopeNote + ' ' +
      'Missing/managed Cd=0.65 generic unscreened-orifice approximation (LBL Buildings 12 Orifice), not a product rating; manual overrides retained. ' +
      'Geometric free areas are upper bounds. No local shielding, buoyancy, leakage or single-sided exchange; physical opening operation unchanged.';
    const densityManaged = value.scenario.densityKgM3 == null || previous?.densityManaged &&
      value.scenario.densityKgM3 === previous.densityKgM3 &&
      value.scenario.sources?.densityKgM3 === previous.densitySource;
    if (densityManaged) {
      value.scenario.densityKgM3 = estimate.densityKgM3;
      value.scenario.sources = { ...(value.scenario.sources || {}), densityKgM3: estimate.densitySource };
    }
    const density = value.scenario.densityKgM3;
    const pressureSource = envelopeNote + ' ' +
      `EnergyPlus 25.1 Swami/Chandra + height profile: https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/airflownetwork-model.html; ` +
      `https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/outside-surface-heat-balance.html. ` +
      `Weather ${sample.weatherId}, ${sample.timestamp}, ${sample.kind}; provenance ${JSON.stringify(sample.source)}. ` +
      'Internal forcing=0 is an explicit wind-only/no-fan/no-buoyancy assumption, not measured differential pressure.';
    value.scenario.sources = { ...(value.scenario.sources || {}) };
    for (const [name, text] of [['pressurePa', pressureSource],
      ['cd', 'Reviewed Cd=0.65 generic orifice preset: https://simulationresearch.lbl.gov/modelica/releases/v12.0.0/help/Buildings_Airflow_Multizone.html#Buildings.Airflow.Multizone.Orifice. Not a window/door product rating.'],
      ['freeAreaM2', AREA_NOTE]]) {
      if (!value.scenario.sources[name] || value.scenario.sources[name] === previous?.sources?.[name])
        value.scenario.sources[name] = text;
    }
    const oldNote = previous?.note;
    value.scenario.notes = [value.scenario.notes?.replace(oldNote || '\0', '').trim(), note].filter(Boolean).join(' ');
    value.issues.push({ message: note });
    if (!applicable) value.issues.push({ message: `Wind-pressure estimate unsupported: ${
      envelopeMode === 'per-floor' ? 'a complete actual rectangular exterior on each floor' : 'a complete constant rectangular exterior envelope'
    }, supplied heights and total house height < 3 times every shorter footprint side are required. Internal shaped rooms are allowed; no bounding-envelope fallback was used. Supply documented exterior pressures manually.` });
    if (scene.scenes.some(floor => floor.obstacles?.length))
      value.issues.push({ message: 'Authored neighbors/trees exist but this surface-average wind model does not resolve their shelter or wakes. Reviewed unshielded terrain assumption only; not site-calibrated facade pressure.' });
    for (const link of value.scenario.links) {
      if (link.kind !== 'opening') continue;
      const opening = inventory.openings.find(row => key(row.ref) === key(link.opening));
      if (!opening) continue;
      const prior = previous?.links?.find(row => row.id === link.id);
      const row = { id: link.id };
      if (link.cd == null || prior && link.cd === prior.cd) { link.cd = .65; row.cd = .65; }
      if (link.pressurePa == null || prior && link.pressurePa === prior.pressurePa) {
        let pressure = null, cp = null, speed = null;
        if (link.from !== 'outside' && link.to !== 'outside') pressure = 0;
        else if (applicable && opening.geometry && positive(opening.geometry.center.z)) {
          const floor = floors.get(opening.ref.floorId);
          const wall = floor.walls.find(wall => wall.id === opening.wallRef?.entityId);
          const side = facadeSide(wall, floor.building);
          if (side !== null && positive(density)) {
            cp = sample.windSpeedMps === 0 ? null : pressureCoefficient(
              sample.windFromDeg - (floor.headingDeg + side * 90),
              side % 2 ? floor.building.h : floor.building.w,
              side % 2 ? floor.building.w : floor.building.h);
            speed = sample.windSpeedMps * (270 / sample.referenceHeightM) ** .14 *
              (opening.geometry.center.z / terrain.deltaM) ** terrain.alpha;
            pressure = sample.windSpeedMps === 0 ? 0 : cp * density * speed ** 2 / 2 * (link.from === 'outside' ? 1 : -1);
          }
        }
        link.pressurePa = pressure; row.pressurePa = pressure;
        row.cp = cp; row.localWindMps = speed; row.heightAboveGroundM = opening.geometry?.center.z ?? null;
        if (pressure === null && link.enabled !== false) value.issues.push({ openingRef: copy(opening.ref),
          message: 'Weather cannot supply this exterior forcing: review envelope applicability and actual opening height above the site ground plane. No pressure was invented.' });
      }
      const details = [];
      if (Object.hasOwn(row, 'cd')) details.push(`Cd preset=${row.cd}`);
      if (Object.hasOwn(row, 'pressurePa')) details.push(
        `signed forcing=${row.pressurePa ?? 'unknown'} Pa from ${link.from} to ${link.to}` +
        (link.from !== 'outside' && link.to !== 'outside' ? '; wind-only internal zero, no fan/stack pressure'
          : `; Cp=${row.cp ?? 'not evaluated'}, local model wind=${row.localWindMps ?? 'unknown'} m/s, aperture center=${row.heightAboveGroundM ?? 'unknown'} m above site ground`));
      const baseNote = link.notes?.replace(prior?.note || '\0', '').trim();
      row.note = details.length ? `Weather-assisted ${sample.timestamp}: ${details.join('; ')}.` : null;
      link.notes = [baseNote, row.note].filter(Boolean).join(' ') || null;
      const area = value.openingAreas.find(proposal => proposal.linkId === link.id);
      if (area?.applied) area.notes = link.notes;
      managed.push(row);
    }
    value.weatherEstimate = { links: managed, densityKgM3: value.scenario.densityKgM3,
      densityManaged, densitySource: value.scenario.sources?.densityKgM3, sources: copy(value.scenario.sources),
      note, sample, terrain: estimate.terrain, envelopeMode, applicable };
    return value;
  }
  function windowCandidates(scene, model) {
    if(!model?.retainedWallSpan)throw new Error('Load the shared geometry model before generating window comparisons.');
    const candidates=[],findings=[];
    for(const floor of scene.scenes)for(const opening of floor.openings){
      if(opening.kind!=='window')continue;
      const wall=floor.walls.find(wall=>wall.id===opening.wallId);
      const reference={floorId:floor.floorId,entityId:opening.id};
      if(!wall||wall.removed||opening.openFraction<=0||!positive(opening.widthM)||!positive(opening.heightM)){
        findings.push({openingRef:reference,message:'Window is closed or its physical host/size is unavailable. It was not silently opened or repaired for comparison.'});
        continue;
      }
      const span=model.retainedWallSpan(wall),length=span.endM-span.startM;
      const proposals=[
        {kind:'move',widthM:opening.widthM,offsetM:span.startM+length*.25-opening.widthM/2},
        {kind:'move',widthM:opening.widthM,offsetM:span.startM+length*.75-opening.widthM/2},
        {kind:'resize',widthM:opening.widthM*1.25,offsetM:opening.offsetM-opening.widthM*.125},
        {kind:'resize',widthM:opening.widthM*1.5,offsetM:opening.offsetM-opening.widthM*.25}
      ];
      for(const proposal of proposals){
        if(Math.abs(proposal.offsetM-opening.offsetM)<1e-7&&Math.abs(proposal.widthM-opening.widthM)<1e-7)continue;
        candidates.push({...proposal,openingRef:reference,heightM:opening.heightM,
          originalOffsetM:opening.offsetM,originalWidthM:opening.widthM,
          grossAreaM2:proposal.widthM*opening.heightM,
          grossAreaSqFt:proposal.widthM*opening.heightM*10.7639104167,
          operatingGeometricCapM2:proposal.widthM*opening.heightM*opening.openFraction});
      }
    }
    if(candidates.length>64)throw new RangeError(`This house requires ${candidates.length} sampled window comparisons; the explicit study budget is 64. No windows were silently omitted.`);
    return {candidates,findings};
  }
  return Object.freeze({ build, weather, useOpeningAreas, weatherRecord, pressureCoefficient, estimateWeather, terrains, windowCandidates });
});
