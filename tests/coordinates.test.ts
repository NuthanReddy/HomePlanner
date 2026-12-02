import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCoordinate, splitCoordinatePair } from '../src/platform/coordinates'

test('DMS sample converts with full precision and correct hemispheres', () => {
  assert(Math.abs(parseCoordinate('17°20\'33.8"N', 'latitude')! - 17.342722222222222) < 1e-12)
  assert(Math.abs(parseCoordinate('78°38\'11.1"E', 'longitude')! - 78.63641666666666) < 1e-12)
  assert.equal(parseCoordinate('17°20′33.8″S', 'latitude'), -parseCoordinate('17°20\'33.8"N', 'latitude')!)
  assert.equal(parseCoordinate('78°38\'11.1"w', 'longitude'), -parseCoordinate('78°38\'11.1"E', 'longitude')!)
})
test('decimal values, unknowns and exact pole/antimeridian boundaries retain semantics', () => {
  assert.equal(parseCoordinate(' ', 'latitude'), null)
  assert.equal(parseCoordinate(' -17.25 ', 'latitude'), -17.25)
  assert.equal(parseCoordinate('+78.5', 'longitude'), 78.5)
  assert.equal(parseCoordinate('90°0\'0"N', 'latitude'), 90)
  assert.equal(parseCoordinate('180°0\'0"W', 'longitude'), -180)
})
test('malformed ranges and axis/sign conflicts explicitly refuse without a default', () => {
  for (const value of ['NaN', 'Infinity', '17junk', '0x11', '-17°20\'33"N', '17°60\'0"N',
    '17°20\'60"N', '90°0\'0.1"N', '17.5°20\'0"N', '17°20.5\'0"N', '17°20\'33"E']) {
    assert.throws(() => parseCoordinate(value, 'latitude'))
  }
  assert.throws(() => parseCoordinate('180.0001', 'longitude'))
  assert.throws(() => parseCoordinate('78°38\'11.1"N', 'longitude'), /E or W/)
})
test('paired paste separates validated drafts without applying or rounding them', () => {
  const pair = { latitude: '17°20\'33.8"N', longitude: '78°38\'11.1"E' }
  assert.deepEqual(splitCoordinatePair(`${pair.latitude} ${pair.longitude}`), pair)
  assert.deepEqual(splitCoordinatePair(` ${pair.latitude}, ${pair.longitude} `), pair)
  assert.equal(splitCoordinatePair(pair.latitude), null)
  assert.throws(() => splitCoordinatePair('17°60\'0"N 78°38\'11.1"E'), /below 60/)
})
