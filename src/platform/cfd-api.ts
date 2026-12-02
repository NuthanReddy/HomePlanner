import { ApiError } from './api'

export type NativeCfdContext = Readonly<{
  projectId: string
  designVersion: number | null
  csrf: string
  blocked: boolean
}>
export interface CfdTransport {
  request(path: string, body?: unknown, blob?: boolean): Promise<unknown>
  getContextKey(): string
  readonly checkLabel: string
  readonly initialExecution: Readonly<{ available: false; status: string; message: string }>
}

const SCOPE = 'design-working-copy'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HASH = /^[0-9a-f]{64}$/
const CASE_BYTES = 262144
const unavailable = 'Native CFD can prepare and download cases. Runtime checks and solver jobs are not connected to account ownership; no engine will be started.'
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid native CFD response.')
  return value as Record<string, unknown>
}
const contextKey = (value: NativeCfdContext | null) =>
  JSON.stringify(value && [value.projectId, value.designVersion, value.blocked, value.csrf])

function binding(value: unknown, context: NativeCfdContext) {
  const data = object(value)
  if (data.version !== 1 || data.project_id !== context.projectId || data.scope !== SCOPE
    || data.design_version !== context.designVersion) {
    throw new ApiError(409, 'The account project or saved Design version changed. Review it before preparing again; current inputs are retained.')
  }
}

async function errorResponse(response: Response): Promise<ApiError> {
  let message = `Native CFD request failed (${response.status}).`
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json') {
    const data: unknown = await response.json().catch(() => null)
    if (data && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string') message = data.detail
  }
  return new ApiError(response.status, message)
}

export function createNativeCfdTransport(getContext: () => NativeCfdContext | null): CfdTransport {
  let prepared: { key: string; input: string; hash: string } | null = null
  let preparation = 0
  function capture() {
    const source = getContext()
    if (!source || source.blocked || source.designVersion === null) {
      throw new Error('Saved Design status is not ready. Finish or review the account Design load/save before preparing CFD; input drafts are retained.')
    }
    if (!UUID.test(source.projectId) || !Number.isSafeInteger(source.designVersion) || source.designVersion < 0
      || source.designVersion > 2147483647 || !source.csrf) throw new Error('Native CFD account context is invalid.')
    return { context: { ...source }, key: contextKey(source) }
  }
  function current(key: string) {
    if (contextKey(getContext()) !== key) throw new Error('Account or saved Design context changed during the request. The obsolete case was not published.')
  }
  return {
    checkLabel: 'Check CFD availability',
    initialExecution: { available: false, status: 'unavailable', message: unavailable },
    getContextKey: () => contextKey(getContext()),
    async request(path, body, asBlob = false) {
      if (!['runtime', 'prepare', 'package'].includes(path) || asBlob !== (path === 'package')) {
        throw new Error(unavailable)
      }
      const captured = capture(), endpoint = path === 'runtime' ? 'capabilities' : path
      const input = path === 'runtime' ? '' : JSON.stringify(body)
      if (path !== 'runtime' && (!input || new TextEncoder().encode(input).length > CASE_BYTES)) {
        throw new Error('The captured CFD case exceeds its 256 KiB budget or is missing.')
      }
      if (path === 'package' && (!prepared || prepared.key !== captured.key || prepared.input !== input)) {
        throw new Error('Prepare this exact working-copy case before requesting its native package.')
      }
      const generation = path === 'prepare' ? ++preparation : preparation
      if (path === 'prepare') prepared = null
      const response = await fetch(`/api/v1/projects/${encodeURIComponent(captured.context.projectId)}/cfd/${endpoint}`, {
        method: path === 'runtime' ? 'GET' : 'POST',
        credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { Accept: asBlob ? 'application/zip' : 'application/json',
          ...(path === 'runtime' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-Token': captured.context.csrf }) },
        ...(path === 'runtime' ? {} : { body: JSON.stringify({
          expected_design_version: captured.context.designVersion, scope: SCOPE, case: body,
        }) }),
      })
      current(captured.key)
      if (!response.ok) throw await errorResponse(response)
      const mediaType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (mediaType !== (asBlob ? 'application/zip' : 'application/json'))
        throw new Error('Native CFD returned an unexpected content type, not a prepared case or ZIP. Check API routing.')
      if (asBlob) {
        if (response.headers.get('x-homeplanner-project-id') !== captured.context.projectId
          || response.headers.get('x-homeplanner-design-version') !== String(captured.context.designVersion)
          || response.headers.get('x-homeplanner-cfd-scope') !== SCOPE
          || response.headers.get('x-homeplanner-cfd-case-hash') !== prepared?.hash)
          throw new Error('The package belongs to a different account, Design version or prepared case.')
        const blob = await response.blob()
        current(captured.key)
        return blob
      }
      const data = object(await response.json())
      current(captured.key)
      binding(data.native_context, captured.context)
      if (path === 'runtime') {
        const execution = object(data.execution)
        if (data.casePreparation !== true || execution.available !== false || typeof execution.message !== 'string')
          throw new Error('Native CFD availability must not enable an unowned engine job.')
      } else {
        if (generation !== preparation) throw new Error('A newer case preparation superseded this response.')
        const manifest = object(data.manifest)
        if (data.status !== 'prepared' || manifest.profile !== 'single-room-cht-v1'
          || typeof manifest.caseHash !== 'string' || !HASH.test(manifest.caseHash))
          throw new Error('Native CFD returned an invalid prepared-case response.')
        prepared = { key: captured.key, input, hash: manifest.caseHash }
      }
      return data
    },
  }
}
