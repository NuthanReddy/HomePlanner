import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_PLAN_BOUNDS, measurePlanBounds, planViewBox } from '../src/platform/design-viewport'

test('measurePlanBounds ignores hidden zero-sized SVG instead of corrupting viewBox with rotated text', () => {
  const hiddenSvg = {
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    querySelectorAll: () => [],
  } as unknown as SVGSVGElement
  assert.equal(measurePlanBounds(hiddenSvg), null)
})

test('Fit retains measured bounds including negative-origin projections', () => {
  const bounds = { x: -20, y: 40, width: 300, height: 460 }
  assert.equal(planViewBox(bounds, 1, { x: 0, y: 0 }), '-20 40 300 460')
  assert.deepEqual(bounds, { x: -20, y: 40, width: 300, height: 460 })
})

test('Zoom is centered in actual geometry rather than the fixed renderer background', () => {
  assert.equal(planViewBox({ x: 200, y: 100, width: 400, height: 300 }, 2, { x: 0, y: 0 }), '300 175 200 150')
})

test('Camera offset translates the view without altering its bounds', () => {
  assert.equal(planViewBox(DEFAULT_PLAN_BOUNDS, .5, { x: 24, y: -12 }), '-376 -292 1600 1120')
  assert.deepEqual(DEFAULT_PLAN_BOUNDS, { x: 0, y: 0, width: 800, height: 560 })
})
