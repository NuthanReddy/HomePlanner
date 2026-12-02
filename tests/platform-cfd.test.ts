import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { ApiError } from '../src/platform/api.ts'
import { createNativeCfdTransport, type NativeCfdContext } from '../src/platform/cfd-api.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })
const account: NativeCfdContext = {
  projectId: '11111111-1111-4111-8111-111111111111',
  designVersion: 3, csrf: 'synthetic-csrf', blocked: false,
}
const input = { version: 1, profile: 'single-room-cht-v1', source: {
  projectId: 'imported-design', revision: 8, inputFingerprint: '{"canonical":"opaque"}',
}, geometry: { coordinateSpace: 'site-local' }, scenario: {} }
const binding = (context = account) => ({
  version: 1, project_id: context.projectId, design_version: context.designVersion, scope: 'design-working-copy',
})
const prepared = (hash = 'a'.repeat(64), context = account) => ({
  status: 'prepared', manifest: { profile: 'single-room-cht-v1', caseHash: hash, ...input, source: input.source },
  native_context: binding(context),
})
const packageResponse = (headers: Record<string, string> = {}, hash = 'a'.repeat(64)) =>
  new Response(new Uint8Array([80, 75, 3, 4]), { headers: {
    'content-type': 'application/zip', 'x-homeplanner-project-id': account.projectId,
    'x-homeplanner-design-version': '3', 'x-homeplanner-cfd-scope': 'design-working-copy',
    'x-homeplanner-cfd-case-hash': hash, ...headers,
  } })

test('explicit native transport uses project-scoped routes, cookies, CSRF and unmodified working-copy source', async () => {
  const requests: string[] = []
  const before = JSON.stringify(input)
  const transport = createNativeCfdTransport(() => account)
  globalThis.fetch = async (url, init) => {
    requests.push(String(url))
    assert.equal(init?.credentials, 'same-origin'); assert.equal(init?.cache, 'no-store')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('x-csrf-token'), account.csrf)
    assert.deepEqual(JSON.parse(String(init?.body)), {
      expected_design_version: 3, scope: 'design-working-copy', case: input,
    })
    return String(url).endsWith('/prepare') ? Response.json(prepared()) : packageResponse()
  }
  assert.equal(requests.length, 0)
  assert.equal(transport.initialExecution.available, false)
  const response = await transport.request('prepare', input)
  assert.deepEqual(response, prepared())
  const blob = await transport.request('package', input, true)
  assert.ok(blob instanceof Blob)
  assert.equal(blob.type, 'application/zip')
  assert.deepEqual(requests, [
    `/api/v1/projects/${account.projectId}/cfd/prepare`,
    `/api/v1/projects/${account.projectId}/cfd/package`,
  ])
  assert.equal(JSON.stringify(input), before)
})

test('availability checks are authenticated reads, never runtime probes or solver jobs', async () => {
  let calls = 0
  const transport = createNativeCfdTransport(() => account)
  globalThis.fetch = async (url, init) => {
    calls++
    assert.equal(url, `/api/v1/projects/${account.projectId}/cfd/capabilities`)
    assert.equal(init?.method, 'GET'); assert.equal(init?.body, undefined)
    return Response.json({ casePreparation: true, execution: {
      available: false, status: 'unavailable', message: 'No account-owned jobs are implemented.',
    }, native_context: binding() })
  }
  await transport.request('runtime', {})
  for (const path of ['jobs', 'jobs/id/cancel', '../project', 'capabilities']) {
    await assert.rejects(transport.request(path, input), /account ownership/)
  }
  assert.equal(calls, 1)
  globalThis.fetch = async () => Response.json({ casePreparation: true,
    execution: { available: true, message: 'Incorrectly enabled' }, native_context: binding() })
  await assert.rejects(transport.request('runtime', {}), /must not enable/)
})

test('unknown, busy, invalid or changed account/Design contexts fail before requests and do not erase inputs', async () => {
  let source: NativeCfdContext | null = null
  const transport = createNativeCfdTransport(() => source)
  globalThis.fetch = async () => { throw new Error('Unexpected request') }
  await assert.rejects(transport.request('prepare', input), /status is not ready/)
  source = { ...account, blocked: true }
  await assert.rejects(transport.request('prepare', input), /status is not ready/)
  source = { ...account, designVersion: null }
  await assert.rejects(transport.request('prepare', input), /status is not ready/)
  source = { ...account, projectId: '../escape' }
  await assert.rejects(transport.request('prepare', input), /context is invalid/)
  source = { ...account, designVersion: NaN }
  await assert.rejects(transport.request('prepare', input), /context is invalid/)
  source = account
  const key = transport.getContextKey()
  source = { ...account, designVersion: 4 }
  assert.notEqual(transport.getContextKey(), key)
})

test('native API and HTML routing failures are errors rather than JSON or ZIP evidence', async () => {
  const transport = createNativeCfdTransport(() => account)
  for (const status of [401, 403, 409, 413, 429, 503]) {
    globalThis.fetch = async () => Response.json({ detail: 'Explicit native failure' }, { status })
    await assert.rejects(transport.request('prepare', input), (error: unknown) =>
      error instanceof ApiError && error.status === status && error.message === 'Explicit native failure')
  }
  globalThis.fetch = async () => new Response('<html>native fallback</html>', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(transport.request('prepare', input), /unexpected content type/)
  globalThis.fetch = async () => new Response('bad', { status: 500, headers: { 'content-type': 'text/plain' } })
  await assert.rejects(transport.request('prepare', input), /failed \(500\)/)
})

test('wrong project/version/scope responses and late responses cannot publish a prepared case', async () => {
  let source: NativeCfdContext | null = account
  const transport = createNativeCfdTransport(() => source)
  for (const change of [
    { project_id: '22222222-2222-4222-8222-222222222222' },
    { design_version: 4 }, { design_version: '3' }, { scope: 'saved-design' }, { version: 2 },
  ]) {
    globalThis.fetch = async () => Response.json({ ...prepared(), native_context: { ...binding(), ...change } })
    await assert.rejects(transport.request('prepare', input), /account project or saved Design version changed/)
  }
  globalThis.fetch = async () => {
    source = { ...account, designVersion: 4 }
    return Response.json(prepared())
  }
  await assert.rejects(transport.request('prepare', input), /obsolete case/)
  source = account
  globalThis.fetch = async () => {
    const response = Response.json(prepared())
    response.json = async () => { source = null; return prepared() }
    return response
  }
  await assert.rejects(transport.request('prepare', input), /obsolete case/)
})

test('packages must match prior preparation, account headers, scope and case hash', async () => {
  const transport = createNativeCfdTransport(() => account)
  let calls = 0
  globalThis.fetch = async () => { calls++; return Response.json(prepared()) }
  await assert.rejects(transport.request('package', input, true), /Prepare this exact/)
  assert.equal(calls, 0)
  await transport.request('prepare', input)
  await assert.rejects(transport.request('package', { ...input, version: 2 }, true), /Prepare this exact/)
  for (const headers of [
    { 'x-homeplanner-project-id': 'different' }, { 'x-homeplanner-design-version': '4' },
    { 'x-homeplanner-cfd-scope': 'saved' }, { 'x-homeplanner-cfd-case-hash': 'b'.repeat(64) },
  ]) {
    globalThis.fetch = async () => packageResponse(headers)
    await assert.rejects(transport.request('package', input, true), /different account/)
  }
  globalThis.fetch = async () => new Response('<html>not a ZIP</html>', { headers: { 'content-type': 'text/html' } })
  await assert.rejects(transport.request('package', input, true), /unexpected content type/)
})

test('a late older preparation cannot replace the newer download binding', async () => {
  const transport = createNativeCfdTransport(() => account)
  let resolveOld: (response: Response) => void = () => { throw new Error('Request was not started') }
  globalThis.fetch = async () => new Promise<Response>(resolve => { resolveOld = resolve })
  const old = transport.request('prepare', input)
  const newer = { ...input, scenario: { explicit: 'newer fixture' } }
  globalThis.fetch = async () => Response.json(prepared('b'.repeat(64)))
  await transport.request('prepare', newer)
  resolveOld(Response.json(prepared()))
  await assert.rejects(old, /newer case preparation/)
  globalThis.fetch = async () => packageResponse({}, 'b'.repeat(64))
  assert.ok(await transport.request('package', newer, true) instanceof Blob)
})

test('the transport enforces the existing case-size budget without truncating canonical fingerprints', async () => {
  const transport = createNativeCfdTransport(() => account)
  const large = { ...input, source: { ...input.source, inputFingerprint: 'x'.repeat(200000) } }
  let calls = 0
  globalThis.fetch = async (_url, init) => {
    calls++
    assert.equal(JSON.parse(String(init?.body)).case.source.inputFingerprint, large.source.inputFingerprint)
    return Response.json(prepared())
  }
  await transport.request('prepare', large)
  await assert.rejects(transport.request('prepare', { ...large, oversized: 'x'.repeat(262144) }), /256 KiB/)
  assert.equal(calls, 1)
})
