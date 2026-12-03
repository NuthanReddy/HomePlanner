export interface PlanBounds { x: number; y: number; width: number; height: number }
export interface ViewportOffset { x: number; y: number }
export const DEFAULT_PLAN_BOUNDS: PlanBounds = { x: 0, y: 0, width: 800, height: 560 }

export function decoratePlanLibrary(library: Element): void {
  const componentIcons: Record<string, string> = {
    door: 'M5 21V3h14v18 M5 3l10 4v14 M12 12h1',
    window: 'M3 5h18v14H3Z M12 5v14 M3 12h18',
    bed: 'M3 10h18v10H3Z M5 10V5h14v5 M3 20v3 M21 20v3 M5 13h5 M14 13h5',
    cupboard: 'M4 3h16v18H4Z M12 3v18 M9 10v3 M15 10v3',
    sofa: 'M5 12V6h14v6 M3 10h3v6h12v-6h3v10H3Z M5 20v2 M19 20v2',
    'dining-table': 'M5 6h14v12H5Z M9 2h6v2 M9 20h6v2 M1 9v6h2 M21 9v6h2',
    'study-table': 'M3 10h18v4H3Z M5 14v7 M19 14v7 M8 3h8v7H8Z',
    chair: 'M7 3h10v11H7Z M5 14h14v4H5Z M7 18v4 M17 18v4',
    'kitchen-counter': 'M3 6h18v15H3Z M3 11h18 M12 11v10 M6 8h3 M15 8h3',
    'wall-opening': 'M3 3h6v18H3Z M15 3h6v18h-6Z M9 12h6',
  }
  for (const button of library.querySelectorAll<HTMLButtonElement>('.library-add, .component-item')) {
    if (button.querySelector('[data-plan-tool-icon], [data-component-icon]')) continue
    const component = button.dataset.component
    const source = button.dataset.roomSource ?? ''
    const path = component && componentIcons[component] ? componentIcons[component]
        : source === 'bedCount' ? componentIcons.bed
          : source === 'bathCount' ? 'M3 12h18v5a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z M5 12V5a2 2 0 0 1 4 0 M6 21v2 M18 21v2'
            : source === 'stairCount' ? 'M3 21h4v-5h5v-5h5V6h4 M3 3h18v18'
              : 'M3 3h18v18H3Z M3 12h9V3 M12 12v9'
    const icon = library.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    icon.setAttribute('data-plan-tool-icon', '')
    const shape = library.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path')
    shape.setAttribute('d', path)
    icon.append(shape)
    button.prepend(icon)
  }
}

export function planViewBox(bounds: PlanBounds, zoom: number, offset: ViewportOffset): string {
  const width = bounds.width / zoom
  const height = bounds.height / zoom
  return `${bounds.x + (bounds.width - width) / 2 + offset.x} ${bounds.y + (bounds.height - height) / 2 + offset.y} ${width} ${height}`
}

// Measure the incumbent renderer's floor/projection rectangles, not the fixed
// 800x560 background, compass, footer, furniture or transient gesture previews.
export function measurePlanBounds(svg: SVGSVGElement): PlanBounds | null {
  const viewport = svg.getBoundingClientRect?.()
  if (viewport && (viewport.width <= 0 || viewport.height <= 0)) return null
  const shapes = [...svg.querySelectorAll<SVGGraphicsElement>(':scope > rect:not(:first-child), :scope > text')]
    .filter(node => node.tagName === 'rect'
      ? !node.classList.contains('room-move-preview')
      : node.textContent?.includes('FRONT / ROAD'))
  if (!shapes.length) return null
  const points = shapes.flatMap(node => {
    const box = node.getBBox()
    if (box.width <= 0 && box.height <= 0) return []
    const matrix = node.transform.baseVal.consolidate()?.matrix
    return [
      new DOMPoint(box.x, box.y), new DOMPoint(box.x + box.width, box.y),
      new DOMPoint(box.x, box.y + box.height), new DOMPoint(box.x + box.width, box.y + box.height),
    ].map(point => matrix ? point.matrixTransform(matrix) : point)
  })
  if (!points.length) return null
  const left = Math.min(...points.map(point => point.x))
  const top = Math.min(...points.map(point => point.y))
  const right = Math.max(...points.map(point => point.x))
  const bottom = Math.max(...points.map(point => point.y))
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return null
  const padding = 16
  return { x: left - padding, y: top - padding, width: right - left + padding * 2, height: bottom - top + padding * 2 }
}

export function markPlanSelection(svg: SVGSVGElement, scene: PlannerSceneSnapshot | null, selection: PlannerSelection): void {
  let sourceId: string | undefined
  if (scene && selection) {
    for (const collection of ['rooms', 'furniture', 'openings']) {
      const entities = scene[collection]
      if (!Array.isArray(entities)) continue
      const entity = entities.find(item => item !== null && typeof item === 'object' && !Array.isArray(item) && item.id === selection.id)
      if (entity && typeof entity === 'object' && !Array.isArray(entity) && typeof entity.sourceId === 'string')
        sourceId = entity.sourceId
    }
  }
  for (const node of svg.querySelectorAll<SVGElement>('g[data-room-id], [data-planner-id]')) {
    if (selection && (node.dataset.plannerId === selection.id || sourceId && node.dataset.roomId === sourceId))
      node.dataset.editorSelected = 'true'
    else delete node.dataset.editorSelected
  }
}
import type { PlannerSceneSnapshot, PlannerSelection } from '../domain/project/types'
