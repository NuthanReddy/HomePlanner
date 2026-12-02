import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DesignAreaSchedule, designAreaRows } from '../src/platform/DesignAreaSchedule'
import type { PlannerSceneSnapshot } from '../src/domain/project/types'

test('current Design accounting includes exact passage and living extension once across floors', () => {
  const scenes: PlannerSceneSnapshot[] = [
    { floorId: 'ground', revision: 1, metrics: { roomCarpetM2: 75, residualCarpetM2: 25,
      passageCarpetM2: 10, livingExtensionCarpetM2: 15 } },
    { floorId: 'upper', revision: 1, metrics: { roomCarpetM2: 50 } },
  ]
  const before = structuredClone(scenes)
  assert.deepEqual(designAreaRows(scenes), [
    { floorId: 'ground', total: 75, rooms: 50, passage: 10, living: 15 },
    { floorId: 'upper', total: 50, rooms: 50, passage: 0, living: 0 },
  ])
  assert.deepEqual(scenes, before)
})

test('invalid or unknown area inventories fail explicitly instead of becoming zero', () => {
  for (const metrics of [null, {}, { roomCarpetM2: null }, { roomCarpetM2: -1 },
    { roomCarpetM2: 10, residualCarpetM2: 11 }, { roomCarpetM2: 20, residualCarpetM2: 10,
      passageCarpetM2: 5, livingExtensionCarpetM2: 6 }]) {
    assert.throws(() => designAreaRows([{ floorId: 'ground', revision: 1, metrics }]), /area|accounting/)
  }
  const html = renderToStaticMarkup(createElement(DesignAreaSchedule, {}))
  assert.match(html, /No room areas have been assumed/)
  assert.match(html, /do not replace the separate site-based cost or plot-split estimates/)
})
