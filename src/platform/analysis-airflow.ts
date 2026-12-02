import { request } from './api'
import type { PlannerApi } from '../domain/project/planner-api'
import type { WorkspaceRecord } from './native-api'

export interface AirflowContext { record: WorkspaceRecord; csrf: string; blocked: boolean }
export interface AirflowWeatherRecord {
  temperatureC: number; rhPct: number; pressurePa: number
  timestamp: string; weatherId: string | null; label: string
}
export interface AirflowWeatherEstimate {
  densityKgM3: number
  densitySource: string
  weather?: Record<string, unknown>
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid airflow weather response. Previous inputs were kept.')
  return value as Record<string, unknown>
}
export function airflowContextKey(context: AirflowContext | null | undefined): string {
  return JSON.stringify(context ? { id: context.record.project_id, version: context.record.version,
    site: context.record.document.site, blocked: context.blocked } : null)
}
export function createAirflowWeatherTransport(planner: PlannerApi, getContext: () => AirflowContext | null | undefined) {
  return async (mode: 'current' | 'saved', sample?: AirflowWeatherRecord): Promise<AirflowWeatherEstimate> => {
    const context = getContext()
    if (!context || context.blocked) throw new Error('Apply or resolve pending Site edits before estimating airflow. Existing scenario inputs were kept.')
    const { record, csrf } = context, key = airflowContextKey(context)
    let result: Record<string, unknown>
    if (mode === 'current') {
      const site = record.document.site, shared = planner.getProject().site
      if (site.weather_source !== 'location' || site.latitude === null || site.longitude === null)
        throw new Error('Select location-based weather and apply valid Site coordinates before fetching.')
      if (shared.latitude !== site.latitude || shared.longitude !== site.longitude)
        throw new Error('Applied account Site and current Design Site differ. Review/apply Site; no coordinates were overwritten.')
      const data = object(await request(`/projects/${encodeURIComponent(record.project_id)}/workspace/airflow/weather`, 'POST',
        { inputs: { expected_version: record.version, acknowledgeOpenMeteo: true } }, csrf))
      if (data.project_id !== record.project_id || data.version !== record.version || data.scope !== 'weather-inputs-not-indoor-airflow')
        throw new Error('Airflow weather belongs to an older project or Site version. Previous inputs were kept.')
      result = object(data.result)
      const weather = object(result.weather), requested = object(weather.requestedSite)
      if (requested.latitude !== site.latitude || requested.longitude !== site.longitude || weather.kind !== 'current-model')
        throw new Error('Returned weather does not match the explicitly requested Site.')
      if (!Array.isArray(weather.records) || weather.records.length !== 1)
        throw new Error('Current weather must contain one model sample, not a historical series.')
      const sample = object(weather.records[0]), densityInputs = object(result.inputs), provenance = object(densityInputs.source)
      if (!['temperatureC', 'rhPct', 'pressurePa'].every(key => densityInputs[key] === sample[key]) ||
          provenance.recordTimestamp !== sample.timestamp || provenance.weatherId !== weather.id)
        throw new Error('Density was not calculated from the returned current weather sample.')
    } else if (mode === 'saved' && sample) {
      const inputs = { temperatureC: sample.temperatureC, rhPct: sample.rhPct, pressurePa: sample.pressurePa,
        source: { kind: 'weather-record', label: sample.label, ...(sample.weatherId ? { weatherId: sample.weatherId } : {}),
          recordTimestamp: sample.timestamp, timeBasis: 'Latest complete saved record; historical or supplied, not current weather.' } }
      const data = object(await request(`/projects/${encodeURIComponent(record.project_id)}/analysis/air-density`, 'POST', { inputs }, csrf))
      if (data.project_id !== record.project_id || data.scope !== 'supplied-input-utility-not-plan-study')
        throw new Error('Supplied-weather density belongs to a different account project.')
      result = object(data.result)
      const actual = object(result.inputs), source = object(actual.source)
      if (actual.temperatureC !== inputs.temperatureC || actual.rhPct !== inputs.rhPct || actual.pressurePa !== inputs.pressurePa ||
          source.weatherId !== inputs.source.weatherId || source.recordTimestamp !== sample.timestamp)
        throw new Error('Density inputs do not match the selected saved weather record.')
    } else throw new Error('Choose current or complete saved weather; no atmospheric values were invented.')
    if (key !== airflowContextKey(getContext())) throw new Error('Site or applied version changed during weather calculation. Previous inputs were kept.')
    const output = object(result.output), engine = object(result.engine), inputs = object(result.inputs)
    if (result.status !== 'ok' || result.kind !== 'air-density' || engine.name !== 'PsychroLib' ||
        typeof engine.version !== 'string' || typeof output.densityKgM3 !== 'number' ||
        !Number.isFinite(output.densityKgM3) || output.densityKgM3 <= 0)
      throw new Error('Local PsychroLib did not return a valid sourced density. Previous inputs were kept.')
    return { densityKgM3: output.densityKgM3, weather: mode === 'current' ? object(result.weather) : undefined,
      densitySource: `PsychroLib ${engine.version}: ${inputs.temperatureC} C, ${inputs.rhPct}% RH, ${inputs.pressurePa} Pa absolute; ${object(inputs.source).recordTimestamp}. Model/supplied weather, not measured indoor density.` }
  }
}
