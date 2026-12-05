(function (root, factory) {
  'use strict';
  const scriptURL = root.document?.currentScript?.src;
  const api = factory(root, scriptURL);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.HomePlanner3D = api;
    if(root.document?.currentScript?.hasAttribute('data-homeplanner-manual'))return;
    if (!root.document) return;
    const start = () => {
      const host = root.document.getElementById('planner3d');
      if (host) api.instance = api.mount(host);
    };
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', start, { once: true });
    } else start();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, scriptURL) {
  'use strict';

  const THREE_VERSION = '0.185.1';
  const EPS = 1e-7;
  const PREVIEW = Object.freeze({
    slabM: 0.14, finishM: 0.02, doorLeafM: 0.035, glassM: 0.012, frameM: 0.045
  });
  const STRUCTURE_COLORS = Object.freeze({
    unspecified: 0x777777, assumed: 0xd99b38, authored: 0x367fbd, 'engineer-provided': 0x9567bd
  });
  const STRUCTURE_CAVEAT = 'Structural engineering is not assessed. Colors identify provenance claims only: assumed (amber), authored (blue), engineer-provided (purple), unspecified (gray); none are verified. No safety, capacity or shadow analysis is provided. Full findings and edits are available in Design → Structure (2D).';
  const PLUMBING_COLORS = Object.freeze({
    cold: 0x368cdb, hot: 0xe76b53, soil: 0x986744, waste: 0xc89832, vent: 0x946ac4, storm: 0x32a7a0, unknown: 0x888888
  });
  const DRAINAGE_CAVEAT = 'Drainage engineering is not assessed. Sanitary waste and storm intent are nonphysical centerlines and screen-space nodes; storm is teal, sanitary circuits retain plumbing colors. No pipe sizes, fittings, chambers, shafts, terrain, safe access volumes or invert-to-axis conversion are inferred. Ground, finished floor, invert, discharge and provenance are supplied unverified metadata, not verified connection, cover, capacity or compliance. Null geometry gaps are never bridged. No hydraulic flow is calculated. Review coordination findings in 2D.';
  const PLUMBING_CAVEAT = 'Plumbing engineering is not assessed. Colors identify proposed circuits only: cold (blue), hot (red), soil (brown), waste (amber), vent (purple), unknown (gray); not velocity, hydraulics or verified flow. All routes are nonphysical centerlines with screen-space linewidth, regardless of supplied diameter. Diameter values are recorded exactly, not interpreted as outer diameter or wall thickness. Gaps and missing levels remain unknown, never bridged or defaulted. Nodes are screen-space points, not valves or fittings. Fixture boxes show only explicit extents, not internals. No sizing, pressure, capacity, fall, clearance, penetration, compliance or shadow analysis is performed. Review findings and edit in 2D.';
  const mounts = new WeakMap();
  const LIGHT_CAVEAT = 'NOT LUX. Display-only midpoint workplane cells, not a continuous lighting field or an area-average measurement. Gray outlines mean unavailable, not zero shade. Modeled values require explicit 2D opt-in; SUBTOTAL hours are not complete-period results. Sky access is dimensionless geometric access, independent of night. No photometry, adequacy or approval is assessed. Active-floor inspection filters sensors only: analysis still uses all floors and foreign occluders, even when hidden here.';
  let enginePromise;
  const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const refKey = ref => ref ? `${ref.kind}\u0000${ref.id}` : '';
  const validRect = r => r && ['x', 'y', 'w', 'h'].every(k => Number.isFinite(r[k])) &&
    r.w > EPS && r.h > EPS;

  function layerCounts(project) {
    if (!project || !Array.isArray(project.floors)) throw new Error('Layer inventory needs the current project floors.');
    const authored = project.floors.map(floor => floor.authored || {});
    const records = name => authored.flatMap(value => value[name] || []);
    const services = [...records('serviceNodes'), ...records('serviceRoutes')];
    return {
      structure: records('structural').length,
      services: records('fixtures').length + services.filter(item => ['water', 'waste'].includes(item.system)).length,
      drainage: services.filter(item => ['waste', 'rain'].includes(item.system)).length
    };
  }

  function roomFloorRegions(room) {
    if (!Object.hasOwn(room, 'usableRegions')) return validRect(room.rect) ? [room.rect] : [];
    const regions = typeof module === 'object' && module.exports ? require('./planner-regions.js') : root.HomePlannerRegions;
    if (!regions?.area || !regions?.subtractRectangle)
      throw new Error('Load planner-regions.js to inspect supplied usable room-floor regions.');
    regions.area(room.usableRegions);
    if (!validRect(room.rect) || room.usableRegions.some(region => regions.subtractRectangle(region, [room.rect]).length))
      throw new Error(`Room ${room.id} has invalid or unrepresentable usable floor regions; no bounding-box floor was substituted.`);
    return room.usableRegions;
  }

  function toThree(point, scene, up = 0) {
    const a = finite(scene.headingDeg) * Math.PI / 180;
    const frame = scene.coordinateSpace === 'site-local' ? scene.plot : scene.floor;
    const dx = point.x - frame.w / 2, dy = point.y - frame.h / 2;
    return {
      x: dx * Math.cos(a) - dy * Math.sin(a),
      y: up,
      z: dx * Math.sin(a) + dy * Math.cos(a)
    };
  }

  function wallGrid(wall, openings) {
    const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    const height = finite(wall.heightM);
    if (wall.removed || length < EPS || height < EPS) return { x: [], y: [], filled: [], cells: [] };
    const sections = Array.isArray(wall.solidSections) ? wall.solidSections
      .filter(s => [s.startM, s.endM, s.sillM, s.heightM].every(Number.isFinite))
      .map(s => ({
        start: clamp(s.startM, 0, length), end: clamp(s.endM, 0, length),
        bottom: clamp(s.sillM, 0, height), top: clamp(s.sillM + s.heightM, 0, height)
      })).filter(s => s.end - s.start > EPS && s.top - s.bottom > EPS) : null;
    const cuts = (sections ? [] : openings || []).filter(o => !o.unresolved && o.resolved !== false &&
      [o.offsetM, o.widthM, o.sillM, o.heightM].every(Number.isFinite))
      .map(o => ({
        start: clamp(o.offsetM, 0, length), end: clamp(o.offsetM + o.widthM, 0, length),
        bottom: clamp(o.sillM, 0, height), top: clamp(o.sillM + o.heightM, 0, height)
      })).filter(o => o.end - o.start > EPS && o.top - o.bottom > EPS);
    const segments = Array.isArray(wall.solidSegments) ? wall.solidSegments : [{ startM: 0, endM: length }];
    const support = segments.filter(s => Number.isFinite(s.startM) && Number.isFinite(s.endM))
      .map(s => ({ start: clamp(s.startM, 0, length), end: clamp(s.endM, 0, length) }))
      .filter(s => s.end - s.start > EPS);
    // Exact model sections take precedence. Older scenes need a union cut,
    // not independent sill/lintel boxes that could refill a stacked opening.
    support.push(...cuts);
    const stops = values => values.sort((a, b) => a - b)
      .filter((v, i, list) => !i || v - list[i - 1] > EPS);
    const x = stops([0, length, ...(sections || support).flatMap(s => [s.start, s.end])]);
    const y = stops([0, height, ...(sections || cuts).flatMap(s => [s.bottom, s.top])]);
    const cells = [], filled = [];
    for (let i = 0; i < x.length - 1; i++) {
      filled[i] = [];
      for (let j = 0; j < y.length - 1; j++) {
        const u = (x[i] + x[i + 1]) / 2, v = (y[j] + y[j + 1]) / 2;
        const contains = s => u > s.start && u < s.end && v > s.bottom && v < s.top;
        const solid = sections ? sections.some(contains) : support.some(s => u > s.start && u < s.end) &&
          !cuts.some(contains);
        filled[i][j] = solid;
        if (solid) cells.push({ startM: x[i], endM: x[i + 1], bottomM: y[j], topM: y[j + 1] });
      }
    }
    return { x, y, filled, cells };
  }

  function wallSurfaceData(wall, openings, scene) {
    const grid = wallGrid(wall, openings), positions = [];
    const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
    if (length < EPS) return positions;
    const ux = (wall.end.x - wall.start.x) / length, uy = (wall.end.y - wall.start.y) / length;
    const half = finite(wall.thicknessM) / 2;
    if (half < EPS) return positions;
    const base = finite(wall.baseM, scene.floorElevationM);
    const point = (u, v, side) => toThree({
      x: wall.start.x + ux * u - uy * side,
      y: wall.start.y + uy * u + ux * side
    }, scene, base + v);
    const quad = corners => {
      const points = corners.map(c => point(...c));
      [0, 1, 2, 0, 2, 3].forEach(i => positions.push(points[i].x, points[i].y, points[i].z));
    };
    grid.filled.forEach((column, i) => column.forEach((solid, j) => {
      if (!solid) return;
      const a = grid.x[i], b = grid.x[i + 1], lo = grid.y[j], hi = grid.y[j + 1], d = half;
      quad([[a, lo, d], [b, lo, d], [b, hi, d], [a, hi, d]]);
      quad([[b, lo, -d], [a, lo, -d], [a, hi, -d], [b, hi, -d]]);
      if (!grid.filled[i - 1]?.[j]) quad([[a, lo, -d], [a, lo, d], [a, hi, d], [a, hi, -d]]);
      if (!grid.filled[i + 1]?.[j]) quad([[b, lo, d], [b, lo, -d], [b, hi, -d], [b, hi, d]]);
      if (!column[j - 1]) quad([[a, lo, -d], [b, lo, -d], [b, lo, d], [a, lo, d]]);
      if (!column[j + 1]) quad([[a, hi, d], [b, hi, d], [b, hi, -d], [a, hi, -d]]);
    }));
    return positions;
  }

  function bedPillows(rect, headLocal) {
    if (!validRect(rect) || !['N', 'E', 'S', 'W'].includes(headLocal)) return [];
    return [0, 1].map(i => {
      if (headLocal === 'N' || headLocal === 'S') {
        const depth = Math.min(0.42, rect.h * 0.22);
        return {
          x: rect.x + rect.w * (0.05 + 0.5 * i),
          y: headLocal === 'N' ? rect.y + rect.h * 0.05 : rect.y + rect.h * 0.95 - depth,
          w: rect.w * 0.4, h: depth
        };
      }
      const depth = Math.min(0.42, rect.w * 0.22);
      return {
        x: headLocal === 'W' ? rect.x + rect.w * 0.05 : rect.x + rect.w * 0.95 - depth,
        y: rect.y + rect.h * (0.05 + 0.5 * i),
        w: depth, h: rect.h * 0.4
      };
    });
  }

  function doorLeaf(opening, wall, model,leafIndex=0) {
    if (typeof model?.doorGeometry !== 'function') throw new Error('The shared model doorGeometry API is unavailable.');
    // Request the full swing to avoid applying an operating fraction twice.
    const door = model.doorGeometry({ ...opening, openFraction: 1 }, wall);
    const geometry=door.leaves?.[leafIndex]||door;
    const { hinge, closedEnd, openEnd } = geometry;
    if (![hinge, closedEnd, openEnd].every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))) {
      throw new Error('The shared model returned an invalid door pivot.');
    }
    const dx = closedEnd.x - hinge.x, dy = closedEnd.y - hinge.y;
    const ox = openEnd.x - hinge.x, oy = openEnd.y - hinge.y;
    const angle = Math.atan2(dx * oy - dy * ox, dx * ox + dy * oy) *
      clamp(finite(opening.openFraction), 0, 1);
    return {
      hinge,
      end: {
        x: hinge.x + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: hinge.y + dx * Math.sin(angle) + dy * Math.cos(angle)
      }
    };
  }

  function finishTexture(THREE, kind) {
    const size = 256, data = new Uint8Array(size * size * 4);
    const noise = (x, y) => {
      const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return value - Math.floor(value);
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, grain = noise(x, y);
      let color;
      if (kind === 'oak') {
        const row = Math.floor(v * 7), across = (v * 7) % 1;
        const along = (u * 2 + (row % 2) * .5) % 1;
        const seam = across < .015 || along < .008;
        const variation = Math.sin(u * 110 + Math.sin(v * 36) * 2 + row) * 3 +
          Math.sin(u * 290 + row * 7) * 1.5 + grain * 4 + noise(row, 3) * 12;
        color = seam ? [151, 127, 94] : [191 + variation, 161 + variation, 119 + variation];
      } else if (kind === 'stone') {
        const vein = Math.abs(Math.sin(u * 15 + v * 24 + Math.sin(u * 18 - v * 9) * 1.4));
        const line = vein < .035 ? 28 : vein < .08 ? 9 : 0;
        const joint = x % 128 < 2 || y % 128 < 2;
        const shade = joint ? 20 : line + grain * 3;
        color = [237 - shade, 233 - shade, 224 - shade];
      } else if (kind === 'linen') {
        const weave = (x % 4 === 0 ? 9 : 0) + (y % 4 === 0 ? 7 : 0);
        color = [244 - weave - grain * 5, 240 - weave - grain * 5, 231 - weave - grain * 5];
      } else if (kind === 'plaster') {
        const shade = grain * 5;
        color = [242 - shade, 239 - shade, 231 - shade];
      } else throw new Error(`Unknown 3D presentation finish: ${kind}.`);
      const i = (y * size + x) * 4;
      color.forEach((value, channel) => { data[i + channel] = clamp(Math.round(value), 0, 255); });
      data[i + 3] = 255;
    }
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.name = `Illustrative ${kind}`;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.userData.repeatM = kind === 'oak' ? [2.4, 1.2] :
      kind === 'stone' ? [1.2, 1.2] : kind === 'linen' ? [.22, .22] : [1, 1];
    texture.needsUpdate = true;
    return texture;
  }

  function roundedBoxGeometry(THREE, w, h, d, radius = .06) {
    const geometry = new THREE.BoxGeometry(w, h, d, 6, 4, 6);
    const r = Math.min(radius, w * .45, h * .45, d * .45);
    const position = geometry.attributes.position, normal = geometry.attributes.normal;
    const inner = [w / 2 - r, h / 2 - r, d / 2 - r];
    for (let i = 0; i < position.count; i++) {
      const p = [position.getX(i), position.getY(i), position.getZ(i)];
      const center = p.map((v, axis) => clamp(v, -inner[axis], inner[axis]));
      const delta = p.map((v, axis) => v - center[axis]);
      const length = Math.hypot(...delta);
      const n = delta.map(v => v / Math.max(EPS, length));
      position.setXYZ(i, ...center.map((v, axis) => v + n[axis] * r));
      normal.setXYZ(i, ...n);
    }
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  function studioEnvironment(THREE, renderer) {
    const studio = new THREE.Scene(), lights = [];
    studio.background = new THREE.Color(0xdcd8ce);
    const panel = (w, h, x, y, z, color, intensity) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      mesh.material.color.multiplyScalar(intensity);
      mesh.position.set(x, y, z); mesh.lookAt(0, 0, 0);
      studio.add(mesh); lights.push(mesh);
    };
    panel(8, 5, -5, 4, 3, 0xfff1d8, 3);
    panel(5, 6, 5, 2, -4, 0xe4edff, 2);
    panel(7, 7, 0, 6, 0, 0xffffff, 2);
    const generator = new THREE.PMREMGenerator(renderer);
    try { return generator.fromScene(studio, .02); }
    finally { generator.dispose(); lights.forEach(disposeObject); }
  }

  function disposeObject(object) {
    if (!object) return;
    const geometries = new Set(), materials = new Set(), textures = new Set();
    object.traverse(node => {
      if (node.geometry) geometries.add(node.geometry);
      const list = Array.isArray(node.material) ? node.material : [node.material];
      list.filter(Boolean).forEach(material => {
        materials.add(material);
        Object.values(material).forEach(value => { if (value?.isTexture) textures.add(value); });
      });
      if (node.isLight) {
        if (typeof node.dispose === 'function') node.dispose();
        else node.shadow?.dispose();
      }
    });
    geometries.forEach(value => value.dispose());
    materials.forEach(value => value.dispose());
    textures.forEach(value => value.dispose());
  }

  function requireSiteScenes(scenes, project) {
    const ids = new Set(Array.isArray(scenes) ? scenes.map(scene => scene?.floorId) : []);
    const first = scenes?.[0];
    if (!Array.isArray(scenes) || !project.floors?.length || scenes.length !== project.floors.length ||
      ids.size !== scenes.length || project.floors.some(floor => !ids.has(floor.id)) ||
      scenes.some(scene => !scene || scene.coordinateSpace !== 'site-local' || !validRect(scene.plot) ||
        scene.plot.x !== 0 || scene.plot.y !== 0 || !Number.isFinite(scene.headingDeg) ||
        Math.abs(scene.headingDeg - first.headingDeg) > EPS ||
        Math.abs(scene.plot.w - first.plot.w) > EPS || Math.abs(scene.plot.h - first.plot.h) > EPS ||
        !validRect(scene.floor) || !Number.isFinite(scene.floorElevationM) || !Number.isFinite(scene.wallHeightM))) {
      throw new Error('3D intent requires exactly all registered floors in one common site frame. Repair missing geometry / plot registration in 2D; no partial or floor-centered overlay is shown.');
    }
  }

  function structureObject(THREE, element, scene) {
    const g = element.geometry;
    if (!g) return null;
    let object;
    if (g.kind === 'grid') {
      const points = [g.start, g.end].map(p => {
        const v = toThree(p, scene, p.z);
        return new THREE.Vector3(v.x, v.y, v.z);
      });
      object = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
        new THREE.LineBasicMaterial({ color: STRUCTURE_COLORS[element.sizeSource] ?? STRUCTURE_COLORS.unspecified }));
    } else if (g.kind === 'box' || g.kind === 'beam') {
      const mat = new THREE.MeshStandardMaterial({
        color: STRUCTURE_COLORS[element.sizeSource] ?? STRUCTURE_COLORS.unspecified, roughness: 0.82, metalness: 0
      });
      if (g.kind === 'box') {
        object = new THREE.Mesh(new THREE.BoxGeometry(g.w, g.h, g.d), mat);
        const p = toThree({ x: g.x + g.w / 2, y: g.y + g.d / 2 }, scene, g.z + g.h / 2);
        object.position.set(p.x, p.y, p.z);
        object.rotation.y = -scene.headingDeg * Math.PI / 180;
      } else {
        const p = toThree(g.start, scene, g.start.z + g.depthM / 2);
        const q = toThree(g.end, scene, g.start.z + g.depthM / 2);
        object = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(q.x - p.x, q.z - p.z), g.depthM, g.widthM), mat);
        object.position.set((p.x + q.x) / 2, p.y, (p.z + q.z) / 2);
        object.rotation.y = -Math.atan2(q.z - p.z, q.x - p.x);
      }
    }
    if (!object) return null;
    object.name = element.label;
    object.userData.structuralId = element.id;
    object.castShadow = object.receiveShadow = false;
    return object;
  }

  function currentLight(drawing, project, state, foundation) {
    if (typeof foundation?.discover !== 'function') throw new Error('Load planner-light.js to inspect an already computed light result. Continue in 2D.');
    requireSiteScenes(drawing?.scenes, project);
    let inventory;
    try { inventory = foundation.discover(drawing); }
    catch (error) {
      return { result: null, inventory: null, visualization: state?.visualization || {},
        error: `Light study unavailable: ${error.message}. Architectural inspection remains available.` };
    }
    const result = state?.result;
    const valid = !state?.stale && result?.kind === 'RoomLightStudy' &&
      ['complete', 'incomplete'].includes(result.status) && Array.isArray(result.sensors) &&
      drawing.projectId === project.id && result.provenance?.projectId === project.id &&
      inventory.projectId === project.id &&
      result.provenance?.scenePhysicalFingerprint === inventory.physicalFingerprint;
    return { result: valid ? result : null, inventory, visualization: state?.visualization || {} };
  }

  function buildLight(THREE, scenes, project, data, activeOnly = false) {
    const result = data?.result, view = data?.visualization || {};
    const metric = ['direct', 'presence-hours', 'equivalent-hours', 'sky'].includes(view.metric) ? view.metric : 'direct';
    const index = Number.isInteger(view.intervalIndex) && view.intervalIndex >= 0 ? view.intervalIndex : 0;
    const mask = result?.direct?.masks?.[index], modeled = view.modeled === true;
    const units = metric.endsWith('hours') ? 'hours' : 'dimensionless 0–1';
    const time = metric === 'sky' ? 'geometry-only; not day/night' : metric === 'direct' ?
      `${mask?.sampleUTC || 'interval unavailable'} UTC` :
      `${result?.config?.period?.startUTC || '?'} – ${result?.config?.period?.endUTC || '?'} UTC`;
    const layer = { objects: [], schedule: [], averages: [], metric, units,
      label: `${metric} · ${time} · ${result ? result.status : data?.error || 'unavailable: compute a current result in 2D'} · ${modeled ? 'MODELED / hours SUBTOTAL' : 'primary known values only'} · ${units} · NOT LUX.` };
    if (!result) return layer;
    const sceneById = new Map(scenes.map(s => [s.floorId, s]));
    const roomKey = ref => JSON.stringify([ref?.floorId, ref?.entityId]);
    const rooms = new Map((data.inventory?.rooms || []).map(r => [roomKey(r.ref), r]));
    const groups = new Map();
    const sky = new Map((result.sky?.sensorResults || []).map(s => [s.sensorId, s]));
    const direct = new Map((result.direct?.sensorResults || []).map(s => [s.sensorId, s]));
    const hasPoint = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));
    const attach = (object, metadata) => {
      object.userData = metadata;
      object.castShadow = object.receiveShadow = false;
      object.raycast = () => {};
      layer.objects.push(object);
    };
    try {
      result.sensors.forEach((sensor, sensorIndex) => {
        if (activeOnly && sensor.room?.floorId !== project.activeFloorId) return;
        const scene = sceneById.get(sensor.room?.floorId);
        const rect = rooms.get(roomKey(sensor.room))?.geometry?.rect;
        let value = null, status = 'unavailable';
        if (metric === 'direct') value = (modeled ? mask?.modeledDirectPathWeights : mask?.directPathWeights)?.[sensorIndex];
        else if (metric === 'sky') {
          const row = sky.get(sensor.id);
          value = modeled ? row?.modeledCosineWeightedSkyAccess : row?.cosineWeightedSkyAccess;
        } else {
          const row = direct.get(sensor.id), presence = metric === 'presence-hours';
          if (modeled) value = row?.[presence ? 'modeledProcessedPositivePathPresenceHours' : 'modeledProcessedTransmittedEquivalentSunHours'];
          else if (result.direct?.complete === true) value = row?.[presence ? 'positivePathPresenceHours' : 'transmittedEquivalentSunHours'];
        }
        value = Number.isFinite(value) && value >= 0 ? value : null;
        if (value !== null) status = modeled ? metric.endsWith('hours') ? 'MODELED SUBTOTAL' : 'MODELED' : 'known';
        const record = { sensorId: sensor.id, workplaneId: sensor.workplaneId, room: sensor.room, point: sensor.point, metric, value, units, status,
          grid: sensor.grid, areaWeightM2: sensor.areaWeightM2, geometryStatus: 'unavailable' };
        layer.schedule.push(record);
        const key = JSON.stringify([sensor.workplaneId, roomKey(sensor.room)]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
        if (!scene || !hasPoint(sensor.point) || !validRect(rect) ||
          !['columns', 'rows'].every(k => Number.isInteger(sensor.grid?.[k]) && sensor.grid[k] > 0)) return;
        if (sensor.cell && !validRect(sensor.cell)) return;
        const w = sensor.cell?.w ?? rect.w / sensor.grid.columns, h = sensor.cell?.h ?? rect.h / sensor.grid.rows;
        const geometry = new THREE.PlaneGeometry(w, h);
        const fraction = value === null ? 0 : clamp(value / (metric.endsWith('hours') ? Math.max(EPS, finite(result.direct?.periodHours, 1)) : 1), 0, 1);
        const object = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
          color: value === null ? 0x999999 : value === 0 ? 0x234b78 : 0xf0b43c,
          transparent: true, opacity: value === null ? 0.8 : 0.3 + fraction * 0.4,
          depthWrite: false, toneMapped: false, side: THREE.DoubleSide, wireframe: value === null
        }));
        const p = toThree(sensor.point, scene, sensor.point.z);
        object.position.set(p.x, p.y, p.z);
        object.rotation.set(-Math.PI / 2, 0, -scene.headingDeg * Math.PI / 180);
        record.geometryStatus = 'midpoint-cell';
        attach(object, { lightSensorId: sensor.id, floorId: sensor.room.floorId, value, status, metric });
      });
      for (const records of groups.values()) {
        const known = records.every(r => r.value !== null && Number.isFinite(r.areaWeightM2) && r.areaWeightM2 > 0);
        const area = records.reduce((sum, r) => sum + r.areaWeightM2, 0);
        const average = known ? records.reduce((sum, r) => sum + r.value * (r.areaWeightM2 / area), 0) : null;
        layer.averages.push({ kind: 'numerical-area-weighted-midpoint-average', workplaneId: records[0].workplaneId,
          room: records[0].room, metric, units, value: Number.isFinite(average) ? average : null,
          status: known ? records[0].status : 'unavailable; not a partial-room average',
          meaning: 'Numerical midpoint approximation, not measured continuous area illumination.' });
      }
      if (view.showElectrical === true) for (const e of data.inventory?.electrical || []) {
        if (activeOnly && e.floorId !== project.activeFloorId) continue;
        const scene = sceneById.get(e.floorId), known = scene && hasPoint(e.point);
        layer.schedule.push({ electrical: e, geometryStatus: known ? 'explicit-point' : 'unavailable; schedule only', photometry: 'not calculated' });
        if (!known) continue;
        const p = toThree(e.point, scene, e.point.z);
        attach(new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(p.x, p.y, p.z)]),
          new THREE.PointsMaterial({ color: 0xc996e8, size: 7, sizeAttenuation: false, depthWrite: false, toneMapped: false })),
        { lightElectricalId: e.record.id, floorId: e.floorId });
      }
      return layer;
    } catch (error) {
      layer.objects.forEach(disposeObject);
      throw error;
    }
  }

  function buildContent(THREE, scenes, project, model, options = {}) {
    if (options.structuralIntent || options.plumbingIntent || options.drainageIntent || options.lightStudy) requireSiteScenes(scenes, project);
    if (options.structuralIntent) {
      if (!options.structure?.elements || !options.structure?.findings) throw new Error('Structural coordination output is unavailable.');
    }
    if (options.plumbingIntent && !['nodes', 'routes', 'fixtures', 'findings'].every(k => Array.isArray(options.services?.[k]))) {
      throw new Error('Plumbing services output is unavailable. Load planner-services.js and continue in 2D.');
    }
    if (options.drainageIntent && !['nodes', 'routes', 'findings'].every(k => Array.isArray(options.drainage?.[k]))) {
      throw new Error('Drainage coordination output is unavailable. Load planner-drainage.js and continue in 2D.');
    }
    const group = new THREE.Group(), refs = new Map(), pickables = [], roofs = [], warnings = [];
    const validScenes = scenes.filter(scene => scene && validRect(scene.floor) &&
      Number.isFinite(scene.floorElevationM) && Number.isFinite(scene.wallHeightM));
    const shown = options.activeOnly ? validScenes.filter(s => s.floorId === project.activeFloorId) : validScenes;
    if (!shown.length) throw new Error('There is no valid floor plate to inspect. Generate or select a valid layout in 2D.');
    const floorNames = new Map((project.floors || []).map(f => [f.id, f.name || f.id]));
    const material = (color, more) => new THREE.MeshStandardMaterial({
      color, roughness: 0.82, metalness: 0, ...more
    });
    const textures = new Map();
    const finish = (kind, color = 0xffffff, more = {}) => {
      if (!textures.has(kind)) textures.set(kind, finishTexture(THREE, kind));
      const map = textures.get(kind);
      return material(color, { map, bumpMap: map, bumpScale: kind === 'linen' ? .004 : .0015,
        roughness: kind === 'stone' ? .32 : kind === 'oak' ? .58 : .9, ...more });
    };
    const textureUV = (geometry, rect, base, mat) => {
      if (!mat.map) return;
      const uv = geometry.attributes.uv, p = geometry.attributes.position, n = geometry.attributes.normal;
      const [w, h] = mat.map.userData.repeatM;
      for (let i = 0; i < uv.count; i++) {
        const x = p.getX(i) + rect.x + rect.w / 2, z = p.getZ(i) + rect.y + rect.h / 2;
        const vertical = Math.abs(n.getY(i)) < .5;
        uv.setXY(i, (vertical && Math.abs(n.getX(i)) > .5 ? z : x) / w,
          (vertical ? p.getY(i) + base : z) / h);
      }
    };
    const floors = [];
    const add = (owner, geometry, mat, ref, detail) => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.castShadow = !mat.transparent;
      mesh.receiveShadow = true;
      if (ref) {
        mesh.userData.entityRef = ref;
        const key = refKey(ref);
        if (!refs.has(key)) refs.set(key, { ...detail, ref, objects: [] });
        refs.get(key).objects.push(mesh);
      }
      owner.add(mesh);
      pickables.push(mesh);
      return mesh;
    };
    const localBox = (owner, scene, rect, base, height, mat, ref, detail, minimumSpan = EPS, radius = 0) => {
      if (!rect || !['x', 'y', 'w', 'h'].every(key => Number.isFinite(rect[key])) ||
          rect.w <= minimumSpan || rect.h <= minimumSpan || height <= EPS) return null;
      const geometry = radius ? roundedBoxGeometry(THREE, rect.w, height, rect.h, radius) :
        new THREE.BoxGeometry(rect.w, height, rect.h);
      textureUV(geometry, rect, base, mat);
      const mesh = add(owner, geometry, mat, ref, detail);
      const p = toThree({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, scene, base + height / 2);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = -finite(scene.headingDeg) * Math.PI / 180;
      return mesh;
    };
    const softBox = (owner, scene, rect, base, height, mat, ref, detail) =>
      localBox(owner, scene, rect, base, height, mat, ref, detail, EPS, .065);
    const bar = (owner, scene, a, b, thickness, base, height, mat, ref, detail) => {
      const p = toThree(a, scene, base + height / 2), q = toThree(b, scene, base + height / 2);
      const length = Math.hypot(q.x - p.x, q.z - p.z);
      if (length <= EPS || height <= EPS) return null;
      const mesh = add(owner, new THREE.BoxGeometry(length, height, thickness), mat, ref, detail);
      textureUV(mesh.geometry, { x: 0, y: 0, w: length, h: thickness }, base, mat);
      mesh.position.set((p.x + q.x) / 2, p.y, (p.z + q.z) / 2);
      mesh.rotation.y = -Math.atan2(q.z - p.z, q.x - p.x);
      return mesh;
    };
    const renderFurnitureItem = (owner, scene, base, item, detail) => {
      if (!validRect(item.rect)) return;
      const ref = { kind: 'furniture', id: item.id }, type = String(item.type || '').toLowerCase();
      const info = detail(item.label || item.type || 'Furniture',
        'Furniture heights, finishes and detailing are illustrative presentation defaults, not authored product or material specifications.');
      const r = item.rect;
      if (type === 'bed') {
        softBox(owner, scene, r, base + 0.04, 0.22, finish('oak', 0x8d7965), ref, info);
        const inset = { x: r.x + r.w * 0.03, y: r.y + r.h * 0.03, w: r.w * 0.94, h: r.h * 0.94 };
        softBox(owner, scene, inset, base + 0.26, 0.2, finish('linen'), ref, info);
        const pillows = bedPillows(r, item.headLocal), pillowMaterial = finish('linen');
        if (!pillows.length) warnings.push(`${item.label || 'Bed'} has no known head direction; no pillows were inferred.`);
        pillows.forEach(rect => softBox(owner, scene, rect, base + 0.46, 0.12, pillowMaterial, ref, info));
        if (!pillows.length) pillowMaterial.dispose();
        if (pillows.length) {
          const alongY = ['N', 'S'].includes(item.headLocal);
          const atStart = ['N', 'W'].includes(item.headLocal);
          const thickness = Math.min(.09, alongY ? r.h * .08 : r.w * .08);
          const headboard = alongY ? { x: r.x, y: atStart ? r.y : r.y + r.h - thickness, w: r.w, h: thickness } :
            { x: atStart ? r.x : r.x + r.w - thickness, y: r.y, w: thickness, h: r.h };
          softBox(owner, scene, headboard, base + .2, .85, finish('linen', 0xb5a48f), ref, info);
          const throwRect = alongY ? { x: inset.x, y: inset.y + inset.h * (atStart ? .65 : .12),
            w: inset.w, h: inset.h * .22 } :
            { x: inset.x + inset.w * (atStart ? .65 : .12), y: inset.y, w: inset.w * .22, h: inset.h };
          softBox(owner, scene, throwRect, base + .46, .025, finish('linen', 0x929c99), ref, info);
        }
        return;
      }
      if (type === 'sofa') {
        const seatMat = finish('linen', 0xd1cbc0), frameMat = finish('linen', 0xafa79a);
        softBox(owner, scene, r, base + PREVIEW.finishM, 0.22, frameMat, ref, info);
        const horiz = r.w >= r.h;
        const backT = Math.min(0.22, (horiz ? r.h : r.w) * 0.28);
        const armT = Math.min(0.18, (horiz ? r.w : r.h) * 0.12);
        if (horiz) {
          softBox(owner, scene, { x: r.x, y: r.y, w: r.w, h: backT }, base + 0.22, 0.56, frameMat, ref, info);
          softBox(owner, scene, { x: r.x, y: r.y, w: armT, h: r.h }, base + 0.22, 0.36, frameMat, ref, info);
          softBox(owner, scene, { x: r.x + r.w - armT, y: r.y, w: armT, h: r.h }, base + 0.22, 0.36, frameMat, ref, info);
        } else {
          softBox(owner, scene, { x: r.x, y: r.y, w: backT, h: r.h }, base + 0.22, 0.56, frameMat, ref, info);
          softBox(owner, scene, { x: r.x, y: r.y, w: r.w, h: armT }, base + 0.22, 0.36, frameMat, ref, info);
          softBox(owner, scene, { x: r.x, y: r.y + r.h - armT, w: r.w, h: armT }, base + 0.22, 0.36, frameMat, ref, info);
        }
        const seats = Math.max(1, Math.min(4, Math.round((horiz ? r.w : r.h) / .7)));
        for (let i = 0; i < seats; i++) {
          const span = ((horiz ? r.w : r.h) - 2 * armT) / seats;
          const seat = horiz ? { x: r.x + armT + i * span + .008, y: r.y + backT,
            w: span - .016, h: r.h - backT - .015 } :
            { x: r.x + backT, y: r.y + armT + i * span + .008,
              w: r.w - backT - .015, h: span - .016 };
          softBox(owner, scene, seat, base + .22, .22, seatMat, ref, info);
          const cushion = horiz ? { x: seat.x + seat.w * .1, y: r.y + backT,
            w: seat.w * .8, h: Math.min(.18, seat.h * .35) } :
            { x: r.x + backT, y: seat.y + seat.h * .1,
              w: Math.min(.18, seat.w * .35), h: seat.h * .8 };
          softBox(owner, scene, cushion, base + .45, .32, seatMat, ref, info);
        }
        return;
      }
      if (type === 'tv') {
        const consoleMat = finish('oak', 0x99816a), screenMat = material(0x151a1d, { roughness: 0.12, metalness: 0.3 });
        localBox(owner, scene, r, base + PREVIEW.finishM, 0.42, consoleMat, ref, info);
        const horiz = r.w >= r.h;
        const scr = horiz
          ? { x: r.x + r.w * 0.08, y: r.y + r.h * 0.38, w: r.w * 0.84, h: Math.max(0.06, r.h * 0.24) }
          : { x: r.x + r.w * 0.38, y: r.y + r.h * 0.08, w: Math.max(0.06, r.w * 0.24), h: r.h * 0.84 };
        localBox(owner, scene, scr, base + 0.48, 0.62, screenMat, ref, info);
        return;
      }
      if (/cupboard|wardrobe/.test(type)) {
        localBox(owner, scene, r, base + PREVIEW.finishM, 0.08, material(0x6d5a46), ref, info);
        const cabinet = finish('oak', 0xc7b5a0), handle = material(0x7e6c52, { roughness: .3, metalness: .65 });
        localBox(owner, scene, r, base + PREVIEW.finishM + 0.08, 1.88, cabinet, ref, info);
        const horiz = r.w >= r.h, count = Math.max(2, Math.min(6, Math.ceil((horiz ? r.w : r.h) / .6)));
        const span = (horiz ? r.w : r.h) / count;
        for (let i = 0; i < count; i++) {
          const door = horiz ? { x: r.x + i * span + .008, y: r.y + r.h - .015, w: span - .016, h: .012 } :
            { x: r.x + r.w - .015, y: r.y + i * span + .008, w: .012, h: span - .016 };
          localBox(owner, scene, door, base + .12, 1.82, finish('oak', i % 2 ? 0xc5b29a : 0xd4c2aa), ref, info);
          const grip = horiz ? { x: door.x + door.w * .8, y: door.y + .004, w: .012, h: .01 } :
            { x: door.x + .004, y: door.y + door.h * .8, w: .01, h: .012 };
          localBox(owner, scene, grip, base + .88, .23, handle, ref, info);
        }
        return;
      }
      if (/commode|toilet|^wc$/.test(type)) {
        const ceramic = material(0xf3f0e8, { roughness: .18 });
        softBox(owner, scene, { x: r.x + r.w * .2, y: r.y + r.h * .22, w: r.w * .6, h: r.h * .7 },
          base + PREVIEW.finishM, .34, ceramic, ref, info);
        softBox(owner, scene, { x: r.x + r.w * .08, y: r.y + r.h * .2, w: r.w * .84, h: r.h * .73 },
          base + .34, .10, ceramic, ref, info);
        softBox(owner, scene, { x: r.x + r.w * .15, y: r.y, w: r.w * .7, h: r.h * .22 },
          base + .1, .65, ceramic, ref, info);
        softBox(owner, scene, { x: r.x + r.w * .25, y: r.y + r.h * .32, w: r.w * .5, h: r.h * .43 },
          base + .44, .005, material(0x6c7677, { roughness: .15 }), ref, info);
        localBox(owner, scene, { x: r.x + r.w * .43, y: r.y + r.h * .07, w: r.w * .14, h: r.h * .06 },
          base + .75, .01, material(0xa4abaa, { roughness: .2, metalness: .8 }), ref, info);
        return;
      }
      if (type === 'shower' || type === 'shower-head' || type === 'tap') {
        const chrome = material(0xb4babc, { roughness: .2, metalness: .85 });
        const tap = type === 'tap', height = tap ? .88 : 2.05;
        const stem = { x: r.x + r.w * .45, y: r.y + r.h * .06, w: r.w * .1, h: r.h * .1 };
        localBox(owner, scene, stem, base + (tap ? .73 : .95), tap ? .18 : 1.12, chrome, ref, info);
        localBox(owner, scene, { x: stem.x, y: stem.y, w: stem.w, h: r.h * .55 },
          base + height, .025, chrome, ref, info);
        softBox(owner, scene, { x: r.x + r.w * .2, y: r.y + r.h * .48, w: r.w * .6, h: r.h * .35 },
          base + height - .025, .025, chrome, ref, info);
        if (tap) {
          localBox(owner, scene, { x: r.x + r.w * .24, y: r.y + r.h * .1, w: r.w * .52, h: r.h * .12 },
            base + height + .025, .025, chrome, ref, info);
        } else {
          for (const t of [.3, .5, .7])
            localBox(owner, scene, { x: r.x + r.w * t, y: r.y + r.h * .58, w: r.w * .035, h: r.h * .06 },
              base + height - .03, .005, material(0x30383c), ref, info);
          if (type === 'shower') {
            softBox(owner, scene, r, base + PREVIEW.finishM, .05, material(0xebe8e0, { roughness: .3 }), ref, info);
            localBox(owner, scene, { x: r.x + r.w * .45, y: r.y + r.h * .45, w: r.w * .1, h: r.h * .1 },
              base + PREVIEW.finishM + .05, .006, chrome, ref, info);
          }
        }
        return;
      }
      if (/sink|basin/.test(type)) {
        const ceramic = material(0xeeeae1, { roughness: .2 });
        softBox(owner, scene, r, base + .73, .15, ceramic, ref, info);
        softBox(owner, scene, { x: r.x + r.w * .14, y: r.y + r.h * .12, w: r.w * .72, h: r.h * .7 },
          base + .88, .008, material(0x8d9b9d, { roughness: .26, metalness: .4 }), ref, info);
        localBox(owner, scene, { x: r.x + r.w * .47, y: r.y + r.h * .04, w: r.w * .06, h: r.h * .05 },
          base + .88, .18, material(0x9b9fa0, { roughness: .2, metalness: .85 }), ref, info);
        return;
      }
      if (/counter|kitchen|slab/.test(type)) {
        localBox(owner, scene, r, base + PREVIEW.finishM, 0.82, finish('oak', 0xd8cbbb), ref, info);
        softBox(owner, scene, r, base + PREVIEW.finishM + 0.82, 0.06, finish('stone', 0x5a5b57), ref, info);
        const topY = base + PREVIEW.finishM + 0.88;
        const horiz = r.w >= r.h;
        const longLen = horiz ? r.w : r.h, depth = horiz ? r.h : r.w;
        const subRect = (t0, t1, d0, d1) => horiz
          ? { x: r.x + longLen * t0, y: r.y + depth * d0, w: Math.max(EPS, longLen * (t1 - t0)), h: Math.max(EPS, depth * (d1 - d0)) }
          : { x: r.x + depth * d0, y: r.y + longLen * t0, w: Math.max(EPS, depth * (d1 - d0)), h: Math.max(EPS, longLen * (t1 - t0)) };
        const darkMetal = material(0x1f252c, { roughness: 0.35, metalness: 0.45 });
        const steel = material(0xb9c2c9, { roughness: 0.3, metalness: 0.55 });
        const otgGlass = material(0x27313d, { roughness: 0.2, metalness: 0.3 });
        localBox(owner, scene, subRect(0.32, 0.64, 0.14, 0.86), topY, 0.045, darkMetal, ref, info);
        for (const [bt, bd] of [[0.38, 0.28], [0.54, 0.28], [0.38, 0.62], [0.54, 0.62]]) {
          localBox(owner, scene, subRect(bt, bt + 0.08, bd, bd + 0.16), topY + 0.045, 0.02, steel, ref, info);
        }
        localBox(owner, scene, subRect(0.30, 0.66, 0.08, 0.84), base + 1.58, 0.14, steel, ref, info);
        localBox(owner, scene, subRect(0.41, 0.55, 0.10, 0.50), base + 1.72, Math.max(0.35, scene.wallHeightM - 1.74), steel, ref, info);
        if (longLen >= 1.1) {
          localBox(owner, scene, subRect(0.03, 0.17, 0.16, 0.80), topY, 0.30, steel, ref, info);
          localBox(owner, scene, subRect(0.05, 0.15, 0.78, 0.83), topY + 0.06, 0.18, otgGlass, ref, info);
          localBox(owner, scene, subRect(0.19, 0.28, 0.20, 0.76), topY, 0.31, darkMetal, ref, info);
          localBox(owner, scene, subRect(0.21, 0.26, 0.74, 0.82), topY + 0.08, 0.14, steel, ref, info);
          localBox(owner, scene, subRect(0.67, 0.77, 0.22, 0.76), topY, 0.22, material(0xeef2f6), ref, info);
          localBox(owner, scene, subRect(0.69, 0.75, 0.28, 0.70), topY + 0.22, 0.05, steel, ref, info);
          localBox(owner, scene, subRect(0.81, 0.93, 0.28, 0.72), topY, 0.16, material(0xeef2f6), ref, info);
          localBox(owner, scene, subRect(0.84, 0.90, 0.34, 0.66), topY + 0.16, 0.20, steel, ref, info);
          localBox(owner, scene, subRect(0.83, 0.91, 0.33, 0.67), topY + 0.36, 0.03, darkMetal, ref, info);
        }
        return;
      }
      if (/refrigerator|fridge/.test(type)) {
        const bodyMat = material(0xbcc4cc, { roughness: 0.28, metalness: 0.45 });
        const seamMat = material(0x47525e, { roughness: 0.4, metalness: 0.4 });
        localBox(owner, scene, r, base + PREVIEW.finishM, 1.80, bodyMat, ref, info);
        localBox(owner, scene, { x: r.x - 0.005, y: r.y - 0.005, w: r.w + 0.01, h: r.h + 0.01 }, base + 1.24, 0.02, seamMat, ref, info);
        return;
      }
      if (type === 'workstation') {
        const topMat = material(0x9a7b5c), legMat = material(0x2f3742, { roughness: 0.4, metalness: 0.45 });
        const screenMat = material(0x161c24, { roughness: 0.2, metalness: 0.25 });
        localBox(owner, scene, r, base + 0.72, 0.05, topMat, ref, info);
        const leg = Math.min(0.06, r.w * 0.08, r.h * 0.08);
        for (const [lx, ly] of [[r.x + 0.03, r.y + 0.03], [r.x + r.w - leg - 0.03, r.y + 0.03],
          [r.x + 0.03, r.y + r.h - leg - 0.03], [r.x + r.w - leg - 0.03, r.y + r.h - leg - 0.03]]) {
          localBox(owner, scene, { x: lx, y: ly, w: leg, h: leg }, base + PREVIEW.finishM, 0.72 - PREVIEW.finishM, legMat, ref, info);
        }
        const horiz = r.w >= r.h;
        const longLen = horiz ? r.w : r.h, depth = horiz ? r.h : r.w;
        const subRect = (t0, t1, d0, d1) => horiz
          ? { x: r.x + longLen * t0, y: r.y + depth * d0, w: Math.max(EPS, longLen * (t1 - t0)), h: Math.max(EPS, depth * (d1 - d0)) }
          : { x: r.x + depth * d0, y: r.y + longLen * t0, w: Math.max(EPS, depth * (d1 - d0)), h: Math.max(EPS, longLen * (t1 - t0)) };
        localBox(owner, scene, subRect(0.47, 0.53, 0.08, 0.16), base + 0.77, 0.42, legMat, ref, info);
        localBox(owner, scene, subRect(0.22, 0.78, 0.12, 0.22), base + 1.04, 0.04, legMat, ref, info);
        localBox(owner, scene, subRect(0.08, 0.47, 0.16, 0.23), base + 0.92, 0.34, screenMat, ref, info);
        localBox(owner, scene, subRect(0.53, 0.92, 0.16, 0.23), base + 0.92, 0.34, screenMat, ref, info);
        return;
      }
      if (type === 'office-chair') {
        const metalMat = material(0x2f3742, { roughness: 0.4, metalness: 0.5 });
        const cushionMat = material(0x3a4856);
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        const stem = Math.min(0.08, r.w * 0.2, r.h * 0.2);
        localBox(owner, scene, { x: r.x + r.w * 0.1, y: cy - stem / 2, w: r.w * 0.8, h: stem }, base + PREVIEW.finishM, 0.06, metalMat, ref, info);
        localBox(owner, scene, { x: cx - stem / 2, y: r.y + r.h * 0.1, w: stem, h: r.h * 0.8 }, base + PREVIEW.finishM, 0.06, metalMat, ref, info);
        localBox(owner, scene, { x: cx - stem / 2, y: cy - stem / 2, w: stem, h: stem }, base + 0.06, 0.38, metalMat, ref, info);
        localBox(owner, scene, { x: r.x + r.w * 0.12, y: r.y + r.h * 0.12, w: r.w * 0.76, h: r.h * 0.76 }, base + 0.44, 0.07, cushionMat, ref, info);
        localBox(owner, scene, { x: r.x + r.w * 0.14, y: r.y + r.h * 0.76, w: r.w * 0.72, h: Math.max(0.07, r.h * 0.14) }, base + 0.51, 0.48, cushionMat, ref, info);
        return;
      }
      if (/dining|table/.test(type)) {
        const topMat = /dining/.test(type) ? finish('stone', 0xbeb3a1) : finish('oak');
        const legMat = material(0x4b443b, { roughness: .4, metalness: .35 });
        softBox(owner, scene, r, base + 0.72, 0.06, topMat, ref, info);
        const leg = Math.min(0.08, r.w * 0.12, r.h * 0.12);
        for (const [lx, ly] of [[r.x, r.y], [r.x + r.w - leg, r.y], [r.x, r.y + r.h - leg], [r.x + r.w - leg, r.y + r.h - leg]]) {
          localBox(owner, scene, { x: lx, y: ly, w: leg, h: leg }, base + PREVIEW.finishM, 0.72 - PREVIEW.finishM, legMat, ref, info);
        }
        return;
      }
      if (/chair|stool/.test(type)) {
        const upholstery = finish('linen', 0xb9ab97), legs = material(0x554d42, { metalness: .25 });
        const leg = Math.min(.04, r.w * .08, r.h * .08);
        for (const x of [r.x + leg, r.x + r.w - leg * 2])
          for (const y of [r.y + leg, r.y + r.h - leg * 2])
            localBox(owner, scene, { x, y, w: leg, h: leg }, base + PREVIEW.finishM, .4, legs, ref, info);
        softBox(owner, scene, r, base + .42, .08, upholstery, ref, info);
        if (!/stool/.test(type)) softBox(owner, scene,
          { x: r.x, y: r.y + r.h * .82, w: r.w, h: r.h * .18 },
          base + .48, .36, upholstery, ref, info);
        return;
      }
      const height = /sink|basin/.test(type) ? 0.88 : /desk/.test(type) ? 0.75 : /chair|toilet|wc/.test(type) ? 0.48 : 0.6;
      localBox(owner, scene, r, base + PREVIEW.finishM, height, material(0x9aa6a4), ref, info);
    };
    try {
      const groundScene = validScenes.reduce((a, b) => a.floorElevationM < b.floorElevationM ? a : b);
      const plot = groundScene.coordinateSpace === 'site-local' ? groundScene.plot : groundScene.floor;
      localBox(group, groundScene, { x: plot.x - 0.5, y: plot.y - 0.5, w: plot.w + 1, h: plot.h + 1 },
        groundScene.floorElevationM - PREVIEW.slabM - 0.06, 0.04, material(0xe6e1d7));
      const seenWalls = new Set(), seenObstacles = new Set();
      for (const scene of shown) {
        const owner = new THREE.Group();
        owner.name = scene.floorId;
        group.add(owner);
        const floorName = floorNames.get(scene.floorId) || scene.floorId || 'Floor';
        floors.push({ id: scene.floorId, name: floorName, elevationM: scene.floorElevationM });
        const detail = (label, note = '') => ({ label, note, floorId: scene.floorId, floorName });
        const base = scene.floorElevationM;
        const footprint = validRect(scene.building) ? scene.building : scene.floor;
        localBox(owner, scene, footprint, base - PREVIEW.slabM, PREVIEW.slabM, material(0xd1cbc0));
        const roofThickness = finite(project.building?.roofThicknessM, 0.15);
        if (roofThickness > EPS) {
          const roof = localBox(owner, scene, footprint, base + scene.wallHeightM, roofThickness, material(0xadb6be));
          roof.visible = !options.cutaway;
          roofs.push(roof);
        }
        const nextAbove = validScenes
          .filter(other => other.floorElevationM > base + EPS)
          .sort((a, b) => a.floorElevationM - b.floorElevationM)[0] || null;
        const stairRiseM = nextAbove ? nextAbove.floorElevationM - base : scene.wallHeightM;
        for (const room of scene.rooms || []) {
          const regions = roomFloorRegions(room);
          if (!regions.length) continue;
          const type = String(room.type || '').toLowerCase();
          const mat = /bath|toilet|utility|kitchen|lift/.test(type) ? finish('stone') : finish('oak');
          const ref = { kind: 'room', id: room.id };
          const info = detail(room.label || 'Room',
            type === 'staircase'
              ? (nextAbove
                  ? 'Schematic two-flight staircase rising to the next floor elevation; tread/riser geometry and slab openings are not engineered.'
                  : 'Schematic two-flight staircase (illustrative ceiling-height rise; no upper floor elevation linked).')
              : type === 'lift' && room.liftEnclosure === 'open'
                ? 'Schematic open lift frame; shaft structure and clearances are not engineered.' :
                  'Wood/stone finishes are illustrative styling, not saved material specifications.');
          // Valid clipping fragments can be thinner than the legacy full-box cutoff.
          for (const region of regions)
            localBox(owner, scene, region, base, PREVIEW.finishM, mat, ref, info, 0);
          if (type === 'staircase' && validRect(room.rect) && stairRiseM > EPS) {
            const r = room.rect, horiz = r.w >= r.h;
            const length = horiz ? r.w : r.h, across = horiz ? r.h : r.w;
            const validEdges = horiz ? ['W', 'E'] : ['N', 'S'];
            const refBox = validRect(scene.building) ? scene.building : scene.floor;
            const stairCentre = horiz ? r.x + r.w / 2 : r.y + r.h / 2;
            const refCentre = horiz ? refBox.x + refBox.w / 2 : refBox.y + refBox.h / 2;
            const fallbackEdge = stairCentre >= refCentre ? validEdges[0] : validEdges[1];
            const entry = validEdges.includes(room.stairEntryEdge) ? room.stairEntryEdge : fallbackEdge;
            const reverse = entry === 'E' || entry === 'S';
            const uvRect = (u0, u1, v0, v1) => horiz
              ? { x: r.x + (reverse ? length - u1 : u0), y: r.y + v0, w: u1 - u0, h: v1 - v0 }
              : { x: r.x + v0, y: r.y + (reverse ? length - u1 : u0), w: v1 - v0, h: u1 - u0 };
            const landing = Math.min(across * 0.48, length * 0.36);
            const run = Math.max(EPS, length - landing);
            const steps = 7, halfH = stairRiseM / 2, riser = halfH / steps, tread = run / steps;
            const pad = across * 0.04, mid = across * 0.5, slab = Math.min(0.16, Math.max(riser, 0.12));
            const stepMat = material(0xc6b39b), railMat = material(0x6b7680);
            for (let i = 0; i < steps; i++) {
              const u0 = i * tread, u1 = (i + 1) * tread;
              localBox(owner, scene, uvRect(u0, u1, mid + pad * 0.5, across - pad),
                base + PREVIEW.finishM, Math.max(EPS, (i + 1) * riser - PREVIEW.finishM), stepMat, ref, info);
              const ru0 = run - (i + 1) * tread, ru1 = run - i * tread;
              const top = base + halfH + (i + 1) * riser;
              localBox(owner, scene, uvRect(ru0, ru1, pad, mid - pad * 0.5),
                Math.max(base + halfH - slab, top - slab - riser * 0.5), slab + riser * 0.5, stepMat, ref, info);
            }
            localBox(owner, scene, uvRect(run, length, pad, across - pad),
              base + halfH - slab, slab, stepMat, ref, info);
            localBox(owner, scene, uvRect(0, run, mid - 0.03, mid + 0.03),
              base + PREVIEW.finishM, Math.min(stairRiseM, halfH + 0.9), railMat, ref, info);
          } else if (type === 'lift' && room.liftEnclosure === 'open' && validRect(room.rect) && scene.wallHeightM > EPS) {
            const r = room.rect, post = Math.min(0.08, r.w * 0.08, r.h * 0.08);
            const frameMat = material(0x5b6770, { roughness: 0.45, metalness: 0.25 });
            const cabMat = material(0x8ab8c9, { transparent: true, opacity: 0.18, depthWrite: false });
            for (const px of [r.x, r.x + r.w - post]) {
              for (const py of [r.y, r.y + r.h - post]) {
                localBox(owner, scene, { x: px, y: py, w: post, h: post }, base + PREVIEW.finishM,
                  Math.max(EPS, scene.wallHeightM - PREVIEW.finishM), frameMat, ref, info);
              }
            }
            const inset = Math.min(0.08, r.w * 0.1, r.h * 0.1);
            const cabH = Math.min(2.25, Math.max(EPS, scene.wallHeightM - 0.2));
            localBox(owner, scene, { x: r.x + inset, y: r.y + inset, w: Math.max(EPS, r.w - 2 * inset), h: Math.max(EPS, r.h - 2 * inset) },
              base + PREVIEW.finishM + 0.04, cabH, cabMat, ref, info);
          }
        }
        for (const balcony of scene.balconies || []) {
          if (!validRect(balcony.rect) || typeof balcony.id !== 'string' || !balcony.id) {
            warnings.push('A supplied balcony has unavailable geometry or identity; no replacement footprint was inferred.');
            continue;
          }
          localBox(owner, scene, balcony.rect, base - PREVIEW.slabM, PREVIEW.slabM, material(0xb7b9a8),
            { kind: 'balcony', id: balcony.id }, detail(balcony.label || 'Balcony',
              'Supplied balcony footprint; the 0.14 m slab thickness is schematic, not a designed slab or verified support. No railing is inferred. '));
        }
        const walls = new Map((scene.walls || []).map(wall => [wall.id, wall]));
        const hosted = new Map();
        for (const opening of scene.openings || []) {
          if (opening.unresolved || opening.resolved === false) continue;
          if (!hosted.has(opening.wallId)) hosted.set(opening.wallId, []);
          hosted.get(opening.wallId).push(opening);
        }
        for (const wall of walls.values()) {
          const key = `${scene.floorId}\u0000${wall.id}`;
          if (seenWalls.has(key)) continue;
          seenWalls.add(key);
          if (wall.openEdge) {
            // Ground floor open verandah / corridor has no railings; upper floors render schematic parapet + open railing.
            if (base <= groundScene.floorElevationM + EPS) continue;
            const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
            if (len <= EPS) continue;
            const ref = { kind: 'wall', id: wall.id };
            const info = detail('Open verandah edge', 'Schematic upper-floor open balcony/corridor parapet and railing; not engineered guarding.');
            const curbMat = material(0xd7d1c3), railMat = material(0x5b6770, { roughness: 0.45, metalness: 0.25 });
            bar(owner, scene, wall.start, wall.end, wall.thicknessM, base, 0.14, curbMat, ref, info);
            bar(owner, scene, wall.start, wall.end, 0.05, base + 0.98, 0.05, railMat, ref, info);
            const posts = Math.max(2, Math.ceil(len / 1.2) + 1);
            for (let i = 0; i < posts; i++) {
              const t = posts === 1 ? 0.5 : i / (posts - 1);
              const px = wall.start.x + (wall.end.x - wall.start.x) * t;
              const py = wall.start.y + (wall.end.y - wall.start.y) * t;
              localBox(owner, scene, { x: px - 0.02, y: py - 0.02, w: 0.04, h: 0.04 }, base + 0.14, 0.84, railMat, ref, info);
            }
            continue;
          }
          const positions = wallSurfaceData(wall, hosted.get(wall.id), scene);
          if (!positions.length) continue;
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
          geometry.computeVertexNormals();
          const uv = [];
          const alongX = Math.abs(wall.end.x - wall.start.x) > EPS;
          const a = finite(scene.headingDeg) * Math.PI / 180;
          for (let i = 0; i < positions.length; i += 3) {
            const x = positions[i] * Math.cos(a) + positions[i + 2] * Math.sin(a);
            const y = -positions[i] * Math.sin(a) + positions[i + 2] * Math.cos(a);
            uv.push(alongX ? x : y, positions[i + 1]);
          }
          geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
          const colors = [];
          for (let i = 1; i < positions.length; i += 3) {
            const height = Math.max(0, positions[i] - finite(wall.baseM, base));
            const shade = .86 + .14 * (1 - Math.exp(-height * 4));
            colors.push(shade, shade, shade);
          }
          geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
          const wallMesh = add(owner, geometry, finish('plaster', wall.exterior ? 0xf3eee5 : 0xffffff, { vertexColors: true }),
            { kind: 'wall', id: wall.id }, detail(wall.exterior ? 'Exterior wall' : 'Shared partition',
              'Structural role is not verified.'));
          const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
          const ux = (wall.end.x - wall.start.x) / length, uy = (wall.end.y - wall.start.y) / length;
          const skirting = material(0xe6dfd1, { roughness: .55 });
          const strips = wallGrid(wall, hosted.get(wall.id)).cells.filter(cell => cell.bottomM <= EPS);
          for (const cell of strips) for (const sign of [-1, 1]) {
            const depth = wall.thicknessM / 2 + .006;
            const at = offset => ({ x: wall.start.x + ux * offset - uy * depth * sign,
              y: wall.start.y + uy * offset + ux * depth * sign });
            const trim = bar(wallMesh, scene, at(cell.startM), at(cell.endM), .014,
              finite(wall.baseM, base), Math.min(.095, cell.topM), skirting);
            if (trim) trim.userData.entityRef = wallMesh.userData.entityRef;
          }
          if (!strips.length) skirting.dispose();
        }
        for (const opening of scene.openings || []) {
          const wall = walls.get(opening.wallId);
          // A full-wall aperture can remove all masonry while retaining its leaf/glass.
          if (!wall || opening.unresolved || opening.resolved === false) continue;
          if (!['hinged', 'sliding', 'window'].includes(opening.kind)) continue;
          const length = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
          if (length <= EPS || opening.widthM <= EPS || opening.heightM <= EPS) continue;
          const at = offset => ({
            x: wall.start.x + (wall.end.x - wall.start.x) * offset / length,
            y: wall.start.y + (wall.end.y - wall.start.y) * offset / length
          });
          const left = at(opening.offsetM), right = at(opening.offsetM + opening.widthM);
          const low = finite(wall.baseM, base) + opening.sillM;
          const ref = { kind: opening.kind === 'window' ? 'window' : 'door', id: opening.id };
          const operation = `${Math.round(clamp(finite(opening.openFraction), 0, 1) * 100)}% operating input.`;
          const info = detail(opening.kind === 'window' ? 'Window' : `${opening.kind === 'hinged' ? 'Hinged' : 'Sliding'} door`,
            opening.kind === 'hinged' ? `${operation} Leaf and frame dimensions are schematic.` :
              `${operation} Pane/track motion is unspecified; the glazing shown is not a measured free opening.`);
          const frame = material(opening.kind === 'window' ? 0x353b3b : 0x6b6254, { roughness: .36, metalness: .45 });
          const frameWidth = Math.min(PREVIEW.frameM, opening.widthM / 6, opening.heightM / 6);
          bar(owner, scene, left, right, frameWidth, low + opening.heightM - frameWidth, frameWidth, frame, ref, info);
          if (opening.kind !== 'hinged') {
            bar(owner, scene, left, right, frameWidth, low, frameWidth, frame, ref, info);
          }
          for (const offset of [opening.offsetM + frameWidth / 2, opening.offsetM + opening.widthM - frameWidth / 2]) {
            const p = at(offset);
            localBox(owner, scene, { x: p.x - frameWidth / 2, y: p.y - frameWidth / 2, w: frameWidth, h: frameWidth },
              low, opening.heightM, frame, ref, info);
          }
          if (opening.kind === 'hinged') {
            for(let index=0;index<(opening.leafCount||1);index++){
            const leaf = doorLeaf(opening, wall, model,index);
            bar(owner, scene, leaf.hinge, leaf.end, PREVIEW.doorLeafM, low + 0.015,
              Math.max(EPS, opening.heightM - 0.03), finish('oak', 0xc8b599), ref, info);
            const dx = leaf.end.x - leaf.hinge.x, dy = leaf.end.y - leaf.hinge.y;
            const span = Math.hypot(dx, dy), nx = -dy / span, ny = dx / span;
            const panelAt = t => ({ x: leaf.hinge.x + dx * t + nx * .022,
              y: leaf.hinge.y + dy * t + ny * .022 });
            bar(owner, scene, panelAt(.12), panelAt(.88), .012, low + .18,
              Math.max(EPS, opening.heightM - .36), finish('oak', 0xd4c1a5), ref, info);
            bar(owner, scene, panelAt(.76), panelAt(.9), .028, low + 1.02,
              .025, material(0x8c7960, { roughness: .24, metalness: .85 }), ref, info);
            }
          } else {
            const glass = new THREE.MeshPhysicalMaterial({ color: 0xdce5e2, roughness: .08, metalness: 0,
              clearcoat: 1, transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide });
            const style = opening.kind === 'window' ? opening.windowType : undefined;
            const operation = style === 'sealed' ? 0 : clamp(finite(opening.openFraction), 0, 1);
            const width = opening.widthM - 2 * frameWidth, height = opening.heightM - 2 * frameWidth;
            const pane = (offset, span, bottom, tall, hinge, rotation, track = 0) => {
              const pivot = new THREE.Group();
              owner.add(pivot);
              const anchor = toThree(at(offset + (hinge === 'side' ? 0 : span / 2)), scene, bottom +
                (hinge === 'top' ? tall : hinge === 'bottom' ? 0 : tall / 2));
              const direction = toThree(at(offset + (hinge === 'side' ? 0 : span / 2) + .1), scene, anchor.y);
              pivot.position.set(anchor.x, anchor.y, anchor.z);
              pivot.rotation.y = -Math.atan2(direction.z - anchor.z, direction.x - anchor.x);
              pivot.position.add(new THREE.Vector3(Math.sin(pivot.rotation.y), 0, Math.cos(pivot.rotation.y)).multiplyScalar(track));
              if (hinge === 'side' || hinge === 'centre') pivot.rotation.y += rotation;
              else pivot.rotation.x = rotation;
              const mesh = add(pivot, new THREE.BoxGeometry(span, tall, PREVIEW.glassM), glass, ref, info);
              mesh.position.set(hinge === 'side' ? span / 2 : 0,
                hinge === 'top' ? -tall / 2 : hinge === 'bottom' ? tall / 2 : 0, 0);
              mesh.userData.windowStyle = style;
              const rail = Math.min(.025, span / 8, tall / 8);
              for (const [w, h, x, y] of [[span, rail, 0, (tall - rail) / 2], [span, rail, 0, -(tall - rail) / 2],
                [rail, tall, (span - rail) / 2, 0], [rail, tall, -(span - rail) / 2, 0]]) {
                const sash = add(mesh, new THREE.BoxGeometry(w, h, .025), frame, ref, info);
                sash.position.set(x, y, 0);
              }
            };
            const start = opening.offsetM + frameWidth, bottom = low + frameWidth;
            if (style === 'louvered') {
              const count = Math.max(2, Math.ceil(height / .18));
              for (let i = 0; i < count; i++)
                pane(start, width, bottom + i * height / count, height / count * .92, 'blade', operation * Math.PI / 3);
            } else if (style === 'sliding2' || style === 'sliding3') {
              const count = style === 'sliding3' ? 3 : 2, span = width / count;
              for (let i = 0; i < count; i++) {
                pane(start + i * span + (i === 0 ? operation * span * .85 : 0), span, bottom, height, 'fixed', 0, i * .025);
                if (i > 0) bar(owner, scene, at(start + i * span), at(start + i * span + frameWidth / 2),
                  PREVIEW.frameM, bottom, height, frame, ref, info);
              }
            } else if (['awning', 'hopper', 'pivot', 'casement', 'sealed'].includes(style)) {
              const hinge = { awning: 'top', hopper: 'bottom', pivot: 'centre', casement: 'side', sealed: 'fixed' }[style];
              pane(start, width, bottom, height, hinge, operation * (hinge === 'top' ? -1 : 1) *
                (hinge === 'side' || hinge === 'centre' ? Math.PI / 2 : Math.PI / 4));
            } else bar(owner, scene, at(start), at(start + width), PREVIEW.glassM, bottom, height, glass, ref, info);
            if (!style && opening.widthM > 1.3) {
              const middle = at(opening.offsetM + opening.widthM / 2);
              localBox(owner, scene, { x: middle.x - frameWidth / 3, y: middle.y - frameWidth / 3,
                w: frameWidth * 2 / 3, h: frameWidth * 2 / 3 },
                low, opening.heightM, frame, ref, info);
            }
            if (opening.kind === 'window' && wall.exterior && opening.widthM > .8) {
              const cloth = finish('linen', 0xf2eee5);
              const width = Math.min(.24, opening.widthM * .12), depth = Math.max(.015, wall.thicknessM / 2);
              for (const start of [opening.offsetM + frameWidth, opening.offsetM + opening.widthM - frameWidth - width]) {
                const clothGeometry = new THREE.PlaneGeometry(width, opening.heightM - 2 * frameWidth, 18, 1);
                const vertices = clothGeometry.attributes.position;
                for (let i = 0; i < vertices.count; i++)
                  vertices.setZ(i, Math.sin((vertices.getX(i) / width + .5) * Math.PI * 8) * .014);
                clothGeometry.computeVertexNormals();
                const curtain = add(owner, clothGeometry, cloth, ref, info);
                const p = toThree(at(start + width / 2), scene, low + opening.heightM / 2);
                const q = toThree(at(start + width / 2 + .1), scene, low + opening.heightM / 2);
                curtain.position.set(p.x, p.y, p.z);
                curtain.rotation.y = -Math.atan2(q.z - p.z, q.x - p.x);
                const normal = new THREE.Vector3(-(q.z - p.z), 0, q.x - p.x).normalize();
                curtain.position.addScaledVector(normal, depth);
                cloth.side = THREE.DoubleSide;
              }
            }
          }
        }
        for (const item of scene.furniture || []) {
          const angle = { N: 0, E: 90, S: 180, W: 270 }[item.headLocal] || 0;
          if (angle && validRect(item.rect) && ['commode', 'shower', 'shower-head', 'tap'].includes(item.type)) {
            const r = item.rect, sideways = angle === 90 || angle === 270;
            const w = sideways ? r.h : r.w, h = sideways ? r.w : r.h;
            const centre = toThree({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, scene, 0);
            const turned = new THREE.Group();
            owner.add(turned);
            renderFurnitureItem(turned, scene, base, { ...item, rect: {
              x: r.x + r.w / 2 - w / 2, y: r.y + r.h / 2 - h / 2, w, h
            } }, detail);
            turned.children.forEach(mesh => mesh.position.sub(new THREE.Vector3(centre.x, 0, centre.z)));
            turned.position.set(centre.x, 0, centre.z);
            turned.rotation.y = -angle * Math.PI / 180;
          } else renderFurnitureItem(owner, scene, base, item, detail);
        }
        for (const obstacle of scene.obstacles || []) {
          if (!validRect(obstacle) || !Number.isFinite(obstacle.heightM) || obstacle.heightM <= 0 ||
            !['building', 'tree'].includes(obstacle.type)) continue;
          const obstacleBase = finite(obstacle.baseM, base);
          const p = toThree({ x: obstacle.x + obstacle.w / 2, y: obstacle.y + obstacle.h / 2 }, scene, obstacleBase);
          const key = JSON.stringify([obstacle.type, p.x, p.y, p.z, obstacle.w, obstacle.h, obstacle.heightM, scene.headingDeg]);
          if (seenObstacles.has(key)) continue;
          seenObstacles.add(key);
          if (obstacle.type === 'tree') {
            const mesh = add(owner, new THREE.SphereGeometry(1, 12, 8), material(0x7c936d));
            mesh.scale.set(obstacle.w / 2, obstacle.heightM / 2, obstacle.h / 2);
            mesh.position.set(p.x, obstacleBase + obstacle.heightM / 2, p.z);
            mesh.rotation.y = -finite(scene.headingDeg) * Math.PI / 180;
          } else {
            localBox(owner, scene, obstacle, obstacleBase, obstacle.heightM, material(0x9b9d97));
          }
        }
        (scene.diagnostics || []).filter(d => ['warning', 'error'].includes(d.level))
          .forEach(d => warnings.push(d.message));
      }
      let structural = null;
      if (options.structuralIntent) {
        const result = options.structure, sceneById = new Map(shown.map(scene => [scene.floorId, scene]));
        const elements = result.elements.filter(e => sceneById.has(e.floorId));
        structural = { total: result.elements.length, shown: elements.length, solids: 0, grids: 0, missing: 0,
          findings: result.findings, objects: [] };
        for (const element of elements) {
          const object = structureObject(THREE, element, sceneById.get(element.floorId));
          if (!object) { structural.missing++; continue; }
          // Structural records are not part of the shared architectural selection schema.
          group.add(object);
          structural.objects.push(object);
          if (object.isLine) structural.grids++; else structural.solids++;
        }
      }
      const intentLayers = {}, sharedObjects = new Map();
      for (const domain of ['plumbing', 'drainage']) {
        if (!options[`${domain}Intent`]) continue;
        const isDrainage = domain === 'drainage';
        const result = isDrainage ? { ...options.drainage, fixtures: [] } : options.services;
        const sceneById = new Map(validScenes.map(scene => [scene.floorId, scene]));
        const selectedSystem = e => (isDrainage ? ['waste', 'rain'] : ['water', 'waste']).includes(e.system);
        const allRoutes = result.routes.filter(selectedSystem), allNodes = result.nodes.filter(selectedSystem);
        const ownsFloor = e => !options.activeOnly || e.floorId === project.activeFloorId;
        const routes = allRoutes.filter(e => ownsFloor(e) ||
          [e.from, e.to].some(ref => ref?.floorId === project.activeFloorId));
        const endpointKey = ref => JSON.stringify([ref?.floorId, ref?.entityId]);
        const endpoints = new Set(routes.flatMap(e => [endpointKey(e.from), endpointKey(e.to)]));
        const nodes = allNodes.filter(e => ownsFloor(e) || endpoints.has(endpointKey({ floorId: e.floorId, entityId: e.id })));
        const fixtures = result.fixtures.filter(ownsFloor);
        const hasPoint = p => p && ['x', 'y', 'z'].every(k => Number.isFinite(p[k]));
        const vector = (p, scene) => {
          const v = toThree(p, scene, p.z);
          return new THREE.Vector3(v.x, v.y, v.z);
        };
        const color = e => PLUMBING_COLORS[e.circuit] ?? PLUMBING_COLORS.unknown;
        const plumbing = intentLayers[domain] = {
          total: allRoutes.length + allNodes.length + result.fixtures.length,
          shown: routes.length + nodes.length + fixtures.length,
          routes: routes.length, nodes: nodes.length, fixtures: fixtures.length,
          segments: 0, gaps: 0, solids: 0, points: 0, missing: 0,
          foreignRoutes: options.activeOnly ? routes.filter(e => [e.floorId, e.from?.floorId, e.to?.floorId]
            .some(id => id && id !== project.activeFloorId)).length : 0,
          foreignNodes: options.activeOnly ? nodes.filter(e => e.floorId !== project.activeFloorId).length : 0,
          findings: result.findings, objects: [], schedule: []
        };
        const attach = (object, e, kind) => {
          const key = JSON.stringify([e.floorId, kind, e.id]);
          if (sharedObjects.has(key)) {
            disposeObject(object);
            const existing = sharedObjects.get(key);
            existing.userData[`${domain}Id`] = e.id;
            plumbing.objects.push(existing);
            return;
          }
          object.name = e.label || e.kind || e.id;
          object.userData = { [`${domain}Id`]: e.id, floorId: e.floorId, plumbingKind: kind, system: e.system ?? null,
            circuit: e.circuit ?? null, role: e.role ?? null, diameterMm: e.diameterMm ?? null };
          object.castShadow = object.receiveShadow = false;
          object.raycast = () => {};
          group.add(object);
          sharedObjects.set(key, object);
          plumbing.objects.push(object);
        };
        const metadata = e => isDrainage ? Object.fromEntries([
          'system', 'circuit', 'role', 'invertM', 'groundM', 'finishedFloorM', 'levelSource',
          'levelReference', 'accessRadiusM', 'discharge', 'invertBelowGroundM', 'finishedFloorAboveGroundM',
          'viaInvertsM', 'slope', 'slopeSource', 'slopeReference', 'clearanceM', 'gravityStatus'
        ].filter(key => Object.hasOwn(e, key)).map(key => [key, e[key]])) : {};
        for (const route of routes) {
          const scene = sceneById.get(route.floorId), vertices = [], points = route.points || [];
          plumbing.schedule.push({ kind: 'route', id: route.id, floorId: route.floorId, diameterMm: route.diameterMm ?? null, ...metadata(route) });
          for (let i = 1; i < points.length; i++) {
            if (!hasPoint(points[i - 1]) || !hasPoint(points[i])) { plumbing.gaps++; continue; }
            if (scene) vertices.push(vector(points[i - 1], scene), vector(points[i], scene));
          }
          if (!vertices.length) { plumbing.missing++; continue; }
          plumbing.segments += vertices.length / 2;
          attach(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(vertices),
            new THREE.LineBasicMaterial({ color: color(route), linewidth: 1, toneMapped: false })), route, 'route');
        }
        for (const node of nodes) {
          const scene = sceneById.get(node.floorId);
          plumbing.schedule.push({ kind: 'node', id: node.id, floorId: node.floorId, diameterMm: node.diameterMm ?? null, ...metadata(node) });
          if (!scene || !hasPoint(node.anchor)) { plumbing.missing++; continue; }
          attach(new THREE.Points(new THREE.BufferGeometry().setFromPoints([vector(node.anchor, scene)]),
            new THREE.PointsMaterial({ color: color(node), size: 7, sizeAttenuation: false, toneMapped: false })), node, 'node');
          plumbing.points++;
        }
        for (const fixture of fixtures) {
          const scene = sceneById.get(fixture.floorId);
          plumbing.schedule.push({ kind: 'fixture', id: fixture.id, floorId: fixture.floorId,
            widthM: fixture.widthM ?? null, depthM: fixture.depthM ?? null, heightM: fixture.heightM ?? null });
          if (!scene || !hasPoint(fixture.anchor) ||
            !['widthM', 'depthM', 'heightM'].every(k => Number.isFinite(fixture[k]) && fixture[k] > 0)) {
            plumbing.missing++; continue;
          }
          const object = new THREE.Mesh(new THREE.BoxGeometry(fixture.widthM, fixture.heightM, fixture.depthM),
            new THREE.MeshBasicMaterial({ color: 0x87b6b0, transparent: true, opacity: 0.35, depthWrite: false }));
          const p = toThree(fixture.anchor, scene, fixture.anchor.z + fixture.heightM / 2);
          object.position.set(p.x, p.y, p.z);
          object.rotation.y = -scene.headingDeg * Math.PI / 180;
          attach(object, fixture, 'fixture');
          plumbing.solids++;
        }
      }
      group.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(group);
      if (options.lightStudy) {
        intentLayers.lightStudy = buildLight(THREE, scenes, project, options.lightData, options.activeOnly);
        intentLayers.lightStudy.objects.forEach(object => group.add(object));
        group.updateMatrixWorld(true);
      }
      return { group, refs, pickables, roofs, bounds, floors, warnings: [...new Set(warnings)], obstacleCount: seenObstacles.size,
        ...(structural ? { structural } : {}), ...intentLayers };
    } catch (error) {
      disposeObject(group);
      throw error;
    }
  }

  function resolveSun(project, sunModel) {
    const selection = project.environment?.sunSelection;
    if (!selection || !sunModel?.calculate) return {
      vector: { east: 0.5, north: -0.4, up: 0.8 },
      label: 'Neutral inspection light. Choose site, date and time in SunCalc for a sun-direction preview.'
    };
    try {
      const result = sunModel.calculate({ ...project.site, ...selection });
      const vector = result.vector;
      if (!vector || ![vector.east, vector.north, vector.up].every(Number.isFinite)) throw new Error('Invalid sun direction.');
      return {
        vector,
        label: vector.up > 0 ?
          `Illustrative sun direction for ${selection.date} ${selection.time} (${project.site.timeZone}); shadows are not analysis results.` :
          'The saved sun is below the horizon. Neutral fill remains so the model can still be inspected.'
      };
    } catch (error) {
      return {
        vector: { east: 0.5, north: -0.4, up: 0.8 },
        label: `Neutral inspection light: saved solar inputs could not be used. ${String(error.message).slice(0, 180)}`
      };
    }
  }

  function buildWalkNavigation(scene) {
    // This is camera navigation over the compiled scene, not an authored wall/access graph.
    const clearance = 0.18, margin = 0.002, eyeY = finite(scene.floorElevationM) + 1.62;
    const doors = (scene.openings || []).filter(o => !o.unresolved && o.resolved !== false &&
      ['hinged', 'sliding', 'passage'].includes(o.kind) && o.sillM <= EPS && o.heightM >= 1.8);
    const obstacles = [], nodes = [], approaches = [];
    const frame = scene.coordinateSpace === 'site-local' ? scene.plot : scene.floor;
    const angle = finite(scene.headingDeg) * Math.PI / 180;
    const local = p => ({
      x: p.x * Math.cos(angle) + p.z * Math.sin(angle) + frame.w / 2,
      y: -p.x * Math.sin(angle) + p.z * Math.cos(angle) + frame.h / 2
    });
    const contains = (r, p) => p.x >= r.x - EPS && p.x <= r.x + r.w + EPS &&
      p.y >= r.y - EPS && p.y <= r.y + r.h + EPS;
    const inflate = r => ({ x: r.x - clearance, y: r.y - clearance,
      w: r.w + clearance * 2, h: r.h + clearance * 2 });
    const floor = validRect(scene.building) ? scene.building : scene.floor;
    const domain = { x: floor.x + clearance, y: floor.y + clearance,
      w: floor.w - clearance * 2, h: floor.h - clearance * 2 };
    const areas = [domain, ...(scene.rooms || []).filter(room => room.type === 'corridor').flatMap(roomFloorRegions)];
    for (const wall of scene.walls || []) {
      if (![wall.heightM, wall.thicknessM].every(Number.isFinite))
        throw new Error('Walkthrough needs supplied wall heights and thicknesses.');
      if (!(wall.heightM > 0)) continue;
      const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
      const length = Math.hypot(dx, dy);
      if (length <= EPS) continue;
      if (Math.abs(dx) > EPS && Math.abs(dy) > EPS)
        throw new Error('Walkthrough requires the current orthogonal wall geometry.');
      const ux = dx / length, uy = dy / length, half = finite(wall.thicknessM) / 2;
      const rect = (a, b, depth = half) => ({
        x: Math.min(wall.start.x + ux * a, wall.start.x + ux * b) - Math.abs(uy) * depth,
        y: Math.min(wall.start.y + uy * a, wall.start.y + uy * b) - Math.abs(ux) * depth,
        w: Math.abs(ux) * (b - a) + Math.abs(uy) * depth * 2,
        h: Math.abs(uy) * (b - a) + Math.abs(ux) * depth * 2
      });
      const openings = (scene.openings || []).filter(o => o.wallId === wall.id);
      const grid = wallGrid(wall, openings);
      const spans = [];
      for (const cell of grid.cells) {
        if (cell.bottomM < 1.8 && cell.topM > EPS)
          spans.push([cell.startM, cell.endM]);
      }
      // Windows, raised openings and undersized doors are not camera passages,
      // even when the rendered wall surface has an aperture.
      for (const opening of openings) {
        if (!doors.includes(opening) && !opening.unresolved && opening.resolved !== false)
          spans.push([opening.offsetM, opening.offsetM + opening.widthM]);
      }
      const merged = [];
      for (const span of spans.sort((a, b) => a[0] - b[0])) {
        const last = merged.at(-1);
        if (last && span[0] <= last[1] + EPS) last[1] = Math.max(last[1], span[1]);
        else merged.push([...span]);
      }
      for (const [start, end] of merged) obstacles.push(inflate(rect(start, end)));
      for (const door of doors.filter(o => o.wallId === wall.id)) {
        const offset = door.offsetM + door.widthM / 2;
        const center = { x: wall.start.x + ux * offset, y: wall.start.y + uy * offset };
        const depth = half + clearance + margin;
        for (const sign of [-1, 1]) nodes.push({
          x: center.x - uy * depth * sign, y: center.y + ux * depth * sign
        });
        if (!door.targetRoomId && door.widthM > clearance * 2) approaches.push(rect(door.offsetM + clearance,
          door.offsetM + door.widthM - clearance, half + 0.9));
      }
    }
    for (const room of scene.rooms || []) {
      if (room.reservationFootprint) obstacles.push(inflate(room.reservationFootprint));
      else if (['lift', 'staircase'].includes(room.type) && validRect(room.rect)) obstacles.push(inflate(room.rect));
    }
    for (const item of [...(scene.furniture || []), ...(scene.obstacles || [])]) {
      const rect = item.rect || item;
      if (validRect(rect)) obstacles.push(inflate(rect));
    }
    const free = p => [...areas, ...approaches].some(r => contains(r, p)) &&
      !obstacles.some(r => contains(r, p));
    const intersects = (a, b, r) => {
      let lo = 0, hi = 1;
      for (const [axis, size] of [['x', 'w'], ['y', 'h']]) {
        const delta = b[axis] - a[axis];
        if (Math.abs(delta) < EPS) {
          if (a[axis] < r[axis] || a[axis] > r[axis] + r[size]) return false;
        } else {
          const t1 = (r[axis] - a[axis]) / delta, t2 = (r[axis] + r[size] - a[axis]) / delta;
          lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
          if (lo > hi) return false;
        }
      }
      return [lo, hi];
    };
    const clear = (a, b) => {
      if (!free(a) || !free(b) || obstacles.some(r => intersects(a, b, r))) return false;
      const coverage = [...areas, ...approaches].map(r => intersects(a, b, r)).filter(Boolean)
        .sort((x, y) => x[0] - y[0]);
      let end = 0;
      for (const [lo, hi] of coverage) {
        if (lo > end + EPS) return false;
        end = Math.max(end, hi);
      }
      return end >= 1 - EPS;
    };
    for (const r of obstacles) for (const x of [r.x - margin, r.x + r.w + margin])
      for (const y of [r.y - margin, r.y + r.h + margin]) nodes.push({ x, y });
    for (const r of areas) for (const x of [r.x + clearance, r.x + r.w - clearance])
      for (const y of [r.y + clearance, r.y + r.h - clearance]) nodes.push({ x, y });
    const vertices = [...new Map(nodes.filter(free).map(p => [`${p.x},${p.y}`, p])).values()];
    const links = vertices.map(() => []);
    for (let i = 0; i < vertices.length; i++) for (let j = i + 1; j < vertices.length; j++) {
      if (!clear(vertices[i], vertices[j])) continue;
      const distance = Math.hypot(vertices[i].x - vertices[j].x, vertices[i].y - vertices[j].y);
      links[i].push([j, distance]); links[j].push([i, distance]);
    }
    const route = (from, to) => {
      const start = local(from), end = local(to);
      const unavailable = { status: 'unavailable', reason: 'No clear door route to this stop on the active floor.' };
      if (!free(start) || !free(end)) return unavailable;
      const points = [start, end, ...vertices], graph = [[], [], ...links.map(list =>
        list.map(([index, distance]) => [index + 2, distance]))];
      for (let i = 0; i < 2; i++) for (let j = i + 1; j < points.length; j++) {
        if (!clear(points[i], points[j])) continue;
        const distance = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
        graph[i].push([j, distance]); graph[j].push([i, distance]);
      }
      const distances = points.map(() => Infinity), previous = [], visited = new Set();
      distances[0] = 0;
      while (visited.size < points.length) {
        let nearest = -1;
        for (let i = 0; i < points.length; i++)
          if (!visited.has(i) && (nearest < 0 || distances[i] < distances[nearest])) nearest = i;
        if (nearest < 0 || !Number.isFinite(distances[nearest])) return unavailable;
        if (nearest === 1) break;
        visited.add(nearest);
        for (const [next, distance] of graph[nearest]) {
          if (distances[nearest] + distance < distances[next]) {
            distances[next] = distances[nearest] + distance; previous[next] = nearest;
          }
        }
      }
      const path = [];
      for (let i = 1; i !== undefined; i = previous[i]) path.unshift(toThree(points[i], scene, eyeY));
      return { status: 'ready', points: path, lengthM: distances[1] };
    };
    const stopPoint = (room, preferred) => {
      const regions = roomFloorRegions(room);
      const candidates = [preferred, ...regions.flatMap(r => {
        const inset = clearance + margin;
        if (r.w <= inset * 2 || r.h <= inset * 2) return [];
        return [{ x: r.x + r.w / 2, y: r.y + r.h / 2 },
          ...[r.x + inset, r.x + r.w - inset].flatMap(x =>
            [r.y + inset, r.y + r.h - inset].map(y => ({ x, y })))];
      })].filter(p => p && regions.some(r => contains(r, p)) && free(p));
      return candidates[0] || null;
    };
    return { route, stopPoint, canMove: (from, to) => clear(local(from), local(to)), freeLocal: free };
  }

  function walkMotion(route, fromLook, targetLook) {
    const phases = [], speed = 0.8, turnMs = 900;
    const direction = (a, b) => Math.atan2(-(b.x - a.x), -(b.z - a.z));
    const initial = route.points[0];
    let yaw = direction(initial, fromLook), time = 0;
    const add = (duration, a, b, nextYaw, moving) => {
      const delta = Math.atan2(Math.sin(nextYaw - yaw), Math.cos(nextYaw - yaw));
      if (!moving) duration = Math.max(duration, Math.abs(delta) * 1500 / (Math.PI / 2));
      phases.push({ start: time, duration, a, b, yaw, delta, moving });
      yaw += delta; time += duration;
    };
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i], nextYaw = direction(a, b);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length <= EPS) continue;
      add(turnMs, a, a, nextYaw, false);
      // Smoothstep peaks at 1.5; use that factor to cap the actual speed.
      add(Math.max(1200, length * 1500 / speed), a, b, nextYaw, true);
    }
    add(1200, route.points.at(-1), route.points.at(-1),
      direction(route.points.at(-1), targetLook), false);
    const sample = elapsed => {
      const phase = phases.find(p => elapsed < p.start + p.duration) || phases.at(-1);
      const t = clamp((elapsed - phase.start) / phase.duration, 0, 1), eased = t * t * (3 - 2 * t);
      const pos = {
        x: phase.a.x + (phase.b.x - phase.a.x) * eased,
        y: phase.a.y + (phase.b.y - phase.a.y) * eased,
        z: phase.a.z + (phase.b.z - phase.a.z) * eased
      };
      const viewYaw = phase.yaw + phase.delta * eased;
      const pitch = Math.atan2(targetLook.y - route.points.at(-1).y,
        Math.max(EPS, Math.hypot(targetLook.x - route.points.at(-1).x, targetLook.z - route.points.at(-1).z)));
      const initialPitch = Math.atan2(fromLook.y - initial.y,
        Math.max(EPS, Math.hypot(fromLook.x - initial.x, fromLook.z - initial.z)));
      const viewPitch = phase === phases[0] ? initialPitch * (1 - eased) :
        phase === phases.at(-1) ? pitch * eased : 0;
      return { pos, lookAt: { x: pos.x - Math.sin(viewYaw) * Math.cos(viewPitch),
        y: pos.y + Math.sin(viewPitch), z: pos.z - Math.cos(viewYaw) * Math.cos(viewPitch) } };
    };
    return { durationMs: time, sample };
  }

  function buildWalkthroughWaypoints(scene, navigation = null) {
    if (!scene || !Array.isArray(scene.rooms) || !scene.rooms.length) return { waypoints: [], legend: [] };
    const eyeY = finite(scene.floorElevationM, 0) + 1.62;
    const wallsById = new Map((scene.walls || []).map(w => [w.id, w]));
    navigation ||= buildWalkNavigation(scene);
    const rooms = scene.rooms.filter(r => validRect(r.rect) && roomFloorRegions(r).length &&
      !['lift', 'staircase'].includes(r.type));
    const roomColors = {
      living: '#d4a373', dining: '#c9a66b', bedroom: '#8a94c8', bathroom: '#5ca4b8',
      kitchen: '#7cb587', store: '#a68c72', pooja: '#d99b4e', study: '#7c9eb2',
      corridor: '#c4b8a3', passage: '#b5aa98', staircase: '#9c8a72', lift: '#7c8b99'
    };
    const colorOf = type => roomColors[String(type || '').toLowerCase()] || '#8f9aa6';
    const roomCenter = room => {
      const regions = [...roomFloorRegions(room)].sort((a, b) => (b.w * b.h) - (a.w * a.h));
      const r = regions[0] || room.rect;
      return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    };
    const doorMid = opening => {
      const wall = wallsById.get(opening.wallId);
      if (!wall) return null;
      const len = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
      if (len <= EPS) return null;
      const t = (opening.offsetM + opening.widthM / 2) / len;
      return {
        x: wall.start.x + (wall.end.x - wall.start.x) * t,
        y: wall.start.y + (wall.end.y - wall.start.y) * t,
        wall
      };
    };
    const doors = (scene.openings || []).filter(o =>
      !o.unresolved && o.resolved !== false && ['hinged', 'sliding', 'passage'].includes(o.kind));
    const doorBetween = (aId, bId) => doors.find(o =>
      (o.roomId === aId && o.targetRoomId === bId) || (o.roomId === bId && o.targetRoomId === aId)) || null;
    const furnInRoom = room => (scene.furniture || []).filter(f =>
      validRect(f.rect) && (f.roomId === room.sourceId || f.roomId === room.id));
    const living = rooms.find(r => r.type === 'living' && !r.derivedSpace) || rooms.find(r => r.type === 'living') || rooms[0];
    const corridor = rooms.find(r => r.type === 'corridor');
    const entranceDoor =
      doors.find(o => /main entrance/i.test(String(o.label || ''))) ||
      (corridor && living ? doorBetween(corridor.id, living.id) : null) ||
      doors.find(o => !o.targetRoomId && (o.roomId === living?.id || o.roomId === corridor?.id)) ||
      doors.find(o => !o.targetRoomId) || null;
    const makeStop = (id, label, roomId, color, posLocal, lookLocal, inTour = true) => {
      const room = rooms.find(r => r.id === roomId);
      if (room) posLocal = navigation.stopPoint(room, posLocal);
      if (!posLocal || !navigation.freeLocal(posLocal)) return {
        id, label, roomId, color, inTour: false, unavailable: true,
        reason: 'No unobstructed camera stop is available in the current usable floor space.'
      };
      const pos = toThree(posLocal, scene, eyeY);
      const lookAt = toThree(lookLocal, scene, eyeY - 0.12);
      if (Math.hypot(lookAt.x - pos.x, lookAt.z - pos.z) < 0.05) {
        lookAt.z += 1;
      }
      return { id, label, roomId, color, pos, lookAt, inTour };
    };
    const livingCenter = living ? roomCenter(living) : { x: 0, y: 0 };
    const eMid = entranceDoor ? doorMid(entranceDoor) : null;
    // Compute exterior/corridor vantage just outside the main entrance looking into Living.
    let entrancePos, entranceLook;
    if (eMid && living && !entranceDoor.targetRoomId) {
      const dx = eMid.wall.end.x - eMid.wall.start.x, dy = eMid.wall.end.y - eMid.wall.start.y;
      const dist = Math.max(EPS, Math.hypot(dx, dy));
      const sign = (-dy * (livingCenter.x - eMid.x) + dx * (livingCenter.y - eMid.y)) >= 0 ? 1 : -1;
      entrancePos = { x: eMid.x + dy / dist * sign * 0.65, y: eMid.y - dx / dist * sign * 0.65 };
      entranceLook = livingCenter;
    } else if (corridor && living) {
      entrancePos = roomCenter(corridor);
      entranceLook = livingCenter;
    } else {
      entrancePos = living ? navigation.stopPoint(living, livingCenter) : null;
      entranceLook = livingCenter;
    }
    const waypoints = [];
    const legend = [];
    const addedLegendRoomIds = new Set();
    const pushStop = (stop, addToLegend = true) => {
      if (!stop) return;
      const idx = waypoints.length;
      if (stop.inTour) waypoints.push(stop);
      if (addToLegend) {
        legend.push({ id: stop.id, label: stop.label, color: stop.color, stop, tourIndex: stop.inTour ? idx : -1 });
        if (stop.roomId) addedLegendRoomIds.add(stop.roomId);
      }
    };
    // 1. Main Entrance
    pushStop(makeStop('main-entrance', eMid ? 'Main Entrance' : 'Start', null, '#0f5b78', entrancePos, entranceLook, true), true);
    // 2. Living Room (face TV or Sofa if present, else center of home)
    if (living) {
      const livingFurn = furnInRoom(living);
      const tv = livingFurn.find(f => String(f.type || '').toLowerCase() === 'tv');
      const sofa = livingFurn.find(f => String(f.type || '').toLowerCase() === 'sofa');
      const livingPos = eMid
        ? { x: eMid.x + (livingCenter.x - eMid.x) * 0.25, y: eMid.y + (livingCenter.y - eMid.y) * 0.25 }
        : livingCenter;
      const livingLook = tv
        ? { x: tv.rect.x + tv.rect.w / 2, y: tv.rect.y + tv.rect.h / 2 }
        : sofa
          ? { x: sofa.rect.x + sofa.rect.w / 2, y: sofa.rect.y + sofa.rect.h / 2 }
          : { x: livingCenter.x + (livingCenter.x - entrancePos.x) * 0.4, y: livingCenter.y + (livingCenter.y - entrancePos.y) * 0.4 };
      pushStop(makeStop(`room-${living.id}`, living.label || 'Living Room', living.id, colorOf('living'), livingPos, livingLook, true), true);
    }
    // 3. Bedrooms + corresponding attached (ensuite) bathrooms
    const visitedBaths = new Set();
    const bedrooms = rooms.filter(r => r.type === 'bedroom' && !r.derivedSpace);
    const bathrooms = rooms.filter(r => r.type === 'bathroom' && !r.derivedSpace);
    for (const bed of bedrooms) {
      const c = roomCenter(bed);
      const entryDoor = doors.find(o => (o.roomId === bed.id || o.targetRoomId === bed.id) &&
        !bathrooms.some(b => b.id === o.roomId || b.id === o.targetRoomId));
      const dMid = entryDoor ? doorMid(entryDoor) : null;
      const bedPos = dMid ? { x: dMid.x + (c.x - dMid.x) * 0.24, y: dMid.y + (c.y - dMid.y) * 0.24 } : c;
      const bedFurn = furnInRoom(bed).find(f => String(f.type || '').toLowerCase() === 'bed');
      const bedLook = bedFurn
        ? { x: bedFurn.rect.x + bedFurn.rect.w / 2, y: bedFurn.rect.y + bedFurn.rect.h / 2 }
        : { x: c.x + (c.x - bedPos.x) * 0.5 || c.x + 0.6, y: c.y + (c.y - bedPos.y) * 0.5 };
      pushStop(makeStop(`room-${bed.id}`, bed.label || 'Bedroom', bed.id, colorOf('bedroom'), bedPos, bedLook, true), true);
      // Attached ensuite bathroom(s) linked by a shared door to this bedroom
      for (const bath of bathrooms) {
        if (visitedBaths.has(bath.id)) continue;
        const ensuiteDoor = doorBetween(bed.id, bath.id);
        if (!ensuiteDoor) continue;
        visitedBaths.add(bath.id);
        const bc = roomCenter(bath);
        const em = doorMid(ensuiteDoor);
        const bathPos = em ? { x: em.x + (bc.x - em.x) * 0.22, y: em.y + (bc.y - em.y) * 0.22 } : bc;
        pushStop(makeStop(`room-${bath.id}`, `${bath.label || 'Bathroom'} (Attached)`, bath.id, colorOf('bathroom'), bathPos, bc, true), true);
      }
    }
    // Shared / non-ensuite bathrooms
    for (const bath of bathrooms) {
      if (visitedBaths.has(bath.id)) continue;
      visitedBaths.add(bath.id);
      const bc = roomCenter(bath);
      const bd = doors.find(o => o.roomId === bath.id || o.targetRoomId === bath.id);
      const bm = bd ? doorMid(bd) : null;
      const bathPos = bm ? { x: bm.x + (bc.x - bm.x) * 0.22, y: bm.y + (bc.y - bm.y) * 0.22 } : bc;
      pushStop(makeStop(`room-${bath.id}`, bath.label || 'Bathroom', bath.id, colorOf('bathroom'), bathPos, bc, true), true);
    }
    // 4. Dining (if present) & Kitchen
    for (const room of rooms.filter(r => r.type === 'dining' && !r.derivedSpace)) {
      const c = roomCenter(room);
      const table = furnInRoom(room).find(f => /dining|table/i.test(String(f.type || '')));
      const dDoor = doors.find(o => o.roomId === room.id || o.targetRoomId === room.id);
      const dm = dDoor ? doorMid(dDoor) : null;
      const pos = dm ? { x: dm.x + (c.x - dm.x) * 0.24, y: dm.y + (c.y - dm.y) * 0.24 } : c;
      const look = table ? { x: table.rect.x + table.rect.w / 2, y: table.rect.y + table.rect.h / 2 } : c;
      pushStop(makeStop(`room-${room.id}`, room.label || 'Dining', room.id, colorOf('dining'), pos, look, true), true);
    }
    for (const kitchen of rooms.filter(r => r.type === 'kitchen' && !r.derivedSpace)) {
      const kc = roomCenter(kitchen);
      const kd = doors.find(o => o.roomId === kitchen.id || o.targetRoomId === kitchen.id);
      const km = kd ? doorMid(kd) : null;
      const slab = furnInRoom(kitchen).find(f => /counter|kitchen|slab/i.test(String(f.type || '')));
      const kPos = km ? { x: km.x + (kc.x - km.x) * 0.24, y: km.y + (kc.y - km.y) * 0.24 } : kc;
      const kLook = slab ? { x: slab.rect.x + slab.rect.w / 2, y: slab.rect.y + slab.rect.h / 2 } : kc;
      pushStop(makeStop(`room-${kitchen.id}`, kitchen.label || 'Kitchen', kitchen.id, colorOf('kitchen'), kPos, kLook, true), true);
    }
    // Extra navigable rooms (Store Room, Pooja, Study, Open Corridor) in clickable legend
    for (const room of rooms) {
      if (addedLegendRoomIds.has(room.id) || ['staircase', 'lift'].includes(room.type)) continue;
      if (room.derivedSpace && room.type !== 'store') continue;
      const rc = roomCenter(room);
      const rd = doors.find(o => o.roomId === room.id || o.targetRoomId === room.id);
      const rm = rd ? doorMid(rd) : null;
      const rPos = rm ? { x: rm.x + (rc.x - rm.x) * 0.4, y: rm.y + (rc.y - rm.y) * 0.4 } : rc;
      const rLook = Math.hypot(rc.x - rPos.x, rc.y - rPos.y) > 0.1 ? rc : { x: rc.x + 0.6, y: rc.y };
      pushStop(makeStop(`room-${room.id}`, room.label || room.type, room.id, colorOf(room.type), rPos, rLook, false), true);
    }
    // 5. Return through Living Room -> Exit
    if (living) {
      pushStop(makeStop('living-return', 'Living (Return)', living.id, colorOf('living'), livingCenter, entrancePos, true), false);
    }
    const exitPos = entrancePos;
    pushStop(makeStop('exit', 'Exit', null, '#475569', exitPos, livingCenter, true), true);
    return { waypoints, legend };
  }

  function loadEngine() {
    if (root.location?.protocol === 'file:') return Promise.reject(new Error(
      '3D needs HTTP or HTTPS: browsers block these local ES modules on file://. Serve the complete HomePlanner folder with a local static server, then open its localhost address. The 2D plan still works here.'
    ));
    if (!enginePromise) {
      const base = new URL('.', scriptURL || root.document.baseURI);
      enginePromise = Promise.all([
        import(/* @vite-ignore */ new URL('vendor/three/three.module.min.js', base).href),
        import(/* @vite-ignore */ new URL('vendor/three/OrbitControls.js', base).href)
      ]).then(([THREE, controls]) => ({ THREE, OrbitControls: controls.OrbitControls })).catch(error => {
        enginePromise = null;
        throw new Error(`The local Three.js modules could not load. Keep vendor/three beside index.html, include the local "three" import map, and serve JavaScript MIME types over HTTP/HTTPS. 2D is unaffected. ${String(error.message).slice(0, 180)}`);
      });
    }
    return enginePromise;
  }

  function mount(host, suppliedBridge, suppliedModel, options = {}) {
    if (mounts.has(host)) return mounts.get(host);
    const document = host.ownerDocument, window = document.defaultView || root;
    host.classList.add('hp3d');
    host.innerHTML = `
      <div class="hp3d-heading">
        <div><h3>3D inspection <span class="hp3d-badge">Optional · schematic</span></h3>
          <p>Inspect the shared plan in 3D. Active-floor actions use the same numeric inspector and project history without leaving this view.</p></div>
        <div class="hp3d-actions"><button type="button" data-hp3d="open" aria-expanded="false">Open 3D</button>
          <button type="button" data-hp3d="close" hidden>Close 3D</button></div>
      </div>
      <p class="hp3d-status" data-hp3d="status" role="status" aria-live="polite">3D is off. No graphics library or GPU context is loaded until you choose Open 3D. Plumbing engineering is not assessed.</p>
      <p class="hp3d-diagnostics" data-hp3d="structure-note" role="status" aria-live="polite" hidden></p>
      <button type="button" data-hp3d="structure-off" hidden>Hide structure</button>
      <p class="hp3d-diagnostics" data-hp3d="services-note" role="status" aria-live="polite" hidden></p>
      <button type="button" data-hp3d="services-off" hidden>Hide plumbing</button>
      <p class="hp3d-diagnostics" data-hp3d="drainage-note" role="status" aria-live="polite" hidden></p>
      <button type="button" data-hp3d="drainage-off" hidden>Hide drainage</button>
      <p class="hp3d-diagnostics" data-hp3d="lightStudy-note" role="status" aria-live="polite" hidden></p>
      <button type="button" data-hp3d="lightStudy-off" hidden>Turn off light study</button>
      <div data-hp3d="workspace" hidden>
        <div class="hp3d-toolbar" data-hp3d="toolbar">
          <label><input type="checkbox" data-hp3d="active"> Active floor only</label>
          <label><input type="checkbox" data-hp3d="cutaway" checked> Cutaway: hide roof / ceiling caps</label>
          <div class="hp3d-actions"><button type="button" data-hp3d="rotate" aria-pressed="true">Rotate</button>
            <button type="button" data-hp3d="pan" aria-pressed="false">Pan</button>
            <button type="button" data-hp3d="walkthrough" aria-pressed="false">Walkthrough</button>
            <button type="button" data-hp3d="in" aria-label="Zoom in">Zoom +</button>
            <button type="button" data-hp3d="out" aria-label="Zoom out">Zoom −</button>
            <button type="button" data-hp3d="reset">Reset view</button></div>
        </div>
        <div class="hp3d-walk-bar" data-hp3d="walk-bar" hidden>
          <div class="hp3d-walk-controls">
            <button type="button" data-hp3d="walk-play" aria-pressed="false">Play tour</button>
            <button type="button" data-hp3d="walk-prev">Prev</button>
            <button type="button" data-hp3d="walk-next">Next</button>
            <span class="hp3d-walk-meta" data-hp3d="walk-stop">Main Entrance</span>
            <span class="hp3d-walk-meta" data-hp3d="walk-zoom">Zoom 1.0×</span>
            <button type="button" data-hp3d="walk-exit">Exit walkthrough</button>
          </div>
          <div class="hp3d-walk-legend" data-hp3d="walk-legend" role="group" aria-label="Click a room to navigate"></div>
        </div>
        <div class="hp3d-layer-controls" role="group" aria-label="Show existing model layers">
          <div><label><input type="checkbox" data-hp3d="structure"> Show structure <span data-hp3d="structure-count"></span></label><button type="button" data-hp3d="structure-setup">Open Structure</button></div>
          <div><label><input type="checkbox" data-hp3d="services"> Show plumbing layout <span data-hp3d="services-count"></span></label><button type="button" data-hp3d="services-setup">Open Plumbing</button></div>
          <div><label><input type="checkbox" data-hp3d="drainage"> Show drainage layout <span data-hp3d="drainage-count"></span></label><button type="button" data-hp3d="drainage-setup">Open Drainage</button></div>
          <div><label><input type="checkbox" data-hp3d="lightStudy"> Show light results <span data-hp3d="lightStudy-count"></span></label><button type="button" data-hp3d="lightStudy-setup">Open Light study</button></div>
        </div>
        <p class="hp3d-help">These switches show existing models or results. Use the setup buttons to add missing objects or run a study.</p>
        <div class="hp3d-edit-toolbar hp3d-actions" data-hp3d="edit-toolbar" role="group" aria-label="Shared model actions on the active floor">
          <button type="button" data-hp3d="undo" disabled>Undo</button>
          <button type="button" data-hp3d="redo" disabled>Redo</button>
          <button type="button" data-hp3d="edit-selection" disabled>Selection properties</button>
          <button type="button" data-hp3d="add-door" disabled>Add door…</button>
          <button type="button" data-hp3d="add-window" disabled>Add window…</button>
          <button type="button" data-hp3d="edit-wall-span" disabled>Retained wall ends…</button>
          <button type="button" data-hp3d="delete-selection" disabled>Delete selection…</button>
          <button type="button" data-hp3d="choose-floor" disabled>Choose active floor</button>
        </div>
        <p class="hp3d-help" data-hp3d="edit-note" role="status" aria-live="polite"></p>
        <p class="hp3d-action-error" data-hp3d="action-error" role="alert" hidden></p>
        <div class="hp3d-viewport" data-hp3d="viewport">
          <div class="hp3d-compass" aria-label="True north, oriented to the camera">
            <span class="hp3d-needle" data-hp3d="north" aria-hidden="true">N<br>↑</span><small>True north</small>
          </div>
        </div>
          <details class="hp3d-assumptions" data-hp3d="services-details" hidden>
            <summary>Supplied plumbing dimensions &amp; identifiers</summary>
            <p data-hp3d="services-scope-detail"></p>
            <p class="hp3d-dimension-schedule" data-hp3d="services-schedule" tabindex="0"
              role="region" aria-label="Supplied plumbing dimension schedule"></p>
          </details>
        <details class="hp3d-assumptions hp3d-light-study" data-hp3d="lightStudy-details" hidden>
          <summary>Light study: sensor values, coordinates &amp; electrical intent</summary>
          <p data-hp3d="lightStudy-status-detail"></p>
          <p>${LIGHT_CAVEAT} Known zero is blue; positive values are amber with metric-scaled alpha.
            Numerical cells use the exact room/grid extent at the supplied project-relative workplane z.
            Numerical area-weighted midpoint averages require every cell value and area; unknowns are never omitted.
            Electrical intent is a separate purple point inventory only when enabled in 2D; missing xyz stays schedule-only.
            No ceiling heights, emitters or electrical illumination are inferred.</p>
          <p class="hp3d-dimension-schedule" data-hp3d="lightStudy-schedule" tabindex="0"
            role="region" aria-label="Exact light sensor and electrical inventory schedule"></p>
        </details>
        <details class="hp3d-assumptions" data-hp3d="drainage-details" hidden>
          <summary>Drainage layout: supplied levels and review details</summary>
          <p>${DRAINAGE_CAVEAT} Levels are project-relative metres, independently supplied; diameter is nominal mm.
            Access radius and clearance are supplied review distances in metres, not safe zones.
            Empty records do not establish a complete design. Cutaway retains centerlines; active-floor scope includes
            owned or endpoint-touching routes in full and foreign endpoint nodes, not a clipped network.</p>
          <p class="hp3d-dimension-schedule" data-hp3d="drainage-schedule" tabindex="0"
            role="region" aria-label="Exact supplied drainage metadata schedule"></p>
        </details>
        <details class="hp3d-assumptions" data-hp3d="intent-findings">
          <summary>Model warnings and coordination details</summary>
          <p class="hp3d-dimension-schedule" data-hp3d="intent-findings-list" tabindex="0"
            role="region" aria-label="Model and intent coordination findings"></p>
        </details>
        <p class="hp3d-help">Choose Rotate or Pan, then drag · right-drag or Shift-drag also pans · wheel to zoom. Touch: one finger uses the selected mode; two pan/zoom.
          Focus the canvas: arrows pan, + / − zoom, R resets, Escape closes. Click an object to share its 2D selection.</p>
        <p class="hp3d-selection" data-hp3d="selection" role="status" aria-live="polite"></p>
        <p class="hp3d-light" data-hp3d="light"></p>
        <p class="hp3d-diagnostics" data-hp3d="diagnostics"></p>
      </div>
      <details class="hp3d-assumptions"><summary>Preview assumptions &amp; limitations</summary>
        <p>Wall heights, storey elevations and roof thickness use project inputs, which may be defaults rather than surveyed values.
          Presentation slabs, including supplied balcony footprints, are assumed 0.14 m thick; furniture heights, door leaves, frames and glazing thickness are schematic.
          No stairs, structural members, terrain or construction assemblies are inferred.</p>
        <p>${STRUCTURE_CAVEAT}</p>
        <p>Structure is hidden by default. When enabled, only complete authored coordination geometry is shown;
          unknown extents are counted without invented volumes. Structural solids are not selectable here and do not cast
          or receive shadows; grids are nonphysical lines. Authored slabs are not roof caps and remain in cutaway.
          Structural engineering is not assessed; even engineer-provided provenance is an unverified claim.
          Review full findings and edit in Design → Structure (2D).</p>
        <p>Plumbing intent is off by default and independent of Structural intent. ${PLUMBING_CAVEAT}
          Unknown fixture dimensions or anchors are count-only missing-geometry markers; inspect them in 2D.
          Active floor only includes routes owned by or ending on that floor, their entire known spans (including foreign
          floors), and their endpoint nodes; fixtures are limited to the active floor. It is not a clipped network or a
          complete network assessment. Cutaway does not hide plumbing.</p>
        <p>Drainage intent is off by default and independent of plumbing and structure.
          Shared waste nodes and routes render once when both service layers are enabled.
          ${DRAINAGE_CAVEAT}</p>
        <p>Cutaway hides only presentation caps; real walls, openings and operating inputs are unchanged. Lower floors may be
          obscured by upper slabs: choose Active floor only to inspect them. Glass remains a barrier; window and sliding-pane
          motion is unspecified, not an unobstructed airflow aperture.</p>
        <p>Only user-provided context boxes / tree ellipsoids appear. Tree porosity and optical transmission are not simulated.
          Sunlight and shadows are illustrative, not sun-hours, temperature, airflow, energy, structural or compliance results.</p>
      </details>`;
    const ui = {};
    host.querySelectorAll('[data-hp3d]').forEach(el => { ui[el.dataset.hp3d] = el; });
    let runtime = null, ticket = 0, phase = 'closed', savedCamera = null, destroyed = false, lightInvalidated = false;
    let cameraMode = 'rotate';
    const bridge = () => suppliedBridge || root.HomePlanner;
    const model = () => suppliedModel || root.HomePlannerModel;
    const editor = () => options.editor || root.HomePlannerEditorInstance;
    const layerEnabled = key => ui[key].checked && !ui[key].disabled;
    const permanentListeners = [];
    const listen = (target, event, fn, settings, cleanup = permanentListeners) => {
      target.addEventListener(event, fn, settings);
      cleanup.push(() => target.removeEventListener(event, fn, settings));
    };
    const message = (text, error = false) => {
      ui.status.textContent = text;
      ui.status.classList.toggle('hp3d-error', error);
    };
    function updateLayerControls(project) {
      const counts = layerCounts(project);
      for (const [key, name] of [['structure', 'structure'], ['services', 'plumbing'], ['drainage', 'drainage']]) {
        ui[`${key}-count`].textContent = `(${counts[key]} records)`;
        ui[key].disabled = counts[key] === 0;
        ui[key].title = counts[key] ? 'Show the recorded layout; this does not run engineering calculations.'
          : `No ${name} objects yet. Use the setup button to add them.`;
        ui[`${key}-setup`].textContent = `${counts[key] ? 'Edit' : 'Add'} ${name}`;
        if (!counts[key]) {
          ui[`${key}-note`].hidden = true;
          ui[`${key}-off`].hidden = true;
        }
      }
      const light = document.getElementById?.('workspaceLightStudy')?.homePlannerLight?.getState?.();
      ui.lightStudy.disabled = !light?.result;
      ui['lightStudy-count'].textContent = light?.result ? '(saved result)' : '(not calculated)';
      ui.lightStudy.title = light?.result ? 'Display saved sunlight/sky-access evidence; not a lux calculation.'
        : 'No saved light result. Open the Light study to calculate one.';
    }
    function updateActions() {
      const api = bridge(), inspector = editor();
      let state = {}, reason = '';
      try {
        if (typeof inspector?.getActionState === 'function') state = inspector.getActionState();
        else reason = 'The shared selection inspector is unavailable. Load planner-drafts.js and planner-editor.js to enable model actions; 3D inspection is still available.';
        for (const [control, capability] of [
          ['edit-selection', 'canEdit'], ['add-door', 'canAddDoor'], ['add-window', 'canAddWindow'],
          ['edit-wall-span', 'canEditWallSpan'], ['delete-selection', 'canDelete']
        ]) ui[control].disabled = !state[capability];
        ui.undo.disabled = typeof api?.undo !== 'function' || !api.canUndo?.();
        ui.redo.disabled = typeof api?.redo !== 'function' || !api.canRedo?.();
        ui['choose-floor'].disabled = typeof inspector?.requestChooseFloor !== 'function';
        ui['edit-note'].textContent = reason || state.reason
          || 'Actions use the shared inspector and active floor. Delete requires confirmation. Picking another storey does not change the active floor.';
      } catch (error) {
        for (const control of ['edit-selection', 'add-door', 'add-window', 'edit-wall-span', 'delete-selection', 'undo', 'redo', 'choose-floor'])
          ui[control].disabled = true;
        ui['edit-note'].textContent = `Shared actions are unavailable: ${error.message}. The displayed geometry has not been changed.`;
      }
    }
    function modelAction(action) {
      try {
        const accepted = action();
        if (accepted === false) throw new Error('The request was not applied. Review the shared inspector message and active-floor selection.');
        ui['action-error'].hidden = true;
        ui['action-error'].textContent = '';
      } catch (error) {
        ui['action-error'].hidden = false;
        ui['action-error'].textContent = error.message || 'The shared model action could not be completed.';
      }
      updateActions();
    }
    function inspectorRequest(method, ...args) {
      return modelAction(() => {
        const inspector = editor();
        if (typeof inspector?.[method] !== 'function') throw new Error('The shared selection inspector is unavailable; no edit was made.');
        return inspector[method](...args);
      });
    }
    function lightSnapshot(drawing, project) {
      const state = document.getElementById?.('workspaceLightStudy')?.homePlannerLight?.getState?.();
      return currentLight(drawing, project, lightInvalidated ? { ...state, result: null } : state,
        options.lightModel || root.HomePlannerLight);
    }
    function lightDetails(layer) {
      ui['lightStudy-note'].hidden = !ui.lightStudy.checked;
      ui['lightStudy-note'].textContent = layer?.objects?.length
        ? 'Sunlight/sky-access overlay, not lux. Current-data status and values are in the details below.'
        : ui.lightStudy.checked ? 'Light results unavailable. Open the Light study to calculate or review them.' : '';
      ui['lightStudy-status-detail'].textContent = layer?.label || '';
      ui['lightStudy-details'].hidden = !layer;
      ui['lightStudy-schedule'].textContent = layer ?
        [...layer.schedule, ...layer.averages].map(record => JSON.stringify(record)).join('\n') || 'No current sensor values available. Compute a study in 2D; 3D never runs analysis.' : '';
    }
    function refreshLight() {
      const r = runtime;
      if (!r?.content || destroyed) return;
      const previous = r.content.lightStudy;
      previous?.objects.forEach(object => {
        r.content.group.remove(object);
        disposeObject(object);
      });
      delete r.content.lightStudy;
      lightDetails(null);
      if (!layerEnabled('lightStudy')) { requestRender(); return; }
      try {
        const project = bridge().getProject(), drawing = bridge().getDrawingScene();
        const data = lightSnapshot(drawing, project);
        const layer = buildLight(r.THREE, drawing.scenes, project, data, ui.active.checked);
        layer.objects.forEach(object => r.content.group.add(object));
        r.content.lightStudy = layer;
        r.content.group.updateMatrixWorld(true);
        lightDetails(layer);
        requestRender();
      } catch (error) { fail(`3D light inspection could not update: ${error.message} 2D is still available.`); }
    }
    function snapshot() {
      const api = bridge();
      if (!api || !['getProject', 'getScene', 'getScenes', 'getSelection', 'select', 'subscribe'].every(k => typeof api[k] === 'function')) {
        throw new Error('The shared planner bridge is unavailable or lacks getScenes(). Keep planner-model.js and planner-bridge.js before planner-3d.js. The existing 2D planner remains available.');
      }
      const project = api.getProject();
      updateLayerControls(project);
      let scenes, structure, services, drainage, lightData;
      if (['structure', 'services', 'drainage', 'lightStudy'].some(layerEnabled)) {
        if (typeof api.getDrawingScene !== 'function') throw new Error('3D intent needs getDrawingScene() and registered site geometry. Continue in 2D.');
        const drawing = api.getDrawingScene();
        requireSiteScenes(drawing?.scenes, project);
        if (layerEnabled('structure')) {
          const structuralModel = options.structureModel || root.HomePlannerStructure;
          if (typeof structuralModel?.build !== 'function') throw new Error('Load planner-structure.js to inspect structural intent. Continue in 2D.');
          structure = structuralModel.build(drawing);
        }
        if (layerEnabled('services')) {
          const servicesModel = options.servicesModel || root.HomePlannerServices;
          if (typeof servicesModel?.build !== 'function') throw new Error('Load planner-services.js to inspect plumbing intent. Continue in 2D.');
          services = servicesModel.build(drawing, { systems: ['water', 'waste'] });
        }
        if (layerEnabled('drainage')) {
          const drainageModel = options.drainageModel || root.HomePlannerDrainage;
          if (typeof drainageModel?.build !== 'function') throw new Error('Load planner-drainage.js to inspect drainage intent. Continue in 2D.');
          drainage = drainageModel.build(drawing, { systems: ['waste', 'rain'] });
        }
        if (layerEnabled('lightStudy')) lightData = lightSnapshot(drawing, project);
        scenes = drawing.scenes;
      } else scenes = api.getScenes();
      if (!Array.isArray(scenes)) throw new Error('The shared planner did not provide its storey scenes.');
      return { project, active: api.getScene(), scenes, structure, services, drainage, lightData, selection: api.getSelection() };
    }
    function requestRender() {
      const r = runtime;
      if (!r || r.frame !== null || document.hidden) return;
      r.frame = window.requestAnimationFrame(() => {
        r.frame = null;
        if (r !== runtime) return;
        const width = ui.viewport.clientWidth, height = ui.viewport.clientHeight;
        if (!width || !height) return;
        try {
          if (r.width !== width || r.height !== height) {
            r.width = width; r.height = height;
            r.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
            r.renderer.setSize(width, height, false);
            r.camera.aspect = width / height;
            r.camera.updateProjectionMatrix();
          }
          r.renderer.render(r.world, r.camera);
          const north = new r.THREE.Vector3(0, 0, -1).applyQuaternion(r.camera.quaternion.clone().invert());
          if (Math.hypot(north.x, north.y) > 0.01) {
            ui.north.style.transform = `rotate(${Math.atan2(north.x, north.y) * 180 / Math.PI}deg)`;
          }
        } catch (error) { fail(`3D rendering stopped: ${error.message}. Close and reopen 3D to retry; 2D is still available.`); }
      });
    }
    function selectionChanged(selection) {
      updateActions();
      const r = runtime;
      if (!r?.content) return;
      const entry = r.content.refs.get(refKey(selection));
      r.outline.visible = !!entry;
      if (entry) {
        r.outline.box.makeEmpty();
        entry.objects.forEach(object => r.outline.box.expandByObject(object));
        const active = bridge().getScene();
        ui.selection.textContent = `${entry.label} · ${entry.floorName}. ${entry.note || ''}${entry.floorId !== active?.floorId
          ? ' Choose this floor explicitly with Choose active floor before editing; picking has not switched it.'
          : ' Use Selection properties or the shared actions above to edit while staying in 3D.'}`;
      } else ui.selection.textContent = selection ?
        'The selected object is not in the displayed geometry. Choose its floor or turn off Active floor only.' :
        'No object selected. Click a room floor, balcony, wall, door, window or furniture solid.';
      requestRender();
    }
    function lightScene(project) {
      const r = runtime, sun = resolveSun(project, options.sunModel || root.HomeSun);
      ui.light.textContent = sun.label;
      const center = r.content.bounds.getCenter(new r.THREE.Vector3());
      const radius = Math.max(1, r.content.bounds.getSize(new r.THREE.Vector3()).length() / 2);
      const direction = new r.THREE.Vector3(sun.vector.east, sun.vector.up, -sun.vector.north).normalize();
      r.sun.position.copy(center).addScaledVector(direction, radius * 3);
      r.sun.target.position.copy(center);
      r.fill.position.copy(center).add(new r.THREE.Vector3(-radius, radius * 2, -radius));
      r.fill.target.position.copy(center);
      r.sun.intensity = sun.vector.up > 0 ? 2.4 : 0;
      r.sun.castShadow = sun.vector.up > 0;
      const camera = r.sun.shadow.camera;
      camera.left = camera.bottom = -radius * 1.2;
      camera.right = camera.top = radius * 1.2;
      camera.near = 0.1; camera.far = radius * 7;
      camera.updateProjectionMatrix();
      r.sun.shadow.bias = -0.00015;
      r.sun.shadow.normalBias = 0.008;
    }
    function rebuild() {
      const r = runtime;
      if (!r) return;
      try {
        const data = snapshot();
        const content = buildContent(r.THREE, data.scenes, data.project, model(), {
          activeOnly: ui.active.checked, cutaway: ui.cutaway.checked,
          structuralIntent: layerEnabled('structure'), structure: data.structure,
          plumbingIntent: layerEnabled('services'), services: data.services,
          drainageIntent: layerEnabled('drainage'), drainage: data.drainage,
          lightStudy: layerEnabled('lightStudy'), lightData: data.lightData
        });
        if (r.content) {
          r.world.remove(r.content.group);
          disposeObject(r.content.group);
          r.renderer.renderLists.dispose();
        }
        r.content = content;
        if (walkState.active) refreshWalkthroughData();
        lightDetails(content.lightStudy);
        r.world.add(content.group);
        const radius = content.bounds.getSize(new r.THREE.Vector3()).length();
        r.camera.far = Math.max(100, radius * 25, r.camera.position.distanceTo(r.controls.target) * 5);
        r.camera.updateProjectionMatrix();
        r.controls.maxDistance = Math.max(r.controls.maxDistance, radius * 20);
        lightScene(data.project);
        selectionChanged(data.selection);
        const activeName = content.floors.find(f => f.id === data.active?.floorId)?.name ||
          data.project.floors?.find(f => f.id === data.project.activeFloorId)?.name || 'none';
        message(`Showing ${content.floors.length} storey${content.floors.length === 1 ? '' : 's'} · active floor: ${activeName}. Camera is retained after edits; Reset view fits the displayed geometry.`);
        if (content.structural) {
          const s = content.structural;
          ui['structure-note'].textContent = `Structure: ${s.solids} members and ${s.grids} grid lines shown; ${s.missing} records need positions or sizes. ${s.shown} of ${s.total} records are in the displayed floors.`;
        }
        if (content.plumbing) {
          const p = content.plumbing;
          const schedule = p.schedule.map(e => e.kind === 'fixture' ?
            `${e.floorId}/${e.id}: width ${e.widthM ?? 'unknown'}, depth ${e.depthM ?? 'unknown'}, height ${e.heightM ?? 'unknown'} m` :
            `${e.floorId}/${e.id}: diameter ${e.diameterMm ?? 'unknown'} mm`).join('\n');
          ui['services-schedule'].textContent = schedule || 'No supplied plumbing records.';
          ui['services-note'].textContent = `Plumbing: ${p.routes} routes, ${p.segments} segments, ${p.points} nodes and ${p.solids} fixture boxes; ${p.missing} records need geometry and ${p.gaps} gaps need review. No hydraulic flow is calculated.`;
          ui['services-scope-detail'].textContent = `${ui.active.checked
            ? `Active-floor scope includes owned or endpoint-touching routes in full, including ${p.foreignRoutes} foreign-floor spans/routes and ${p.foreignNodes} foreign endpoint nodes. Other routes are omitted, not absent.`
            : 'All registered floors are included.'} ${p.findings.length} findings across all floors. ${PLUMBING_CAVEAT}`;
        }
        ui['services-details'].hidden = !content.plumbing;
        ui['drainage-details'].hidden = !content.drainage;
        if (content.drainage) {
          const d = content.drainage;
          ui['drainage-note'].textContent = `Drainage: ${d.segments} segments and ${d.points} nodes; ${d.missing} records need geometry and ${d.gaps} gaps need review. Layout only; supplied levels and findings are below.`;
          ui['drainage-schedule'].textContent = d.schedule.map(e => JSON.stringify(e)).join('\n') ||
            'No drainage records in this scope. This does not establish a complete or assessed design.';
        } else ui['drainage-schedule'].textContent = '';
        ui['intent-findings-list'].textContent = [
          ...content.warnings.map(text => `Model: ${text}`),
          ...['structural', 'plumbing', 'drainage'].flatMap(domain =>
            (content[domain]?.findings || []).map(f => `${domain}: ${JSON.stringify(f)}`))
        ].join('\n') || 'No listed findings; engineering remains not assessed.';
        const warnings = content.warnings.slice(0, 3).join(' ');
        ui.diagnostics.textContent = [
          content.floors.map(f => `${f.name}: elevation ${f.elevationM.toFixed(2)} m`).join(' · '),
          content.obstacleCount ? `${content.obstacleCount} supplied context solid(s); details and optical behavior are simplified.` :
            'No context geometry supplied: surrounding obstructions are unknown, not absent.',
          warnings, content.warnings.length > 3 ? `${content.warnings.length - 3} additional model warnings are available in the 2D inspector.` : ''
        ].filter(Boolean).join(' ');
        requestRender();
      } catch (error) { fail(`3D could not update: ${error.message} 2D is still available.`); }
    }
    function resetView() {
      const r = runtime;
      if (!r?.content) return;
      const sphere = r.content.bounds.getBoundingSphere(new r.THREE.Sphere());
      const aspect = Math.max(0.2, ui.viewport.clientWidth / Math.max(1, ui.viewport.clientHeight));
      const vertical = r.camera.fov * Math.PI / 180, horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect);
      const distance = Math.max(2, sphere.radius / Math.sin(Math.min(vertical, horizontal) / 2) * 1.12);
      const direction = new r.THREE.Vector3(1, 1.8, 1).normalize();
      r.controls.target.copy(sphere.center);
      r.camera.position.copy(sphere.center).addScaledVector(direction, distance);
      r.camera.far = Math.max(100, distance * 6);
      r.camera.updateProjectionMatrix();
      r.controls.update();
      requestRender();
    }
    function setCameraMode(mode) {
      if (walkState.active) exitWalkthrough();
      cameraMode = mode;
      ui.rotate.setAttribute('aria-pressed', String(mode === 'rotate'));
      ui.pan.setAttribute('aria-pressed', String(mode === 'pan'));
      if (runtime?.controls) {
        const { controls, THREE, canvas } = runtime;
        controls.mouseButtons.LEFT = mode === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
        controls.touches.ONE = mode === 'pan' ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
        canvas.style.cursor = mode === 'pan' ? 'move' : 'grab';
      }
    }
    const WALK_REF_FOV = 48;
    const walkZoomOf = fov => Math.tan(WALK_REF_FOV * Math.PI / 360) / Math.tan(clamp(fov, 10, 140) * Math.PI / 360);
    // Exact pinhole 0.5x magnification (~83.37 deg vertical FOV relative to 48 deg reference)
    const WALK_DEFAULT_FOV = 2 * Math.atan(2 * Math.tan(WALK_REF_FOV * Math.PI / 360)) * 180 / Math.PI;
    const walkState = {
      active: false, playing: false, index: 0, waypoints: [], legend: [],
      yaw: 0, pitch: 0, eyeY: 1.62, fov: WALK_DEFAULT_FOV,
      anim: null, raf: null, backup: null, drag: null, currentId: null
    };
    function stopWalkAnim() {
      if (walkState.raf !== null) {
        window.cancelAnimationFrame(walkState.raf);
        walkState.raf = null;
      }
      walkState.anim = null;
    }
    function updateWalkHud() {
      const stop = walkState.waypoints[walkState.index];
      ui['walk-play'].textContent = walkState.playing ? 'Pause tour' : 'Play tour';
      ui['walk-play'].setAttribute('aria-pressed', String(walkState.playing));
      const label = walkState.currentLabel || stop?.label || 'Free navigate';
      const stepText = walkState.waypoints.length ? ` (${walkState.index + 1}/${walkState.waypoints.length})` : '';
      ui['walk-stop'].textContent = `${label}${walkState.playing ? stepText : ''}`;
      ui['walk-zoom'].textContent = `Zoom ${walkZoomOf(walkState.fov).toFixed(1)}×`;
      for (const btn of ui['walk-legend'].querySelectorAll('button[data-walk-id]')) {
        const active = btn.dataset.walkId === walkState.currentId;
        btn.setAttribute('aria-current', active ? 'location' : 'false');
        btn.classList.toggle('active', active);
      }
    }
    function applyWalkPose(pos, lookAt) {
      const r = runtime;
      if (!r?.camera) return;
      r.camera.position.set(pos.x, pos.y, pos.z);
      walkState.eyeY = pos.y;
      const dx = lookAt.x - pos.x, dy = lookAt.y - pos.y, dz = lookAt.z - pos.z;
      const horiz = Math.max(EPS, Math.hypot(dx, dz));
      walkState.yaw = Math.atan2(-dx, -dz);
      walkState.pitch = clamp(Math.atan2(dy, horiz), -1.12, 1.12);
      applyWalkAngles();
    }
    function applyWalkAngles() {
      const r = runtime;
      if (!r?.camera) return;
      const cp = Math.cos(walkState.pitch), sp = Math.sin(walkState.pitch);
      const sy = Math.sin(walkState.yaw), cy = Math.cos(walkState.yaw);
      const target = new r.THREE.Vector3(
        r.camera.position.x - sy * cp,
        r.camera.position.y + sp,
        r.camera.position.z - cy * cp
      );
      r.camera.fov = walkState.fov;
      r.camera.updateProjectionMatrix();
      r.camera.lookAt(target);
      if (r.controls) r.controls.target.copy(target);
      requestRender();
    }
    function startWalkGlide(targetStop, onDone = null) {
      const r = runtime;
      if (!r?.camera || !targetStop) return;
      stopWalkAnim();
      if (targetStop.unavailable) {
        walkState.playing = false;
        walkState.destination = null;
        message(`${targetStop.label}: ${targetStop.reason}`, true);
        updateWalkHud();
        return;
      }
      const fromPos = { x: r.camera.position.x, y: r.camera.position.y, z: r.camera.position.z };
      const cp = Math.cos(walkState.pitch), sp = Math.sin(walkState.pitch);
      const fromLook = {
        x: fromPos.x - Math.sin(walkState.yaw) * cp * 3,
        y: fromPos.y + sp * 3,
        z: fromPos.z - Math.cos(walkState.yaw) * cp * 3
      };
      const navigation = walkState.navigation || buildWalkNavigation(bridge().getScene());
      const route = navigation.route(fromPos, targetStop.pos);
      if (route.status !== 'ready') {
        walkState.playing = false;
        walkState.destination = null;
        message(`${targetStop.label}: ${route.reason}`, true);
        updateWalkHud();
        return;
      }
      const motion = walkMotion(route, fromLook, targetStop.lookAt);
      walkState.destination = targetStop;
      walkState.currentId = targetStop.id;
      walkState.currentLabel = targetStop.label;
      updateWalkHud();
      const start = window.performance ? window.performance.now() : Date.now();
      let elapsed = 0, previous = start;
      const step = now => {
        if (!walkState.active || !runtime) { walkState.raf = null; return; }
        // A background tab or slow frame must not jump across several route corners.
        elapsed += clamp(now - previous, 0, 50); previous = now;
        const pose = motion.sample(elapsed);
        applyWalkPose(pose.pos, pose.lookAt);
        if (elapsed < motion.durationMs) {
          walkState.raf = window.requestAnimationFrame(step);
        } else {
          walkState.raf = null;
          walkState.destination = null;
          if (typeof onDone === 'function') onDone();
        }
      };
      walkState.raf = window.requestAnimationFrame(step);
    }
    function scheduleNextTourStop() {
      if (!walkState.active || !walkState.playing || !walkState.waypoints.length) return;
      if (walkState.destination) {
        startWalkGlide(walkState.destination, scheduleNextTourStop);
        return;
      }
      if (walkState.index >= walkState.waypoints.length - 1) {
        walkState.playing = false;
        updateWalkHud();
        return;
      }
      const nextIdx = walkState.index + 1;
      const timerStart = window.performance ? window.performance.now() : Date.now();
      const dwell = now => {
        if (!walkState.active || !walkState.playing) { walkState.raf = null; return; }
        if (((now || Date.now()) - timerStart) < 2400) {
          walkState.raf = window.requestAnimationFrame(dwell);
          return;
        }
        walkState.raf = null;
        walkState.index = nextIdx;
        startWalkGlide(walkState.waypoints[nextIdx], scheduleNextTourStop);
      };
      walkState.raf = window.requestAnimationFrame(dwell);
    }
    function refreshWalkthroughData() {
      const activeScene = bridge().getScene();
      if (walkState.active) {
        stopWalkAnim();
        walkState.playing = false;
        walkState.destination = null;
        message('The plan changed. The tour is paused; routes now use the current active floor.');
      }
      walkState.navigation = buildWalkNavigation(activeScene);
      const built = buildWalkthroughWaypoints(activeScene, walkState.navigation);
      if (walkState.active && !walkState.navigation.canMove(runtime.camera.position, runtime.camera.position)) {
        exitWalkthrough();
        message('The plan changed around the camera. Re-enter walkthrough to start on the updated floor.', true);
      }
      walkState.waypoints = built.waypoints;
      walkState.legend = built.legend;
      walkState.index = clamp(walkState.index, 0, Math.max(0, built.waypoints.length - 1));
      ui['walk-legend'].replaceChildren();
      for (const item of built.legend) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hp3d-legend-btn';
        btn.dataset.walkId = item.id;
        btn.innerHTML = `<span class="hp3d-legend-swatch" style="background:${item.color}"></span><span></span>`;
        btn.lastElementChild.textContent = item.label;
        btn.addEventListener('click', () => {
          if (!walkState.active) enterWalkthrough({ autoPlay: false });
          walkState.playing = false;
          if (item.tourIndex >= 0) walkState.index = item.tourIndex;
          startWalkGlide(item.stop);
          runtime?.canvas?.focus({ preventScroll: true });
        });
        ui['walk-legend'].appendChild(btn);
      }
      updateWalkHud();
    }
    function enterWalkthrough({ autoPlay = false } = {}) {
      const r = runtime;
      if (!r?.camera) return;
      try { refreshWalkthroughData(); }
      catch (error) { message(`Walkthrough unavailable: ${error.message}`, true); return; }
      if (!walkState.waypoints.length) {
        message('No rooms available for 3D walkthrough on the active floor.', true);
        return;
      }
      if (!walkState.active) {
        walkState.backup = {
          position: r.camera.position.toArray(),
          target: r.controls.target.toArray(),
          fov: r.camera.fov
        };
      }
      walkState.active = true;
      walkState.playing = autoPlay;
      walkState.fov = WALK_DEFAULT_FOV;
      walkState.index = 0;
      r.controls.enabled = false;
      r.canvas.style.cursor = 'grab';
      ui.walkthrough.setAttribute('aria-pressed', 'true');
      ui.rotate.setAttribute('aria-pressed', 'false');
      ui.pan.setAttribute('aria-pressed', 'false');
      ui['walk-bar'].hidden = false;
      const first = walkState.waypoints[0];
      walkState.currentId = first.id;
      walkState.currentLabel = first.label;
      applyWalkPose(first.pos, first.lookAt);
      updateWalkHud();
      message('Walkthrough active: a gentle door-routed tour with pauses in each room. Door apertures are assumed open; this is camera navigation, not a verified clearance review. Click Play tour or a room in the legend; drag to look or use WASD to move without crossing walls. Scroll or Zoom +/− adjusts camera zoom.');
      if (autoPlay) scheduleNextTourStop();
      r.canvas.focus({ preventScroll: true });
    }
    function exitWalkthrough() {
      stopWalkAnim();
      const wasActive = walkState.active;
      walkState.active = false;
      walkState.playing = false;
      walkState.destination = null;
      walkState.drag = null;
      ui.walkthrough.setAttribute('aria-pressed', 'false');
      ui['walk-bar'].hidden = true;
      ui.rotate.setAttribute('aria-pressed', String(cameraMode === 'rotate'));
      ui.pan.setAttribute('aria-pressed', String(cameraMode === 'pan'));
      const r = runtime;
      if (wasActive && r?.camera && r.controls) {
        r.camera.fov = walkState.backup?.fov || 42;
        if (walkState.backup) {
          r.camera.position.fromArray(walkState.backup.position);
          r.controls.target.fromArray(walkState.backup.target);
        }
        r.camera.updateProjectionMatrix();
        r.controls.enabled = true;
        r.controls.update();
        r.canvas.style.cursor = cameraMode === 'pan' ? 'move' : 'grab';
        requestRender();
      }
    }
    function walkMove(forward, right) {
      const r = runtime;
      if (!walkState.active || !r?.camera) return;
      walkState.playing = false;
      stopWalkAnim();
      walkState.destination = null;
      const sy = Math.sin(walkState.yaw), cy = Math.cos(walkState.yaw);
      const from = { x: r.camera.position.x, y: walkState.eyeY, z: r.camera.position.z };
      const to = { x: from.x - sy * forward + cy * right, y: from.y, z: from.z - cy * forward - sy * right };
      if (!walkState.navigation?.canMove(from, to)) {
        message('Movement blocked by a wall or obstacle. Use a door opening.', true);
        updateWalkHud();
        return;
      }
      r.camera.position.x = to.x;
      r.camera.position.z = to.z;
      r.camera.position.y = walkState.eyeY;
      walkState.currentLabel = 'Free navigate';
      walkState.currentId = null;
      applyWalkAngles();
      updateWalkHud();
    }
    function zoom(factor) {
      const r = runtime;
      if (!r) return;
      if (walkState.active) {
        walkState.fov = clamp(walkState.fov * factor, 24, 98);
        applyWalkAngles();
        updateWalkHud();
        return;
      }
      const distance = r.camera.position.distanceTo(r.controls.target);
      const wanted = clamp(distance * factor, r.controls.minDistance, r.controls.maxDistance);
      r.camera.position.sub(r.controls.target).multiplyScalar(wanted / Math.max(EPS, distance)).add(r.controls.target);
      r.controls.update();
      requestRender();
    }
    function close({ preserveMessage = false, focus = true } = {}) {
      exitWalkthrough();
      ticket++;
      phase = 'closed';
      const r = runtime;
      runtime = null;
      if (r) {
        if (r.camera && r.controls) savedCamera = {
          position: r.camera.position.toArray(), target: r.controls.target.toArray()
        };
        if (r.frame !== null) window.cancelAnimationFrame(r.frame);
        r.cleanup.forEach(fn => fn());
        r.controls?.dispose();
        if (r.world) disposeObject(r.world);
        r.environment?.dispose();
        r.renderer?.dispose();
        if (r.renderer) r.renderer.forceContextLoss();
        else r.context?.getExtension('WEBGL_lose_context')?.loseContext();
        r.canvas.remove();
      }
      ui.workspace.hidden = true;
      ui.close.hidden = true;
      ui.open.hidden = false;
      ui.open.disabled = false;
      ui.open.textContent = 'Open 3D';
      ui.open.setAttribute('aria-expanded', 'false');
      host.removeAttribute('aria-busy');
      ui['structure-off'].hidden = !ui.structure.checked;
      if (ui.structure.checked) ui['structure-note'].textContent = 'Structure is not displayed while 3D is closed.';
      ui['services-off'].hidden = !ui.services.checked;
      if (ui.services.checked) ui['services-note'].textContent = 'Plumbing is not displayed while 3D is closed.';
      ui['drainage-off'].hidden = !ui.drainage.checked;
      if (ui.drainage.checked) ui['drainage-note'].textContent = 'Drainage is not displayed while 3D is closed.';
      ui['drainage-schedule'].textContent = '';
      ui['drainage-details'].hidden = true;
      ui['lightStudy-off'].hidden = !ui.lightStudy.checked;
      lightDetails(null);
      if (ui.lightStudy.checked) ui['lightStudy-note'].textContent = 'Light study is not displayed. NOT LUX; no analysis runs in 3D.';
      ui['intent-findings-list'].textContent = '';
      if (!preserveMessage) message('3D is closed. Its GPU resources and view listeners have been released; the 2D plan is unchanged.');
      if (focus) ui.open.focus({ preventScroll: true });
    }
    function fail(text) {
      close({ preserveMessage: true, focus: false });
      message(text, true);
    }
    function pick(event) {
      const r = runtime;
      if (!r?.content) return;
      const rect = r.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const point = new r.THREE.Vector2(
        (event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2
      );
      r.world.updateMatrixWorld(true);
      r.camera.updateMatrixWorld(true);
      r.raycaster.setFromCamera(point, r.camera);
      const visible = object => {
        for (let node = object; node; node = node.parent) if (!node.visible) return false;
        return true;
      };
      const hit = r.raycaster.intersectObjects(r.content.pickables.filter(visible), false)[0];
      try { bridge().select(hit?.object.userData.entityRef || null); }
      catch (error) { message(`Selection could not be shared: ${error.message}`, true); }
    }
    async function open() {
      if (destroyed || phase !== 'closed') return;
      const current = ++ticket;
      phase = 'loading';
      ui['structure-off'].hidden = true;
      ui['services-off'].hidden = true;
      ui['drainage-off'].hidden = true;
      ui['lightStudy-off'].hidden = true;
      ui.open.disabled = true;
      ui.open.textContent = 'Loading 3D…';
      ui.close.hidden = false;
      host.setAttribute('aria-busy', 'true');
      message('Loading the local graphics modules. No project data is sent anywhere.');
      try {
        snapshot();
        const { THREE, OrbitControls } = await (options.loadEngine || loadEngine)();
        if (current !== ticket || destroyed) return;
        const canvas = document.createElement('canvas');
        canvas.tabIndex = 0;
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Interactive 3D floor plan. Choose Rotate or Pan then drag, arrow keys to pan, plus or minus to zoom, R to reset, Escape to close.');
        const r = runtime = {
          THREE, canvas, frame: null, cleanup: [], content: null, width: 0, height: 0
        };
        listen(canvas, 'webglcontextlost', event => {
          event.preventDefault();
          window.queueMicrotask(() => {
            if (runtime === r) fail('The browser lost its 3D graphics context. Close other GPU-heavy tabs, then choose Open 3D to retry. Your 2D plan and edits are unchanged.');
          });
        }, false, r.cleanup);
        r.context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'low-power' });
        if (!r.context) throw new Error('WebGL2 is unavailable or blocked. Enable hardware acceleration or try a WebGL2-capable browser/device. Continue planning in 2D.');
        r.renderer = new THREE.WebGLRenderer({ canvas, context: r.context, antialias: true });
        r.renderer.outputColorSpace = THREE.SRGBColorSpace;
        r.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        r.renderer.toneMappingExposure = .95;
        r.renderer.shadowMap.enabled = true;
        r.renderer.shadowMap.type = THREE.PCFShadowMap;
        r.world = new THREE.Scene();
        r.environment = studioEnvironment(THREE, r.renderer);
        r.world.environment = r.environment.texture;
        r.world.environmentIntensity = .35;
        const theme = () => {
          const bg = window.getComputedStyle(host).getPropertyValue('--panel2').trim();
          const panel = new THREE.Color(bg || 0x1c2430);
          r.world.background = new THREE.Color(panel.r + panel.g + panel.b < .6 ? 0x252927 : 0xf0ede7);
          if (r.outline) {
            const accent = window.getComputedStyle(host).getPropertyValue('--acc').trim();
            r.outline.material.color.set(accent || 0x2f81f7);
          }
          requestRender();
        };
        r.camera = new THREE.PerspectiveCamera(42, 1, 0.03, 2000);
        r.camera.position.set(15, 20, 18);
        r.controls = new OrbitControls(r.camera, canvas);
        r.controls.enableDamping = false;
        r.controls.autoRotate = false;
        setCameraMode(cameraMode);
        r.controls.minDistance = 0.25;
        r.controls.maxDistance = 2000;
        r.controls.maxPolarAngle = Math.PI / 2 - 0.025;
        r.controls.listenToKeyEvents(canvas);
        r.controls.addEventListener('change', requestRender);
        r.cleanup.push(() => r.controls.removeEventListener('change', requestRender));
        r.world.add(new THREE.HemisphereLight(0xfff6e9, 0x9b9180, 1.5));
        r.sun = new THREE.DirectionalLight(0xfff2da, 2.4);
        r.sun.shadow.mapSize.set(2048, 2048);
        r.sun.shadow.radius = 3;
        r.world.add(r.sun, r.sun.target);
        r.fill = new THREE.DirectionalLight(0xe7efff, .65);
        r.world.add(r.fill, r.fill.target);
        r.outline = new THREE.Box3Helper(new THREE.Box3(), 0x2f81f7);
        r.outline.material.depthTest = false;
        r.outline.material.toneMapped = false;
        r.outline.renderOrder = 10;
        r.outline.visible = false;
        r.world.add(r.outline);
        r.raycaster = new THREE.Raycaster();
        let pointer = null;
        const down = new Set();
        listen(canvas, 'pointerdown', event => {
          down.add(event.pointerId);
          pointer = down.size === 1 && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey ?
            { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false } : null;
          if (walkState.active && pointer) {
            walkState.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
            canvas.style.cursor = 'grabbing';
          }
          canvas.focus({ preventScroll: true });
        }, false, r.cleanup);
        listen(canvas, 'pointermove', event => {
          if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 5) pointer.moved = true;
          if (walkState.active && walkState.drag?.id === event.pointerId) {
            const dx = event.clientX - walkState.drag.x, dy = event.clientY - walkState.drag.y;
            walkState.drag.x = event.clientX;
            walkState.drag.y = event.clientY;
            if (Math.abs(dx) + Math.abs(dy) > 0) {
              walkState.playing = false;
              stopWalkAnim();
              walkState.yaw -= dx * 0.0055;
              walkState.pitch = clamp(walkState.pitch - dy * 0.0045, -1.12, 1.12);
              applyWalkAngles();
              updateWalkHud();
            }
          }
        }, false, r.cleanup);
        listen(canvas, 'pointerup', event => {
          if (walkState.drag?.id === event.pointerId) {
            walkState.drag = null;
            if (walkState.active) canvas.style.cursor = 'grab';
          }
          if (pointer?.id === event.pointerId && !pointer.moved &&
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) <= 5) pick(event);
          down.delete(event.pointerId);
          pointer = null;
        }, false, r.cleanup);
        listen(canvas, 'pointercancel', event => {
          if (walkState.drag?.id === event.pointerId) walkState.drag = null;
          down.delete(event.pointerId);
          pointer = null;
        }, false, r.cleanup);
        listen(canvas, 'wheel', event => {
          if (!walkState.active) return;
          event.preventDefault();
          zoom(event.deltaY < 0 ? 0.9 : 1.11);
        }, { passive: false }, r.cleanup);
        listen(canvas, 'keydown', event => {
          if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
          if (walkState.active) {
            const k = event.key.toLowerCase();
            if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', '+', '=', '-', '_', 'escape'].includes(k)) {
              event.preventDefault();
            }
            if (k === 'w' || k === 'arrowup') { walkMove(0.42, 0); return; }
            if (k === 's' || k === 'arrowdown') { walkMove(-0.42, 0); return; }
            if (k === 'a' || k === 'arrowleft') { walkMove(0, -0.42); return; }
            if (k === 'd' || k === 'arrowright') { walkMove(0, 0.42); return; }
            if (k === ' ') {
              walkState.playing = !walkState.playing;
              stopWalkAnim();
              updateWalkHud();
              if (walkState.playing) scheduleNextTourStop();
              return;
            }
            if (event.key === '+' || event.key === '=') { zoom(0.85); return; }
            if (event.key === '-' || event.key === '_') { zoom(1.18); return; }
            if (event.key === 'Escape') { exitWalkthrough(); return; }
            return;
          }
          if (['+', '=', '-', '_', 'r', 'R', 'Escape'].includes(event.key)) event.preventDefault();
          if (event.key === '+' || event.key === '=') zoom(0.8);
          if (event.key === '-' || event.key === '_') zoom(1.25);
          if (event.key.toLowerCase() === 'r') resetView();
          if (event.key === 'Escape') close();
        }, false, r.cleanup);
        if (window.ResizeObserver) {
          const resize = new window.ResizeObserver(requestRender);
          resize.observe(ui.viewport);
          r.cleanup.push(() => resize.disconnect());
        }
        listen(window, 'resize', requestRender, false, r.cleanup);
        listen(document, 'visibilitychange', requestRender, false, r.cleanup);
        if (window.MutationObserver) {
          const observer = new window.MutationObserver(theme);
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
          r.cleanup.push(() => observer.disconnect());
        }
        r.cleanup.push(bridge().subscribe(event => {
          if (event.type === 'selection') selectionChanged(event.selection);
          else rebuild();
        }));
        ui.viewport.prepend(canvas);
        ui.workspace.hidden = false;
        ui.open.hidden = true;
        ui.open.setAttribute('aria-expanded', 'true');
        host.removeAttribute('aria-busy');
        phase = 'open';
        theme();
        rebuild();
        if (runtime !== r) return;
        if (savedCamera) {
          r.camera.position.fromArray(savedCamera.position);
          r.controls.target.fromArray(savedCamera.target);
          r.camera.far = Math.max(r.camera.far, r.camera.position.distanceTo(r.controls.target) * 5);
          r.camera.updateProjectionMatrix();
          r.controls.update();
        } else resetView();
        canvas.focus({ preventScroll: true });
        requestRender();
      } catch (error) {
        if (current === ticket) fail(`Could not open 3D. ${error.message}`);
      }
    }
    listen(ui.open, 'click', open);
    listen(ui.close, 'click', () => close());
    for (const action of ['undo', 'redo']) listen(ui[action], 'click', () => modelAction(() => {
      const api = bridge();
      if (typeof api?.[action] !== 'function' || !api[action === 'undo' ? 'canUndo' : 'canRedo']?.())
        throw new Error(`No shared ${action} action is available.`);
      api[action]();
    }));
    listen(ui['edit-selection'], 'click', () => inspectorRequest('requestEditSelection'));
    listen(ui['add-door'], 'click', () => inspectorRequest('requestAddOpening', 'door'));
    listen(ui['add-window'], 'click', () => inspectorRequest('requestAddOpening', 'window'));
    listen(ui['edit-wall-span'], 'click', () => inspectorRequest('requestEditSelection', { section: 'wall-span' }));
    listen(ui['delete-selection'], 'click', () => inspectorRequest('requestDeleteSelection'));
    listen(ui['choose-floor'], 'click', () => inspectorRequest('requestChooseFloor'));
    listen(ui.active, 'change', rebuild);
    listen(document, 'homeplanner:light-result', event => {
      if (destroyed) return;
      // Events are notifications, never a replacement for the current 2D controller.
      lightInvalidated = event.detail?.stale === true || event.detail?.result == null;
      updateLayerControls(bridge().getProject());
      refreshLight();
    });
    listen(ui.lightStudy, 'change', () => {
      lightDetails(null);
      rebuild();
    });
    listen(ui['lightStudy-off'], 'click', () => {
      ui.lightStudy.checked = false;
      ui['lightStudy-off'].hidden = true;
      lightDetails(null);
      message('Light study is off. Open 3D to inspect remaining layers. 2D is unchanged.');
    });
    listen(ui.structure, 'change', () => {
      ui['structure-note'].hidden = !ui.structure.checked;
      ui['structure-note'].textContent = ui.structure.checked ? 'Showing structural objects…' : '';
      rebuild();
    });
    listen(ui['structure-off'], 'click', () => {
      ui.structure.checked = false;
      ui['structure-off'].hidden = ui['structure-note'].hidden = true;
      ui['structure-note'].textContent = '';
      message('Structure hidden. The project is unchanged.');
    });
    listen(ui.services, 'change', () => {
      ui['services-note'].hidden = !ui.services.checked;
      ui['services-note'].textContent = ui.services.checked ? 'Showing plumbing layout…' : '';
      rebuild();
    });
    listen(ui['services-off'], 'click', () => {
      ui.services.checked = false;
      ui['services-off'].hidden = ui['services-note'].hidden = true;
      ui['services-note'].textContent = '';
      message('Plumbing layout hidden. The project is unchanged.');
    });
    listen(ui.drainage, 'change', () => {
      ui['drainage-note'].hidden = !ui.drainage.checked;
      ui['drainage-note'].textContent = ui.drainage.checked ? 'Showing drainage layout…' : '';
      rebuild();
    });
    listen(ui['drainage-off'], 'click', () => {
      ui.drainage.checked = false;
      ui['drainage-off'].hidden = ui['drainage-note'].hidden = true;
      ui['drainage-note'].textContent = '';
      message('Drainage layout hidden. The project is unchanged.');
    });
    listen(ui.cutaway, 'change', () => {
      runtime?.content?.roofs.forEach(roof => { roof.visible = !ui.cutaway.checked; });
      requestRender();
    });
    listen(ui.reset, 'click', () => { if (walkState.active) exitWalkthrough(); resetView(); });
    listen(ui.in, 'click', () => zoom(0.82));
    listen(ui.out, 'click', () => zoom(1.22));
    listen(ui.rotate, 'click', () => setCameraMode('rotate'));
    listen(ui.pan, 'click', () => setCameraMode('pan'));
    listen(ui.walkthrough, 'click', () => {
      if (walkState.active) exitWalkthrough();
      else enterWalkthrough({ autoPlay: false });
    });
    listen(ui['walk-exit'], 'click', exitWalkthrough);
    listen(ui['walk-play'], 'click', () => {
      if (!walkState.active) { enterWalkthrough({ autoPlay: true }); return; }
      walkState.playing = !walkState.playing;
      stopWalkAnim();
      if (walkState.playing) {
        if (!walkState.destination && walkState.index >= walkState.waypoints.length - 1) {
          walkState.index = 0;
          startWalkGlide(walkState.waypoints[0], scheduleNextTourStop);
        } else {
          updateWalkHud();
          scheduleNextTourStop();
        }
      } else {
        updateWalkHud();
      }
    });
    listen(ui['walk-prev'], 'click', () => {
      if (!walkState.active || !walkState.waypoints.length) return;
      walkState.playing = false;
      walkState.index = (walkState.index - 1 + walkState.waypoints.length) % walkState.waypoints.length;
      startWalkGlide(walkState.waypoints[walkState.index]);
    });
    listen(ui['walk-next'], 'click', () => {
      if (!walkState.active || !walkState.waypoints.length) return;
      walkState.playing = false;
      walkState.index = (walkState.index + 1) % walkState.waypoints.length;
      startWalkGlide(walkState.waypoints[walkState.index]);
    });
    for (const [key, route] of [['structure', 'design/structure'], ['services', 'design/plumbing'],
      ['drainage', 'design/drainage'], ['lightStudy', 'environment/light']]) {
      listen(ui[`${key}-setup`], 'click', () => {
        if (typeof root.HomePlannerWorkspace?.navigate !== 'function') {
          message('Workbench navigation is unavailable. Use the main Design or Environment navigation.', true);
          return;
        }
        root.HomePlannerWorkspace.navigate(route);
      });
    }
    const controller = {
      open, close, resetView,
      get isOpen() { return phase === 'open'; },
      destroy() {
        destroyed = true;
        close({ focus: false });
        permanentListeners.forEach(fn => fn());
        mounts.delete(host);
        host.replaceChildren();
      }
    };
    mounts.set(host, controller);
    return controller;
  }

  return { THREE_VERSION, PREVIEW, toThree, wallGrid, wallSurfaceData, bedPillows, doorLeaf, layerCounts,
    buildContent, buildLight, finishTexture, roundedBoxGeometry, studioEnvironment,
    buildWalkNavigation, walkMotion, buildWalkthroughWaypoints, currentLight, disposeObject, resolveSun, mount };
});
