export type CoordinateAxis = 'latitude' | 'longitude'

export function parseCoordinate(value: string, axis: CoordinateAxis): number | null {
  const text = value.trim()
  if (!text) return null
  const label = axis === 'latitude' ? 'Latitude' : 'Longitude'
  const limit = axis === 'latitude' ? 90 : 180
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
  let result: number
  if (decimal.test(text)) {
    result = Number(text)
  } else {
    const parts = /^(\d+(?:\.\d+)?)\s*[°º]\s*(\d+(?:\.\d+)?)\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]\s*([NSEW])$/i.exec(text)
    if (!parts) throw new Error(`${label}: enter decimal degrees or degrees/minutes/seconds with a hemisphere, such as ${axis === 'latitude' ? '17°20\'33.8"N' : '78°38\'11.1"E'}.`)
    const degrees = Number(parts[1]), minutes = Number(parts[2]), seconds = Number(parts[3])
    const hemisphere = parts[4].toUpperCase()
    if (!(axis === 'latitude' ? ['N', 'S'] : ['E', 'W']).includes(hemisphere)) {
      throw new Error(`${label}: use ${axis === 'latitude' ? 'N or S' : 'E or W'} for the hemisphere.`)
    }
    if (!Number.isInteger(degrees) || !Number.isInteger(minutes) || minutes >= 60 || seconds >= 60) {
      throw new Error(`${label}: degrees and minutes must be whole numbers; minutes and seconds must be below 60.`)
    }
    result = (degrees + minutes / 60 + seconds / 3600) * (['S', 'W'].includes(hemisphere) ? -1 : 1)
  }
  if (!Number.isFinite(result) || Math.abs(result) > limit) {
    throw new Error(`${label} must be between ${-limit} and ${limit} degrees.`)
  }
  return result
}

export function splitCoordinatePair(value: string): { latitude: string; longitude: string } | null {
  const pair = /^\s*(.+?[NS])\s*[,;]?\s+(.+?[EW])\s*$/i.exec(value)
  if (!pair) return null
  parseCoordinate(pair[1], 'latitude')
  parseCoordinate(pair[2], 'longitude')
  return { latitude: pair[1].trim(), longitude: pair[2].trim() }
}
