import './weather-result.css'

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}
function number(value: unknown, digits = 1): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: digits }) : 'Unknown'
}
function text(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : 'Unknown'
}

export function WeatherResult({ value }: { value: Record<string, unknown> }) {
  const weather = object(value.weather)
  const records = weather?.records
  const sample = Array.isArray(records) ? object(records[0]) : null
  const output = object(value.output)
  const source = object(weather?.source)
  const requested = object(weather?.requestedSite)
  const assumptions = Array.isArray(value.assumptions)
    ? value.assumptions.filter((item): item is string => typeof item === 'string') : []
  const metrics = [
    { label: 'Outdoor Temperature', value: sample?.temperatureC, unit: '°C', digits: 1 },
    { label: 'Relative Humidity', value: sample?.rhPct, unit: '%', digits: 1 },
    { label: 'Surface Pressure', value: sample?.pressurePa, unit: 'Pa', digits: 0 },
    { label: 'Estimated Air Density', value: output?.densityKgM3, unit: 'kg/m³', digits: 3 },
    { label: 'Humidity Ratio', value: output?.humidityRatioKgKgDryAir, unit: 'kg water/kg dry air', digits: 5 },
    { label: 'Vapour Pressure', value: output?.vapourPressurePa, unit: 'Pa', digits: 0 },
  ]
  return <section className="weather-result" aria-label="Fetched Weather">
    <header><h3>Fetched Weather</h3><span>Current model sample</span></header>
    {value.status !== 'ok' && <p role="alert">Weather calculation unavailable: {text(value.status)}. Review the technical response.</p>}
    {output?.humidityRatioFloorApplied === true && <p role="status">The air-property calculation applied its minimum humidity-ratio floor; this is a numerical limit, not measured moisture.</p>}
    <p className="weather-result-scope">Modelled outdoor conditions, not an on-site measurement or indoor prediction.
      Session-only; your imported weather file is unchanged.</p>
    <dl className="weather-result-metrics">{metrics.map(metric => <div key={metric.label}>
      <dt>{metric.label}</dt><dd>{number(metric.value, metric.digits)}
        {typeof metric.value === 'number' && Number.isFinite(metric.value) && <span> {metric.unit}</span>}
      </dd>
    </div>)}</dl>
    <div className="weather-result-provenance">
      <p><strong>Source:</strong> {text(source?.label)}</p>
      <p><strong>Sample time (UTC):</strong> {text(sample?.timestamp)}</p>
      <p><strong>Fetched (UTC):</strong> {text(weather?.fetchedAtUTC)}</p>
    </div>
    <details><summary>Source, location &amp; calculation notes</summary>
      <p>Requested site: {number(requested?.latitude, 5)}, {number(requested?.longitude, 5)}.
        Returned model grid: {number(weather?.latitude, 5)}, {number(weather?.longitude, 5)}.
        Model elevation: {number(source?.elevationM)} m above sea level.</p>
      <p>{text(weather?.timestampMeaning)}</p>
      <p>{text(source?.pressureMeaning)}</p>
      {assumptions.map((note, index) => <p key={index}>{note}</p>)}
      <p>{text(source?.attribution)} · {text(source?.license)}</p>
    </details>
    <details><summary>Technical response (JSON)</summary>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </details>
  </section>
}
