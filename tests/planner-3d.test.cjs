const test = require('node:test');
const assert = require('node:assert/strict');
const View = require('../planner-3d.js');
const Model = require('../planner-model.js');
const Regions = require('../planner-regions.js');
const Projection = require('../planner-projection.js');

const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, `Expected ${actual} ≈ ${expected}`);
const area = grid => grid.cells.reduce((sum, c) => sum + (c.endM - c.startM) * (c.topM - c.bottomM), 0);
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

function walkthroughFixture() {
  return {
    floorId: 'ground', headingDeg: 0, floorElevationM: 0,
    floor: { x: 0, y: 0, w: 8, h: 6 }, building: { x: 0, y: 0, w: 8, h: 6 },
    rooms: [
      { id: 'living', type: 'living', rect: { x: 0, y: 0, w: 3.9, h: 6 } },
      { id: 'bedroom', type: 'bedroom', rect: { x: 4.1, y: 0, w: 3.9, h: 6 } }
    ],
    walls: [{ id: 'partition', start: { x: 4, y: 0 }, end: { x: 4, y: 6 },
      thicknessM: .2, heightM: 3, baseM: 0 }],
    openings: [{ id: 'door', wallId: 'partition', roomId: 'living', targetRoomId: 'bedroom',
      kind: 'hinged', offsetM: 4.5, widthM: 1, sillM: 0, heightM: 2.1 }],
    furniture: [], obstacles: []
  };
}

function runWalkGlide(scene, from, to) {
  const fs = require('node:fs'), vm = require('node:vm');
  const source = fs.readFileSync(require.resolve('../planner-3d.js'), 'utf8');
  const start = source.indexOf('    function startWalkGlide(');
  const end = source.indexOf('    function scheduleNextTourStop(', start);
  let frame, time = 0;
  const samples = [{ time, pos: from }];
  const walkState = { active: true, playing: false, yaw: 0, pitch: 0, index: 0 };
  const context = {
    runtime: { camera: { position: { ...from } } }, walkState, EPS: 1e-7,
    clamp: (value, lo, hi) => Math.max(lo, Math.min(hi, value)),
    bridge: () => ({ getScene: () => scene }),
    buildWalkNavigation: View.buildWalkNavigation, walkMotion: View.walkMotion,
    stopWalkAnim() {}, updateWalkHud() {}, message() {},
    applyWalkPose(pos) { samples.push({ time, pos }); },
    window: { performance: { now: () => time }, requestAnimationFrame(callback) { frame = callback; return 1; } }
  };
  vm.runInNewContext(`${source.slice(start, end)}\nstartWalkGlide(target);`,
    { ...context, target: { id: 'bedroom', label: 'Bedroom', pos: to, lookAt: { ...to, z: to.z + 1 } } });
  while (frame && time < 120000) {
    const callback = frame; frame = null; time += 50; callback(time);
  }
  return { samples, walkState };
}

test('the actual walkthrough glide crosses the partition only through its door at a gentle speed', () => {
  const scene = walkthroughFixture();
  const from = View.toThree({ x: 2, y: 1 }, scene, 1.62);
  const to = View.toThree({ x: 6, y: 1 }, scene, 1.62);
  const { samples } = runWalkGlide(scene, from, to);
  assert.ok(samples.length > 1);
  let maxSpeed = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const distance = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
    maxSpeed = Math.max(maxSpeed, distance / ((b.time - a.time) / 1000));
    if (a.pos.x <= 0 && b.pos.x >= 0 && b.pos.x > a.pos.x) {
      const t = -a.pos.x / (b.pos.x - a.pos.x);
      const y = a.pos.z + (b.pos.z - a.pos.z) * t + 3;
      assert.ok(y > 4.5 && y < 5.5, `crossed a solid wall at y=${y}, not the door`);
    }
  }
  close(samples.at(-1).pos.x, to.x);
  close(samples.at(-1).pos.z, to.z);
  assert.ok(maxSpeed <= .81, 'camera speed must stay below 0.8 m/s');
});

test('door routing follows an intermediate passage and keeps rotated, frozen scenes unchanged', () => {
  for (const headingDeg of [0, 37, 90, 180, 270]) {
    const scene = walkthroughFixture();
    scene.headingDeg = headingDeg;
    scene.walls.push({ id: 'cross-wall', start: { x: 4, y: 3 }, end: { x: 8, y: 3 },
      thicknessM: .2, heightM: 3 });
    scene.openings.push({ id: 'second-door', wallId: 'cross-wall', kind: 'passage',
      offsetM: 2.5, widthM: 1, sillM: 0, heightM: 3 });
    freeze(scene);
    const before = JSON.stringify(scene), nav = View.buildWalkNavigation(scene);
    const from = View.toThree({ x: 2, y: 1 }, scene, 1.62);
    const to = View.toThree({ x: 6, y: 1 }, scene, 1.62);
    const route = nav.route(from, to);
    assert.equal(route.status, 'ready');
    assert.ok(route.lengthM > 8, 'must go around both partitions via the passage');
    route.points.slice(1).forEach((point, i) => assert.ok(nav.canMove(route.points[i], point)));
    View.buildWalkthroughWaypoints(scene, nav);
    assert.equal(JSON.stringify(scene), before);
  }
});

test('missing doors, windows, unresolved hosts and inadequate openings never become walkthrough shortcuts', () => {
  for (const patch of [null, { kind: 'window' }, { unresolved: true }, { resolved: false },
    { sillM: .5 }, { heightM: 1.5 }, { widthM: .3 }]) {
    const scene = walkthroughFixture();
    scene.openings = patch === null ? [] : [{ ...scene.openings[0], ...patch }];
    const from = View.toThree({ x: 2, y: 1 }, scene, 1.62);
    const to = View.toThree({ x: 6, y: 1 }, scene, 1.62);
    const nav = View.buildWalkNavigation(scene);
    assert.equal(nav.route(from, to).status, 'unavailable');
    assert.equal(nav.canMove(from, to), false);
    const { samples, walkState } = runWalkGlide(scene, from, to);
    assert.equal(samples.length, 1, 'unreachable stops must leave the camera where it is');
    assert.equal(walkState.playing, false);
  }
});

test('walkthrough avoids furniture and full service footprints and does not fill empty usable regions', () => {
  const scene = walkthroughFixture();
  scene.furniture = [{ id: 'sofa', roomId: 'living', rect: { x: 1.2, y: 2, w: 1.6, h: 1.2 } }];
  scene.rooms.push({ id: 'lift', type: 'lift', rect: { x: 1, y: 3.5, w: 1, h: 1 },
    reservationFootprint: { x: .8, y: 3.3, w: 1.4, h: 1.4 } });
  scene.rooms.push({ id: 'empty', type: 'study', rect: { x: 5, y: 2, w: 1, h: 1 }, usableRegions: [] });
  freeze(scene);
  const nav = View.buildWalkNavigation(scene);
  const from = View.toThree({ x: 2, y: 1 }, scene, 1.62);
  const to = View.toThree({ x: 3, y: 5 }, scene, 1.62);
  assert.equal(nav.route(from, to).status, 'ready');
  assert.equal(nav.canMove(from, to), false, 'direct movement intersects the sofa');
  assert.equal(nav.freeLocal({ x: .9, y: 3.4 }), false, 'wall-inclusive service footprint is blocked');
  const { legend } = View.buildWalkthroughWaypoints(scene, nav);
  assert.ok(!legend.some(item => ['lift', 'empty'].includes(item.stop.roomId)));
});

test('walkthrough easing keeps turns gentle and every interpolated step on its collision-checked segment', () => {
  const scene = walkthroughFixture(), nav = View.buildWalkNavigation(scene);
  const from = View.toThree({ x: 2, y: 1 }, scene, 1.62);
  const to = View.toThree({ x: 6, y: 1 }, scene, 1.62);
  const route = nav.route(from, to);
  const motion = View.walkMotion(route, { ...from, z: from.z - 3 }, { ...to, z: to.z + 1 });
  let previous = motion.sample(0);
  for (let time = 10; time < motion.durationMs; time += 10) {
    const next = motion.sample(time);
    assert.ok(nav.canMove(previous.pos, next.pos), 'interpolation must not cut across route corners');
    const yaw = pose => Math.atan2(-(pose.lookAt.x - pose.pos.x), -(pose.lookAt.z - pose.pos.z));
    const delta = Math.atan2(Math.sin(yaw(next) - yaw(previous)), Math.cos(yaw(next) - yaw(previous)));
    assert.ok(Math.abs(delta) / .01 < Math.PI / 2 + .01, 'turns must stay below 90 degrees/second');
    previous = next;
  }
  close(motion.sample(motion.durationMs).pos.x, to.x);
  close(motion.sample(motion.durationMs).lookAt.z, to.z + 1);
});

test('layer inventory counts authored records without inventing missing geometry or running analysis', () => {
  const project = freeze({ floors: [
    { authored: { structural: [{ id: 'column', heightM: null }], fixtures: [{ id: 'basin' }],
      serviceNodes: [{ id: 'cold', system: 'water' }, { id: 'waste', system: 'waste' }],
      serviceRoutes: [{ id: 'storm', system: 'rain' }] } },
    { id: 'empty' }
  ] });
  assert.deepEqual(View.layerCounts(project), { structure: 1, services: 3, drainage: 2 });
  assert.deepEqual(View.layerCounts({ floors: [{}] }), { structure: 0, services: 0, drainage: 0 });
  assert.throws(() => View.layerCounts(null), /current project floors/);
});

function fixture() {
  return {
    scene: {
      floorId: 'ground', headingDeg: 0, floorElevationM: 0, wallHeightM: 3,
      floor: { x: 0, y: 0, w: 10, h: 8 }, building: { x: 1, y: 1, w: 8, h: 6 },
      rooms: [], furniture: [], walls: [], openings: [], obstacles: [], diagnostics: []
    },
    wall: {
      id: 'ground:wall', start: { x: 1, y: 2 }, end: { x: 9, y: 2 },
      thicknessM: .2, heightM: 3, baseM: 0, removed: false,
      solidSegments: [{ startM: 0, endM: 2 }, { startM: 4, endM: 8 }]
    },
    opening: {
      id: 'ground:window', wallId: 'ground:wall', kind: 'window',
      offsetM: 2, widthM: 2, sillM: 1, heightM: 1, openFraction: 0
    }
  };
}

    test('window styles use their saved operating input for distinct sashes without mutating apertures', async () => {
      const THREE = await import('../vendor/three/three.module.min.js');
      const { scene, wall, opening } = fixture();
      const a = View.toThree(wall.start, scene), b = View.toThree(wall.end, scene);
      const closedYaw = -Math.atan2(b.z - a.z, b.x - a.x);
      const project = { activeFloorId: 'ground', floors: [{ id: 'ground' }], building: {} };
      for (const windowType of ['casement', 'sealed', 'awning', 'hopper', 'pivot', 'sliding2', 'sliding3', 'louvered']) {
        const supplied = freeze({ ...scene, walls: [wall], openings: [{ ...opening, windowType, openFraction: .5 }] });
        const before = JSON.stringify(supplied);
        const content = View.buildContent(THREE, [supplied], project, Model);
        try {
          const panes = content.refs.get('window\0ground:window').objects.filter(mesh => mesh.material.transparent);
          assert.equal(panes.length, windowType === 'sliding2' ? 2 : windowType === 'sliding3' ? 3 : windowType === 'louvered' ? 6 : 1);
          assert.ok(panes.every(mesh => mesh.userData.windowStyle === windowType));
          const rotation = panes[0].parent.rotation;
          if (windowType === 'sealed') close(rotation.x, 0);
          if (windowType === 'awning') close(rotation.x, -Math.PI / 8);
          if (windowType === 'hopper') close(rotation.x, Math.PI / 8);
          if (windowType === 'casement' || windowType === 'pivot') close(rotation.y, closedYaw + Math.PI / 4);
          if (windowType === 'sliding2' || windowType === 'sliding3')
            assert.notEqual(panes[0].parent.position.z, panes[1].parent.position.z, 'sliding tracks must not z-fight');
          assert.equal(JSON.stringify(supplied), before);
        } finally { View.disposeObject(content.group); }
      }
    });

    test('bathroom components have pickable polished geometry inside their rotated plan envelopes', async () => {
      const THREE = await import('../vendor/three/three.module.min.js'), { scene } = fixture();
      const project = { activeFloorId: 'ground', floors: [{ id: 'ground' }], building: {} };
      for (const headLocal of ['N', 'E', 'S', 'W']) {
        const supplied = freeze({ ...scene, furniture: ['commode', 'shower', 'shower-head', 'tap'].map((type, i) => ({
          id: `ground:${type}`, label: type, type, headLocal, rect: { x: 2 + i, y: 3, w: .6, h: .4 }
        })) });
        const before = JSON.stringify(supplied), content = View.buildContent(THREE, [supplied], project, Model);
        content.group.updateMatrixWorld(true);
        try {
          for (const item of supplied.furniture) {
            const entry = content.refs.get(`furniture\0${item.id}`);
            assert.ok(entry.objects.length >= 4, `${item.type} must not be a generic box`);
            const bounds = new THREE.Box3();
            for (const mesh of entry.objects) {
              assert.ok(content.pickables.includes(mesh));
              bounds.union(new THREE.Box3().setFromObject(mesh));
            }
            const a = View.toThree(item.rect, supplied), b = View.toThree({
              x: item.rect.x + item.rect.w, y: item.rect.y + item.rect.h
            }, supplied);
            assert.ok(bounds.min.x >= Math.min(a.x, b.x) - 1e-6 && bounds.max.x <= Math.max(a.x, b.x) + 1e-6);
            assert.ok(bounds.min.z >= Math.min(a.z, b.z) - 1e-6 && bounds.max.z <= Math.max(a.z, b.z) + 1e-6);
          }
          assert.equal(JSON.stringify(supplied), before);
        } finally { View.disposeObject(content.group); }
      }
    });

    test('local presentation textures are deterministic and shared resources are disposed once', async () => {
      const THREE = await import('../vendor/three/three.module.min.js'), { scene } = fixture();
      for (const kind of ['oak', 'stone', 'linen', 'plaster']) {
        const a = View.finishTexture(THREE, kind), b = View.finishTexture(THREE, kind);
        assert.deepEqual(a.image.data, b.image.data);
        a.dispose(); b.dispose();
      }
      const content = View.buildContent(THREE, [{ ...scene, rooms: [{ id: 'ground:room',
        rect: { x: 1, y: 1, w: 4, h: 3 }, usableRegions: [{ x: 1, y: 1, w: 1, h: 3 }, { x: 3, y: 1, w: 2, h: 3 }] }] }],
      { activeFloorId: 'ground', floors: [{ id: 'ground' }], building: {} }, Model);
      const counts = new Map();
      content.group.traverse(object => {
        for (const resource of [object.geometry, object.material, object.material?.map, object.material?.bumpMap]) {
          if (!resource || counts.has(resource)) continue;
          counts.set(resource, 0);
          resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1));
        }
      });
      View.disposeObject(content.group);
      assert.ok([...counts.values()].every(count => count === 1));
    });

function stackedFixture() {
  const { scene, wall, opening } = fixture();
  wall.end.x = 7;
  wall.solidSegments = [{ startM: 0, endM: 2 }, { startM: 3, endM: 6 }];
  const holes = [
    { ...opening, kind: 'hinged', widthM: 1, sillM: 0, heightM: 1.6 },
    { ...opening, widthM: 1, sillM: 2, heightM: .8 }
  ];
  const exact = { ...wall, solidSections: [
    { startM: 0, endM: 2, sillM: 0, heightM: 3 },
    { startM: 3, endM: 6, sillM: 0, heightM: 3 },
    { startM: 2, endM: 3, sillM: 1.6, heightM: .4 },
    { startM: 2, endM: 3, sillM: 2.8, heightM: .2 }
  ] };
  return { scene, wall, holes, exact };
}

test('usable floor fragments exclude full service reservations and preserve room picking at rotated headings', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene } = fixture(), rect = { x: 1, y: 1, w: 6, h: 5 };
  const footprint = { x: 3, y: 2, w: 1.2, h: 2 }, service = { x: 3.1, y: 2.1, w: 1, h: 1.8 };
  const usableRegions = Regions.subtractRectangle(rect, [footprint]);
  const project = freeze({ activeFloorId: 'ground', building: { roofThicknessM: .15 },
    floors: [{ id: 'ground', name: 'Ground' }] });
  for (const headingDeg of [0, 37, 90, 180, 270]) {
    const floor = freeze({ ...scene, coordinateSpace: 'site-local', plot: scene.floor, headingDeg, floorElevationM: 2.5,
      rooms: [
        { id: 'ground:host', label: 'Living', rect, usableRegions },
        { id: 'ground:lift', label: 'Lift', rect: service, usableRegions: [service], reservesSpace: true, reservationFootprint: footprint }
      ] });
    const before = JSON.stringify([floor, project]), content = View.buildContent(THREE, [floor], project, Model, { cutaway: true });
    try {
      const host = content.refs.get('room\0ground:host'), lift = content.refs.get('room\0ground:lift');
      assert.equal(host.objects.length, usableRegions.length);
      assert.equal(lift.objects.length, 1);
      close(host.objects.reduce((area, mesh) => area + mesh.geometry.parameters.width * mesh.geometry.parameters.depth, 0),
        rect.w * rect.h - footprint.w * footprint.h);
      assert.ok(host.objects.every(mesh => mesh.material === host.objects[0].material));
      for (const [index, region] of usableRegions.entries()) {
        const mesh = host.objects[index];
        assert.deepEqual(mesh.userData.entityRef, { kind: 'room', id: 'ground:host' });
        assert.ok(content.pickables.includes(mesh));
        close(mesh.geometry.parameters.width, region.w); close(mesh.geometry.parameters.depth, region.h);
        close(mesh.position.y, 2.5 + View.PREVIEW.finishM / 2);
        const point = View.toThree({ x: region.x + region.w / 2, y: region.y + region.h / 2 }, floor, 4);
        const ray = new THREE.Raycaster(new THREE.Vector3(point.x, point.y, point.z), new THREE.Vector3(0, -1, 0));
        assert.ok(ray.intersectObjects(host.objects).length > 0);
      }
      const center = View.toThree({ x: service.x + service.w / 2, y: service.y + service.h / 2 }, floor, 4);
      const ray = new THREE.Raycaster(new THREE.Vector3(center.x, center.y, center.z), new THREE.Vector3(0, -1, 0));
      assert.equal(ray.intersectObjects(host.objects).length, 0, 'host finish must not cover or steal picking inside the service');
      assert.equal(ray.intersectObjects(lift.objects)[0].object.userData.entityRef.id, 'ground:lift');
      assert.equal(JSON.stringify([floor, project]), before);
    } finally { View.disposeObject(content.group); }
  }
});

test('explicit empty usable regions render no floor, while omitted legacy regions retain the rectangle', async () => {
  const THREE = await import('../vendor/three/three.module.min.js'), { scene } = fixture();
  const project = { activeFloorId: 'ground', building: { roofThicknessM: .15 }, floors: [{ id: 'ground', name: 'Ground' }] };
  const content = View.buildContent(THREE, [{ ...scene, rooms: [
    { id: 'ground:empty', rect: { x: 1, y: 1, w: 2, h: 2 }, usableRegions: [] },
    { id: 'ground:legacy', rect: { x: 4, y: 1, w: 2, h: 3 } }
  ] }], project, Model);
  try {
    assert.equal(content.refs.has('room\0ground:empty'), false);
    const legacy = content.refs.get('room\0ground:legacy');
    assert.equal(legacy.objects.length, 1);
    close(legacy.objects[0].geometry.parameters.width * legacy.objects[0].geometry.parameters.depth, 6);
  } finally { View.disposeObject(content.group); }
});

test('valid narrow derived regions retain their exact footprint instead of disappearing at the legacy box threshold', async () => {
  const THREE = await import('../vendor/three/three.module.min.js'), { scene } = fixture();
  const region = { x: 1, y: 1, w: 1e-8, h: 2 };
  const project = { activeFloorId: 'ground', building: {}, floors: [{ id: 'ground', name: 'Ground' }] };
  const content = View.buildContent(THREE, [{ ...scene, rooms: [
    { id: 'ground:sliver', rect: { x: 1, y: 1, w: 2, h: 2 }, usableRegions: [region] }
  ] }], project, Model);
  try {
    const mesh = content.refs.get('room\0ground:sliver').objects[0];
    assert.equal(mesh.geometry.parameters.width, region.w);
    assert.equal(mesh.geometry.parameters.depth, region.h);
    assert.ok(content.pickables.includes(mesh));
  } finally { View.disposeObject(content.group); }
});

test('invalid supplied regions fail instead of being filled with their editable bounding rectangle', async () => {
  const THREE = await import('../vendor/three/three.module.min.js'), { scene } = fixture();
  const rect = { x: 1, y: 1, w: 2, h: 2 };
  const project = { activeFloorId: 'ground', building: {}, floors: [{ id: 'ground', name: 'Ground' }] };
  for (const usableRegions of [null, [rect, rect], [{ ...rect, x: 5 }]])
    assert.throws(() => View.buildContent(THREE, [{ ...scene, rooms: [{ id: 'ground:room', rect, usableRegions }] }], project, Model),
      /regions|rectangles|bounding-box/);
});

async function checkWallRays(wall, openings, scene, samples) {
  const THREE = await import('../vendor/three/three.module.min.js');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(View.wallSurfaceData(wall, openings, scene), 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  try {
    for (const [x, height, expected] of samples) {
      const p = View.toThree({ x, y: 1 }, scene, height);
      ray.set(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(0, 0, 1));
      assert.equal(ray.intersectObject(mesh).length > 0, expected, `Ray at local x=${x}, elevation=${height}`);
    }
  } finally { View.disposeObject(mesh); }
}

test('local-to-Three coordinates agree with model ENU at every cardinal heading', () => {
  const { scene } = fixture();
  for (const headingDeg of [0, 90, 180, 270]) {
    for (const point of [{ x: 5, y: 4 }, { x: 5, y: 3 }, { x: 6, y: 4 }]) {
      const frame = { ...scene, headingDeg, floorElevationM: 7 };
      const actual = View.toThree(point, frame, 7);
      const world = Model.localToWorld({ ...point, z: 7 }, frame);
      close(actual.x, world.east); close(actual.y, world.up); close(actual.z, -world.north);
    }
  }
});

test('balconies use supplied footprints and shared IDs for real picking in local and registered rotated frames', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene } = fixture();
  const project = freeze({ activeFloorId: 'ground', building: { roofThicknessM: .15 },
    floors: [{ id: 'ground', name: 'Ground' }, { id: 'upper', name: 'Upper' }] });
  for (const headingDeg of [0, 37, 90, 180, 270]) for (const registered of [false, true]) {
    const source = { ...scene, headingDeg, floorElevationM: 2.45, plot: { x: -2, y: -3, w: 14, h: 15 },
      balconies: [{ id: 'ground:balcony-3', sourceId: 'balcony-3', label: 'Balcony 3',
        rect: { x: -.75, y: 2.13755, w: 1.12375, h: .91725 }, roomId: null, oldMetadata: { note: 'kept' } }],
      unresolvedOpenings: [], electrical: [] };
    const floor = freeze(registered ? Projection.projectScene(source) : source);
    const before = JSON.stringify([floor, project]);
    const content = View.buildContent(THREE, [floor], project, Model, { cutaway: true });
    try {
      const entry = content.refs.get('balcony\0ground:balcony-3'), rect = floor.balconies[0].rect, mesh = entry.objects[0];
      assert.equal(entry.floorId, 'ground'); assert.equal(entry.objects.length, 1);
      assert.deepEqual(mesh.userData.entityRef, { kind: 'balcony', id: 'ground:balcony-3' });
      assert.match(entry.note, /0\.14 m.*schematic/);
      close(mesh.geometry.parameters.width, rect.w); close(mesh.geometry.parameters.depth, rect.h);
      close(mesh.geometry.parameters.height, View.PREVIEW.slabM);
      close(mesh.position.y, floor.floorElevationM - View.PREVIEW.slabM / 2);
      const point = View.toThree({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, floor, floor.floorElevationM + 2);
      const ray = new THREE.Raycaster(new THREE.Vector3(point.x, point.y, point.z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObjects(content.pickables.filter(object => object.visible), false)[0];
      assert.equal(hit.object, mesh, `Balcony picking at ${headingDeg}°, registered=${registered}`);
      assert.equal(JSON.stringify([floor, project]), before, 'Rendering and picking never author balcony geometry.');
    } finally { View.disposeObject(content.group); }
  }
});

test('window intervals retain sills and lintels while leaving the aperture empty', () => {
  const { wall, opening, scene } = fixture();
  const grid = View.wallGrid(wall, [opening]);
  close(area(grid), 22);
  assert.ok(!grid.cells.some(c => c.startM < 3 && c.endM > 3 && c.bottomM < 1.5 && c.topM > 1.5));
  assert.ok(grid.cells.some(c => c.startM < 3 && c.endM > 3 && c.topM === 1));
  assert.ok(grid.cells.some(c => c.startM < 3 && c.endM > 3 && c.bottomM === 2));
  assert.ok(View.wallSurfaceData(wall, [opening], scene).every(Number.isFinite));
});

test('removed walls and full-height gaps do not acquire infill', () => {
  const { wall, opening, scene } = fixture();
  assert.equal(View.wallSurfaceData({ ...wall, removed: true }, [opening], scene).length, 0);
  close(area(View.wallGrid(wall, [])), 18);
  close(area(View.wallGrid(wall, [{ ...opening, kind: 'passage', sillM: 0, heightM: 3 }])), 18);
});

test('edge and full-width windows retain their sill/head bands', () => {
  const { wall, opening } = fixture();
  close(area(View.wallGrid({ ...wall, solidSegments: [] }, [{ ...opening, offsetM: 0, widthM: 8 }])), 16);
  close(area(View.wallGrid({ ...wall, solidSegments: [{ startM: 2, endM: 8 }] }, [{ ...opening, offsetM: 0 }])), 22);
});

test('overlapping aperture rectangles are subtracted once as a union', () => {
  const { wall, opening } = fixture();
  close(area(View.wallGrid({ ...wall, solidSegments: [{ startM: 0, endM: 8 }] },
    [opening, { ...opening, offsetM: 3 }])), 21);
});

test('exact solidSections and legacy union cuts preserve vertically stacked holes', () => {
  const { wall, exact, holes, scene } = freeze(stackedFixture());
  close(area(View.wallGrid(exact, holes)), 15.6);
  close(area(View.wallGrid(wall, holes)), 15.6);
  assert.deepEqual(View.wallSurfaceData(exact, holes, scene), View.wallSurfaceData(wall, holes, scene));
});

test('solidSections take precedence, including an empty set, without duplicating overlapping solids', () => {
  const { wall, exact, holes, scene } = stackedFixture();
  close(area(View.wallGrid(exact, [])), 15.6);
  assert.equal(View.wallSurfaceData({ ...wall, solidSections: [] }, holes, scene).length, 0);
  const duplicate = { ...exact, solidSections: [...exact.solidSections, exact.solidSections[0]] };
  close(area(View.wallGrid(duplicate, holes)), 15.6);
  assert.deepEqual(View.wallSurfaceData(duplicate, holes, scene), View.wallSurfaceData(exact, holes, scene));
});

test('real Three.js rays pass through a window but hit its sill, lintel and piers', async () => {
  const { wall, opening, scene } = fixture();
  await checkWallRays(wall, [opening], scene, [[4, 1.5, false], [4, .5, true], [4, 2.5, true], [7, 1.5, true]]);
});

test('real Three.js rays pass through both stacked holes but hit their separating solid', async () => {
  const { exact, holes, scene } = stackedFixture();
  await checkWallRays(exact, holes, scene, [[3.5, .8, false], [3.5, 1.8, true], [3.5, 2.4, false], [3.5, 2.9, true]]);
});

test('bed pillows follow all four head polarities, independently of footprint shape', () => {
  for (const rect of [{ x: 0, y: 0, w: 2, h: 2 }, { x: 1, y: 2, w: 2, h: 3 }, { x: 1, y: 2, w: 3, h: 2 }]) {
    for (const head of ['N', 'E', 'S', 'W']) {
      const pillows = View.bedPillows(freeze(rect), head);
      assert.equal(pillows.length, 2);
      for (const p of pillows) {
        assert.ok(p.x >= rect.x && p.y >= rect.y && p.x + p.w <= rect.x + rect.w && p.y + p.h <= rect.y + rect.h);
        if (head === 'N') assert.ok(p.y + p.h / 2 < rect.y + rect.h / 2);
        if (head === 'S') assert.ok(p.y + p.h / 2 > rect.y + rect.h / 2);
        if (head === 'W') assert.ok(p.x + p.w / 2 < rect.x + rect.w / 2);
        if (head === 'E') assert.ok(p.x + p.w / 2 > rect.x + rect.w / 2);
      }
    }
    assert.deepEqual(View.bedPillows(rect, undefined), []);
  }
});

test('door handing uses the model pivot and nominal leaf, applying operating fraction exactly once', () => {
  const { wall, opening } = fixture();
  const model = {
    doorGeometry(input, host) {
      assert.equal(input.openFraction, 1, 'Ask the model for full swing before applying the operating fraction');
      return Model.doorGeometry(input, host);
    }
  };
  for (const hinge of ['start', 'end']) for (const swing of ['left', 'right']) {
    const door = { ...opening, kind: 'hinged', widthM: 1, nominalLeafWidthM: .85, hinge, swing };
    const geometry = Model.doorGeometry(door, wall);
    const dx = geometry.closedEnd.x - geometry.hinge.x, dy = geometry.closedEnd.y - geometry.hinge.y;
    for (const openFraction of [0, .5, 1]) {
      const input = freeze({ ...door, openFraction }), before = JSON.stringify(input);
      const leaf = View.doorLeaf(input, wall, model);
      assert.deepEqual(leaf.hinge, geometry.hinge);
      const x = leaf.end.x - leaf.hinge.x, y = leaf.end.y - leaf.hinge.y;
      close(Math.hypot(x, y), .85);
      close(Math.abs(Math.atan2(dx * y - dy * x, dx * x + dy * y)), openFraction * Math.PI / 2);
      if (openFraction !== .5) {
        const endpoint = openFraction ? geometry.openEnd : geometry.closedEnd;
        close(leaf.end.x, endpoint.x); close(leaf.end.y, endpoint.y);
      }
      assert.equal(JSON.stringify(input), before);
    }
  }
});

test('saved sun direction remains geographic, with labelled below-horizon and neutral fallbacks', () => {
  const project = freeze({ site: { timeZone: 'UTC' }, environment: { sunSelection: { date: '2026-01-01', time: '00:00' } } });
  const vector = freeze({ east: 0, north: 1, up: -.1 });
  const result = View.resolveSun(project, { calculate: () => ({ vector }) });
  assert.equal(result.vector, vector);
  assert.match(result.label, /below the horizon/);
  assert.match(View.resolveSun(project, { calculate() { throw new Error('Invalid date'); } }).label, /Neutral inspection light/);
  assert.match(View.resolveSun({ environment: {} }).label, /Neutral inspection light/);
});

test('storeys stack once with namespaced selection and presentation-only caps/filtering on frozen scenes', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene, wall, opening } = fixture();
  const ground = { ...scene, walls: [wall, wall], openings: [opening],
    rooms: [{ id: 'ground:room', label: 'Living', rect: { x: 1, y: 1, w: 3, h: 3 } }] };
  const upper = { ...scene, floorId: 'upper', floorElevationM: 3,
    rooms: [{ id: 'upper:room', label: 'Bedroom', rect: { x: 1, y: 1, w: 3, h: 3 } }] };
  const project = freeze({ activeFloorId: 'upper', building: { roofThicknessM: .15 },
    floors: [{ id: 'ground', name: 'Ground' }, { id: 'upper', name: 'Upper' }] });
  const scenes = freeze([ground, upper]), before = JSON.stringify([scenes, project]);
  const all = View.buildContent(THREE, scenes, project, Model, { cutaway: true });
  let active;
  try {
    active = View.buildContent(THREE, scenes, project, Model, { activeOnly: true, cutaway: false });
    assert.equal(all.floors.length, 2); assert.equal(all.roofs.length, 2);
    assert.ok(all.roofs.every(roof => !roof.visible));
    assert.equal(all.refs.get('wall\0ground:wall').objects.length, 1);
    close(all.refs.get('room\0ground:room').objects[0].position.y, .01);
    close(all.refs.get('room\0upper:room').objects[0].position.y, 3.01);
    assert.equal(active.floors.length, 1); assert.equal(active.floors[0].id, 'upper');
    assert.ok(active.roofs[0].visible);
    all.roofs.forEach(roof => { roof.visible = true; });
    assert.equal(JSON.stringify([scenes, project]), before);
  } finally { View.disposeObject(all.group); if (active) View.disposeObject(active.group); }
});

for (const kind of ['hinged', 'sliding', 'window']) {
  test(`canonical full-wall ${kind} infill survives removed masonry`, async () => {
    const THREE = await import('../vendor/three/three.module.min.js');
    const { scene, wall, opening } = fixture();
    const host = { ...wall, removed: true, solidSegments: [], solidSections: [] };
    const full = { ...opening, kind, offsetM: 0, widthM: 8, sillM: 0, heightM: 3,
      hinge: 'start', swing: 'left', openFraction: 0 };
    const scenes = freeze([{ ...scene, walls: [host], openings: [full] }]);
    const project = freeze({ activeFloorId: 'ground', building: { roofThicknessM: .15 },
      floors: [{ id: 'ground', name: 'Ground' }] });
    const content = View.buildContent(THREE, scenes, project, Model, { cutaway: true });
    try {
      assert.equal(content.refs.has(`wall\0${wall.id}`), false);
      const entry = content.refs.get(`${kind === 'window' ? 'window' : 'door'}\0${full.id}`);
      assert.ok(entry, 'A canonical opening must retain its infill even when no masonry survives');
      const infill = entry.objects.filter(mesh => kind === 'hinged' ?
        mesh.geometry.parameters.depth === View.PREVIEW.doorLeafM : mesh.material.transparent);
      assert.equal(infill.length, 1);
      assert.ok(content.pickables.includes(infill[0]));
      const p = View.toThree({ x: 5, y: 1 }, scene, 1.5);
      const ray = new THREE.Raycaster(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(0, 0, 1));
      assert.ok(ray.intersectObject(infill[0]).length > 0, 'The closed leaf/glass still forms a pickable barrier');
    } finally { View.disposeObject(content.group); }
  });
}

test('partition passages do not resurrect their unresolved door/window attachments', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene, wall, opening } = fixture();
  const host = { ...wall, removed: true, solidSegments: [], solidSections: [] };
  const passage = { ...opening, kind: 'passage', offsetM: 0, widthM: 8, sillM: 0, heightM: 3, openFraction: 1 };
  const scenes = freeze([{ ...scene, walls: [host], openings: [passage],
    unresolvedOpenings: [opening, { ...opening, id: 'ground:door', kind: 'hinged' }] }]);
  const project = { activeFloorId: 'ground', building: { roofThicknessM: .15 }, floors: [{ id: 'ground', name: 'Ground' }] };
  const content = View.buildContent(THREE, scenes, project, Model, { cutaway: true });
  try { assert.equal(content.refs.size, 0); }
  finally { View.disposeObject(content.group); }
});

test('model-emitted solidSections agree with model wall areas and legacy fallback geometry', () => {
  const project = Model.createProject();
  const placed = (id, x) => ({ req: { id, type: 'living', label: id },
    module: { x, y: .7, w: 4.3, h: 6.6 }, carpet: { x: x + .05, y: .75, w: 4.2, h: 6.5 } });
  const context = {
    plate: { frontEdge: 'N' },
    g: { W: 10, D: 8, outerX: .5, outerY: .5, outerW: 9, outerD: 7, coreX: .7, coreY: .7, coreW: 8.6, coreD: 6.6 },
    cfg: { walls: { external: .2, internal: .1 } },
    plan: { placed: [placed('a', .7), placed('b', 5)], furniture: [], wallOpenings: [], customOpenings: [],
      openings: { doors: [], windows: [{ id: 'win-a-N', roomId: 'a', edge: 'N', width: 1, height: 1.2,
        segment: { x1: 2, y1: .7, x2: 3, y2: .7 } }] } }
  };
  const scene = freeze(Model.buildScene(freeze(context), freeze(project)));
  let total = 0;
  for (const wall of scene.walls) {
    assert.ok(Array.isArray(wall.solidSections));
    const openings = scene.openings.filter(o => o.wallId === wall.id), legacy = { ...wall };
    delete legacy.solidSections;
    const exactArea = area(View.wallGrid(wall, openings));
    close(exactArea, area(View.wallGrid(legacy, openings)));
    total += exactArea;
  }
  close(total, scene.metrics.solidWallFaceAreaM2);
});

test('disposal releases shared geometries, materials and textures exactly once', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const geometry = new THREE.BoxGeometry(), texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ map: texture });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, material));
  const counts = new Map([geometry, material, texture].map(resource => [resource, 0]));
  counts.forEach((_, resource) => resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1)));
  View.disposeObject(group);
  counts.forEach(count => assert.equal(count, 1));
});

test('3D builds schematic two-flight staircases and open lift frames as pickable room meshes', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene } = fixture();
  const project = freeze({ activeFloorId: 'ground', building: { roofThicknessM: .15 }, floors: [{ id: 'ground', name: 'Ground' }] });
  const floor = freeze({ ...scene, rooms: [
    { id: 'ground:stair-1', label: 'Staircase 1', type: 'staircase', stairEntryEdge: 'W', rect: { x: 1.5, y: 1.5, w: 3, h: 1.6 } },
    { id: 'ground:lift-1', label: 'Lift 1', type: 'lift', liftEnclosure: 'open', rect: { x: 1.5, y: 3.5, w: 1.6, h: 1.6 } }
  ] });
  const content = View.buildContent(THREE, [floor], project, Model, { cutaway: true });
  try {
    const stair = content.refs.get('room\0ground:stair-1');
    const lift = content.refs.get('room\0ground:lift-1');
    assert.ok(stair && stair.objects.length >= 16, 'Staircase should include floor, lower/upper steps, landing and divider.');
    assert.ok(stair.objects.some(mesh => mesh.position.y > 1.2 && mesh.position.y < 3), 'Upper stair flight must rise above mid-height.');
    assert.match(stair.note, /Schematic two-flight staircase/);
    assert.ok(lift && lift.objects.length >= 6, 'Open lift should include floor, 4 corner guide posts and translucent cab.');
    assert.ok(lift.objects.some(mesh => mesh.material.transparent), 'Open lift cab should remain translucent, not opaque masonry.');
    assert.ok(stair.objects.every(mesh => content.pickables.includes(mesh)));
    assert.ok(lift.objects.every(mesh => content.pickables.includes(mesh)));
  } finally { View.disposeObject(content.group); }
});

test('3D omits openEdge railings on ground floor and renders low open railing on upper floors', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene, wall } = fixture();
  const openWallG = { ...wall, id: 'ground:open-edge', exterior: true, openEdge: true, start: { x: 1, y: 1 }, end: { x: 5, y: 1 }, solidSegments: [{ startM: 0, endM: 4 }] };
  const openWallU = { ...openWallG, id: 'first:open-edge', baseM: 3.15 };
  const project = freeze({
    activeFloorId: 'ground',
    building: { roofThicknessM: .15 },
    floors: [{ id: 'ground', name: 'Ground' }, { id: 'first', name: 'First' }]
  });
  const groundScene = freeze({ ...scene, floorId: 'ground', floorElevationM: 0, walls: [openWallG] });
  const upperScene = freeze({ ...scene, floorId: 'first', floorElevationM: 3.15, walls: [openWallU] });
  const content = View.buildContent(THREE, [groundScene, upperScene], project, Model, { cutaway: true });
  try {
    assert.equal(content.refs.get('wall\0ground:open-edge'), undefined,
      'Ground floor open verandah should have no railings.');
    const upperEntry = content.refs.get('wall\0first:open-edge');
    assert.ok(upperEntry && upperEntry.objects.length >= 4, 'Upper floor open verandah should render curb, rail and posts.');
    assert.ok(upperEntry.objects.every(mesh => mesh.position.y + mesh.geometry.parameters.height / 2 <= 3.15 + 1.1),
      'Upper floor open verandah edge must stay at railing height, not full 3 m masonry.');
  } finally { View.disposeObject(content.group); }
});

test('3D renders detailed furniture, kitchen appliances (stove, chimney, OTG, mixer, fridge), and dual-monitor workstation setups', async () => {
  const THREE = await import('../vendor/three/three.module.min.js');
  const { scene } = fixture();
  const project = freeze({ activeFloorId: 'ground', building: { roofThicknessM: .15 }, floors: [{ id: 'ground', name: 'Ground' }] });
  const floor = freeze({ ...scene, furniture: [
    { id: 'f-sofa', type: 'sofa', label: 'Sofa', rect: { x: 1, y: 1, w: 2.1, h: 0.9 } },
    { id: 'f-tv', type: 'tv', label: 'TV', rect: { x: 1, y: 3.5, w: 1.2, h: 0.3 } },
    { id: 'f-slab', type: 'kitchen-counter', label: 'Kitchen slab', rect: { x: 4, y: 1, w: 2.4, h: 0.6 } },
    { id: 'f-fridge', type: 'refrigerator', label: 'Fridge', rect: { x: 6.6, y: 1, w: 0.75, h: 0.75 } },
    { id: 'f-ws', type: 'workstation', label: 'Workstation', rect: { x: 4, y: 3, w: 1.524, h: 0.914 } },
    { id: 'f-chair', type: 'office-chair', label: 'Office chair', rect: { x: 4.5, y: 4.05, w: 0.55, h: 0.55 } }
  ] });
  const content = View.buildContent(THREE, [floor], project, Model, { cutaway: true });
  try {
    assert.ok(content.refs.get('furniture\0f-sofa').objects.length >= 4, 'Sofa should have frame, back, arms and seat.');
    assert.ok(content.refs.get('furniture\0f-tv').objects.length === 2, 'TV should have console and screen.');
    const slab = content.refs.get('furniture\0f-slab');
    assert.ok(slab.objects.length >= 12, 'Kitchen slab should render base, granite top, 4-burner stove, chimney, OTG oven and mixer grinder.');
    assert.ok(slab.objects.some(mesh => mesh.position.y > 1.7), 'Kitchen slab should include overhead chimney duct.');
    assert.ok(content.refs.get('furniture\0f-fridge').objects.length >= 2, 'Fridge should render body and door seam.');
    const ws = content.refs.get('furniture\0f-ws');
    assert.ok(ws.objects.length >= 9, 'Workstation should render 3x5 desk, 4 legs, monitor clamp pole, arm and two screens.');
    assert.ok(content.refs.get('furniture\0f-chair').objects.length >= 5, 'Office chair should render base, stem, seat and backrest.');
  } finally { View.disposeObject(content.group); }
});

test('buildWalkthroughWaypoints sequences Main Entrance -> Living -> Bedroom + Attached Bath -> Kitchen -> Living -> Exit and exposes clickable room legend', () => {
  const { scene } = fixture();
  const sample = {
    ...scene,
    rooms: [
      { id: 'ground:living', sourceId: 'living', type: 'living', label: 'Living Room', rect: { x: 1, y: 1, w: 4, h: 3.5 } },
      { id: 'ground:bed-1', sourceId: 'bed-1', type: 'bedroom', label: 'Bedroom 1', rect: { x: 5, y: 1, w: 3.5, h: 3.5 } },
      { id: 'ground:bath-1', sourceId: 'bath-1', type: 'bathroom', label: 'Bathroom 1', rect: { x: 5, y: 4.5, w: 2.2, h: 1.8 } },
      { id: 'ground:kitchen', sourceId: 'kitchen', type: 'kitchen', label: 'Kitchen', rect: { x: 1, y: 4.5, w: 3, h: 2.5 } },
      { id: 'ground:store', sourceId: 'store', type: 'store', label: 'Store Room', derivedSpace: true, rect: { x: 7.2, y: 4.5, w: 1.3, h: 1.8 } }
    ],
    walls: [
      { id: 'w-front', start: { x: 1, y: 1 }, end: { x: 5, y: 1 }, heightM: 3, thicknessM: .2, exterior: true, roomIds: ['ground:living'] },
      { id: 'w-ensuite', start: { x: 5, y: 4.5 }, end: { x: 7.2, y: 4.5 }, heightM: 3, thicknessM: .1, exterior: false, roomIds: ['ground:bed-1', 'ground:bath-1'] }
    ],
    openings: [
      { id: 'd-main', wallId: 'w-front', kind: 'hinged', offsetM: 1.5, widthM: 0.9, sillM: 0, heightM: 2.1, roomId: 'ground:living', targetRoomId: null, label: 'AI main entrance' },
      { id: 'd-ensuite', wallId: 'w-ensuite', kind: 'hinged', offsetM: 0.5, widthM: 0.75, sillM: 0, heightM: 2.1, roomId: 'ground:bath-1', targetRoomId: 'ground:bed-1', label: 'Bathroom 1 ensuite access' }
    ]
  };
  const { waypoints, legend } = View.buildWalkthroughWaypoints(sample);
  assert.deepEqual(
    waypoints.map(w => w.label),
    ['Main Entrance', 'Living Room', 'Bedroom 1', 'Bathroom 1 (Attached)', 'Kitchen', 'Living (Return)', 'Exit']
  );
  assert.ok(legend.some(item => item.label === 'Store Room'), 'Clickable legend should include Store Room for direct navigation.');
  assert.ok(waypoints.every(w => Number.isFinite(w.pos.x) && Number.isFinite(w.pos.y) && Number.isFinite(w.pos.z)));
});
