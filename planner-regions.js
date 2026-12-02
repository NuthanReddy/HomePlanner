(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomePlannerRegions = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const fail = message => { throw new Error(`Planner regions: ${message}`); };
  const resolution = (a, b) => 4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
  const positiveSpan = (a, b) => b - a > resolution(a, b);
  function rectangle(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be a rectangle.`);
    const result = {};
    for (const key of ['x', 'y', 'w', 'h']) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !Number.isFinite(descriptor.value))
        fail(`${label}.${key} must be a supplied finite number.`);
      result[key] = descriptor.value;
    }
    if (!(result.w > 0 && result.h > 0)) fail(`${label} dimensions must be positive.`);
    const right = result.x + result.w, bottom = result.y + result.h, size = result.w * result.h;
    if (![right, bottom, size].every(Number.isFinite)) fail(`${label} exceeds the finite coordinate/area range.`);
    if (!(positiveSpan(result.x, right) && positiveSpan(result.y, bottom) && size > 0))
      fail(`${label} is below the supported numerical resolution.`);
    return result;
  }
  function rectangles(values, label) {
    if (!Array.isArray(values)) fail(`${label} must be an array of rectangles.`);
    return Array.from({ length: values.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(values, index);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail(`${label} must not contain missing rectangles or accessors.`);
      return rectangle(descriptor.value, `${label}[${index}]`);
    });
  }
  const order = (a, b) => a.x - b.x || a.y - b.y || a.w - b.w || a.h - b.h;
  const frozen = value => Object.freeze(rectangle(value, 'Result'));
  function overlap(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.w, b.x + b.w), bottom = Math.min(a.y + a.h, b.y + b.h);
    return positiveSpan(x, right) && positiveSpan(y, bottom) ? frozen({ x, y, w: right - x, h: bottom - y }) : null;
  }
  function intersection(a, b) {
    return overlap(rectangle(a, 'First rectangle'), rectangle(b, 'Second rectangle'));
  }
  function subtractRectangle(base, cutters) {
    let pieces = [rectangle(base, 'Base rectangle')];
    const cuts = rectangles(cutters, 'Cutters').sort(order);
    for (const cutter of cuts) {
      const next = [];
      for (const piece of pieces) {
        const cut = overlap(piece, cutter);
        if (!cut) { next.push(piece); continue; }
        const right = piece.x + piece.w, bottom = piece.y + piece.h;
        const cutRight = cut.x + cut.w, cutBottom = cut.y + cut.h;
        if (positiveSpan(piece.y, cut.y)) next.push(frozen({ x: piece.x, y: piece.y, w: piece.w, h: cut.y - piece.y }));
        if (positiveSpan(cutBottom, bottom)) next.push(frozen({ x: piece.x, y: cutBottom, w: piece.w, h: bottom - cutBottom }));
        if (positiveSpan(piece.x, cut.x)) next.push(frozen({ x: piece.x, y: cut.y, w: cut.x - piece.x, h: cut.h }));
        if (positiveSpan(cutRight, right)) next.push(frozen({ x: cutRight, y: cut.y, w: right - cutRight, h: cut.h }));
      }
      pieces = next;
    }
    return Object.freeze(pieces.sort(order).map(frozen));
  }
  function area(values) {
    const items = rectangles(values, 'Area rectangles');
    let total = 0, compensation = 0;
    for (let i = 0; i < items.length; i++) {
      for (let j = 0; j < i; j++) if (overlap(items[i], items[j]))
        fail('Area rectangles must be non-overlapping; subtract their union first.');
      const corrected = items[i].w * items[i].h - compensation, next = total + corrected;
      if (!Number.isFinite(next)) fail('Total area exceeds the finite numerical range.');
      compensation = (next - total) - corrected;
      total = next;
    }
    return total;
  }
  function reservationBounds(carpet, module) {
    const clear = rectangle(carpet, 'Carpet'), centreline = rectangle(module, 'Module');
    const west = clear.x - centreline.x, north = clear.y - centreline.y;
    const east = centreline.x + centreline.w - (clear.x + clear.w);
    const south = centreline.y + centreline.h - (clear.y + clear.h);
    if ([west, north, east, south].some(margin => margin < 0)) fail('Module must contain the complete carpet rectangle.');
    const result = frozen({ x: centreline.x - west, y: centreline.y - north,
      w: centreline.w + west + east, h: centreline.h + north + south });
    if ((west > 0 && result.x >= centreline.x) || (north > 0 && result.y >= centreline.y) ||
        (east > 0 && result.x + result.w <= centreline.x + centreline.w) ||
        (south > 0 && result.y + result.h <= centreline.y + centreline.h))
      fail('Reservation wall allowance is below the supported numerical resolution.');
    return result;
  }
  function union(values) {
    const result = [];
    for (const item of rectangles(values, 'Union rectangles').sort(order))
      result.push(...subtractRectangle(item, result));
    return Object.freeze(result.sort(order).map(frozen));
  }
  function orthogonalOutline(value) {
    if (!Array.isArray(value) || value.length < 4 || value.length > 128)
      fail('Room outline needs 4 to 128 right-angle corners.');
    const points = value.map((point, index) => {
      if (!point || Object.keys(point).some(key => !['x', 'y'].includes(key)) ||
          !Number.isFinite(point.x) || !Number.isFinite(point.y))
        fail(`Corner ${index + 1} needs finite x/y coordinates.`);
      return { x: point.x, y: point.y };
    });
    let signed = 0;
    const segments = points.map((a, i) => {
      const b = points[(i + 1) % points.length], dx = b.x - a.x, dy = b.y - a.y;
      if ((dx === 0) === (dy === 0)) fail(`Edge ${i + 1} must have positive length and be horizontal or vertical.`);
      const c = points[(i + 2) % points.length];
      if ((dx === 0 && b.x === c.x) || (dy === 0 && b.y === c.y))
        fail('Each corner must turn a right angle; remove duplicate or collinear corners.');
      signed += a.x * b.y - b.x * a.y;
      return { a, b, vertical: dx === 0 };
    });
    for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
      if (j === i + 1 || i === 0 && j === segments.length - 1) continue;
      const a = segments[i], b = segments[j];
      if (Math.max(Math.min(a.a.x, a.b.x), Math.min(b.a.x, b.b.x)) <=
          Math.min(Math.max(a.a.x, a.b.x), Math.max(b.a.x, b.b.x)) &&
          Math.max(Math.min(a.a.y, a.b.y), Math.min(b.a.y, b.b.y)) <=
          Math.min(Math.max(a.a.y, a.b.y), Math.max(b.a.y, b.b.y)))
        fail('Room outline cannot cross or touch itself.');
    }
    if (!Number.isFinite(signed) || signed === 0) fail('Room outline must enclose positive finite area.');
    const xs = [...new Set(points.map(p => p.x))].sort((a, b) => a - b);
    const ys = [...new Set(points.map(p => p.y))].sort((a, b) => a - b);
    const regions = [];
    for (let y = 1; y < ys.length; y++) {
      const middle = (ys[y - 1] + ys[y]) / 2;
      const crossings = segments.filter(edge => edge.vertical &&
        middle > Math.min(edge.a.y, edge.b.y) && middle < Math.max(edge.a.y, edge.b.y))
        .map(edge => edge.a.x).sort((a, b) => a - b);
      if (crossings.length % 2) fail('Room outline has an unresolved interior.');
      for (let x = 0; x < crossings.length; x += 2)
        regions.push(frozen({ x: crossings[x], y: ys[y - 1], w: crossings[x + 1] - crossings[x], h: ys[y] - ys[y - 1] }));
    }
    const bounds = frozen({ x: xs[0], y: ys[0], w: xs[xs.length - 1] - xs[0], h: ys[ys.length - 1] - ys[0] });
    const actualArea = area(regions);
    if (Math.abs(actualArea - Math.abs(signed) / 2) > 1e-7 * Math.max(1, actualArea))
      fail('Room outline decomposition does not conserve area.');
    return Object.freeze({ outline: Object.freeze(points.map(Object.freeze)),
      regions: Object.freeze(regions), bounds, areaM2: actualArea, clockwise: signed > 0 });
  }
  function offsetOutline(value, distance) {
    if (!Number.isFinite(distance) || distance < 0) fail('Wall allowance must be finite and nonnegative.');
    const shape = orthogonalOutline(value), points = shape.outline, sign = shape.clockwise ? 1 : -1;
    const shifted = points.map((point, i) => {
      const previous = points[(i + points.length - 1) % points.length], next = points[(i + 1) % points.length];
      const incoming = { x: point.x - previous.x, y: point.y - previous.y };
      const outgoing = { x: next.x - point.x, y: next.y - point.y };
      const normal = vector => ({ x: sign * Math.sign(vector.y), y: -sign * Math.sign(vector.x) });
      const a = normal(incoming), b = normal(outgoing);
      return { x: point.x + distance * (a.x + b.x), y: point.y + distance * (a.y + b.y) };
    });
    const result = orthogonalOutline(shifted);
    if (shape.regions.some(region => subtractRectangle(region, result.regions).length))
      fail('The supplied wall allowance cannot surround this outline without collapsing a notch.');
    return result;
  }
  function containsRectangle(values, candidate) {
    return subtractRectangle(candidate, union(values)).length === 0;
  }
  function connectedComponents(values) {
    const pending=union(values).slice(),components=[];
    const adjacent=(a,b)=>intersection(a,b)||
      ((Math.abs(a.x+a.w-b.x)<1e-7||Math.abs(b.x+b.w-a.x)<1e-7)&&
        Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1e-7)||
      ((Math.abs(a.y+a.h-b.y)<1e-7||Math.abs(b.y+b.h-a.y)<1e-7)&&
        Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1e-7);
    while(pending.length){
      const component=[pending.shift()];
      for(let i=0;i<component.length;i++)for(let j=pending.length-1;j>=0;j--)
        if(adjacent(component[i],pending[j]))component.push(...pending.splice(j,1));
      components.push(union(component));
    }
    return components;
  }
  return Object.freeze({ intersection, subtractRectangle, area, reservationBounds,
    union, orthogonalOutline, offsetOutline, containsRectangle, connectedComponents });
});
