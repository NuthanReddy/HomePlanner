import type { PlannerApi } from '../domain/project/planner-api'
import type { NativeDesignSiteSource } from './design-site-adapter'
import type { AIPlanOwner } from './ai-plans'

export type DesignDocument = Record<string, unknown>
export interface DesignMount {
  planner: PlannerApi
  getContext(): unknown
  render(): void
  applySite(source: NativeDesignSiteSource): void
  destroy(): void
}
interface ClassicRuntime {
  Editor: { init(planner: PlannerApi, document: Document, model: unknown): {
    destroy(): void; getPendingDrafts(): readonly unknown[]
    getActionState(): { canDelete: boolean; canEdit: boolean }
    requestEditSelection(options?: { section?: 'properties' | 'wall-span' }): unknown
    requestAddOpening(kind: 'door' | 'window'): unknown
    requestChooseFloor(): unknown
    requestDeleteSelection(): unknown
  } }
  Model: { parseProject(text: string): DesignDocument }
  Design: {
    mount(svg: SVGSVGElement, controls: HTMLElement, project: DesignDocument | null, dependencies: Record<string, unknown>): DesignMount
    getAIPlans(planner: PlannerApi): AIPlanOwner | null
  }
  Three: { mount(host: HTMLElement, planner: PlannerApi, model: unknown, options?: Record<string, unknown>): { destroy(): void } }
  Bridge: unknown
  Generator: unknown
  RoomInputs: { releaseBindings(document: Document): boolean }
  Controls: { settings: string; palette: string }
  Regions: unknown
  Layout: unknown
}
type Globals = Window & {
  HomePlannerModel: ClassicRuntime['Model']
  HomePlannerDesignRuntime: ClassicRuntime['Design']
  HomePlanner3D: ClassicRuntime['Three']
  HomePlannerBridge: unknown
  HomePlannerRegions: unknown
  HomePlannerLayoutRuntime: unknown
  HomePlannerEditor: ClassicRuntime['Editor']
  HomePlannerLayoutGenerator: unknown
  HomePlannerRoomInputs: ClassicRuntime['RoomInputs']
  HomePlannerDesignControls: ClassicRuntime['Controls']
}
let loading: Promise<ClassicRuntime> | undefined
const base = new URL(`${import.meta.env.BASE_URL}classic/`, window.document.baseURI)
const scripts = [
  ['planner-features', 'HomePlannerFeatures', ['validate']],
  ['planner-drafts', 'HomePlannerDrafts', ['hasPending', 'token']],
  ['planner-regions', 'HomePlannerRegions', ['area', 'subtractRectangle']],
  ['planner-corridors', 'HomePlannerCorridors', ['connection', 'candidates']],
  ['planner-model', 'HomePlannerModel', ['parseProject', 'validateProject', 'buildScene']],
  ['planner-projection', 'HomePlannerProjection', ['build', 'snapshot']],
  ['planner-room-inputs', 'HomePlannerRoomInputs', ['connect', 'releaseBindings']],
  ['planner-bridge', 'HomePlannerBridge', ['createController']],
  ['planner-layout-generator', 'HomePlannerLayoutGenerator', ['create']],
  ['planner-layout-runtime', 'HomePlannerLayoutRuntime', ['mount']],
  ['planner-component-icons', 'HomePlannerComponentIcons', ['appendIcon']],
  ['planner-design-controls', 'HomePlannerDesignControls', []],
  ['planner-design-runtime', 'HomePlannerDesignRuntime', ['mount']],
  ['planner-editor', 'HomePlannerEditor', ['init']],
  ['planner-3d', 'HomePlanner3D', ['mount']],
] as const

function registered(global: string, methods: readonly string[]): boolean {
  const api: unknown = Reflect.get(window, global)
  if (!api || typeof api !== 'object') return false
  if (global === 'HomePlannerDesignControls')
    return typeof Reflect.get(api, 'settings') === 'string' && typeof Reflect.get(api, 'palette') === 'string'
  return methods.every(method => typeof Reflect.get(api, method) === 'function')
}

export function loadDesignRuntime(): Promise<ClassicRuntime> {
  if (loading) return loading
  loading = (async () => {
    if (!document.getElementById('native-design-importmap')) {
      const map = document.createElement('script')
      map.id = 'native-design-importmap'; map.type = 'importmap'
      map.textContent = JSON.stringify({ imports: { three: new URL('vendor/three/three.module.min.js', base).href } })
      document.head.append(map)
    }
    if (!document.getElementById('native-design-three-style')) {
      const style = document.createElement('link')
      style.id = 'native-design-three-style'; style.rel = 'stylesheet'
      style.href = new URL('planner-3d.css', base).href; document.head.append(style)
      const editorStyle = window.document.createElement('link')
      editorStyle.rel = 'stylesheet'; editorStyle.href = new URL('planner-editor.css', base).href
      window.document.head.append(editorStyle)
    }
    for (const [name, global, methods] of scripts) {
      // Keep registered dependencies (especially the draft registry) on retry.
      if (registered(global, methods)) continue
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        const asset = new URL(`${name}.js`, base)
        if (name === 'planner-design-runtime') asset.searchParams.set('v', 'ai-circulation-6')
        script.src = asset.href
        script.setAttribute('data-homeplanner-manual', '')
        script.onload = () => {
          if (registered(global, methods)) resolve()
          else {
            script.remove()
            reject(new Error(`Local editor asset ${name}.js did not register its required API. Current Design was kept. Retry after restoring the local asset.`))
          }
        }
        script.onerror = () => {
          script.remove()
          reject(new Error(`Local editor asset ${name}.js could not load. Current Design was kept. Retry after restoring the local asset.`))
        }
        document.head.append(script)
      })
    }
    const globals = window as unknown as Globals
    return { Generator: globals.HomePlannerLayoutGenerator, RoomInputs: globals.HomePlannerRoomInputs,
      Controls: globals.HomePlannerDesignControls, Editor: globals.HomePlannerEditor, Model: globals.HomePlannerModel, Design: globals.HomePlannerDesignRuntime,
      Three: globals.HomePlanner3D, Bridge: globals.HomePlannerBridge,
      Regions: globals.HomePlannerRegions, Layout: globals.HomePlannerLayoutRuntime }
  })().catch(error => { loading = undefined; throw error })
  return loading
}
