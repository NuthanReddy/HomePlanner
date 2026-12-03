import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { loadDesignRuntime, type DesignDocument, type DesignMount } from './design-runtime'
import './native-design.css'
import type { PlannerApi } from '../domain/project/planner-api'
import type { WorkspaceRecord, Evaluation } from './native-api'
import { designSiteSource, type NativeDesignSiteSource } from './design-site-adapter'
import { assertEditableDesign } from './design-document'
import { OpenStudioExport } from './OpenStudioExport'
import { DEFAULT_PLAN_BOUNDS, decoratePlanLibrary, markPlanSelection, measurePlanBounds, planViewBox, type ViewportOffset } from './design-viewport'

function PlanIcon({ kind }: { kind: 'rooms' | 'components' | 'settings' | 'pan' | 'fit' | 'fullscreen' | 'undo' | 'redo' | 'properties' }) {
  const paths = {
    rooms: 'M3 3h18v18H3Z M3 12h10V3 M13 12v9',
    components: 'M5 13V8h14v5 M3 13h18v6H3Z M5 19v3 M19 19v3',
    settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
    pan: 'M12 3v18 M3 12h18 M9 6l3-3 3 3 M9 18l3 3 3-3 M6 9l-3 3 3 3 M18 9l3 3-3 3',
    fit: 'M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M8 8h8v8H8Z',
    fullscreen: 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
    undo: 'M9 4 3 10l6 6 M3 10h11a6 6 0 0 1 0 12',
    redo: 'M15 4l6 6-6 6 M21 10H10a6 6 0 0 0 0 12',
    properties: 'M4 4h16v16H4Z M4 9h16 M10 9v11',
  }
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[kind]}/></svg>
}

export interface NativeDesignCache { document: DesignDocument | null }

// Keep this component mounted (hide its native panel on navigation) to retain
// the incumbent controller's Undo and scoped inspector drafts.
export function NativeDesign({ cache, onDocumentChange, onPlannerChange, record, evaluation, blocked = false, savedDocumentText, projectName }: {
  cache: NativeDesignCache
  onDocumentChange?: (document: DesignDocument) => void
  onPlannerChange?: (planner: PlannerApi | null) => void
  record?: WorkspaceRecord | null
  evaluation?: Evaluation | null
  blocked?: boolean
  savedDocumentText?: string | null
  projectName?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const mount = useRef<DesignMount | null>(null)
  const inspector = useRef<{
    getPendingDrafts(): readonly unknown[]
    getActionState(): { canDelete: boolean; canEdit: boolean }
    requestEditSelection(): unknown
    requestDeleteSelection(): unknown
  } | null>(null)
  const change = useRef(onDocumentChange); change.current = onDocumentChange
  const plannerChange = useRef(onPlannerChange); plannerChange.current = onPlannerChange
  const [document, setDocument] = useState(cache.document)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [mountAttempt, setMountAttempt] = useState(0)
  const [dirty, setDirty] = useState(false)
  const savedBaseline = useRef(savedDocumentText); savedBaseline.current = savedDocumentText
  const hasPending = () => {
    const drafts = (window as Window & { HomePlannerDrafts?: { hasPending(planner: PlannerApi): boolean } }).HomePlannerDrafts
    return !!inspector.current?.getPendingDrafts().length ||
      !!(mount.current && drafts?.hasPending(mount.current.planner))
  }
  const unsaved = () => savedBaseline.current === undefined ? dirty :
    !!mount.current && JSON.stringify(JSON.parse(mount.current.planner.exportProject())) !== savedBaseline.current
  const [version, setVersion] = useState(0)
  const openSequence = useRef(0)
  const [source, setSource] = useState<NativeDesignSiteSource | null>(null)
  const [expanded, setExpanded] = useState(() => window.matchMedia('(min-width: 1280px)').matches)
  const [propertiesOpen, setPropertiesOpen] = useState(() => window.matchMedia('(min-width: 1280px)').matches)
  const [libraryTab, setLibraryTab] = useState<'rooms' | 'components' | 'settings'>('rooms')
  const [initializing, setInitializing] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [bounds, setBounds] = useState(DEFAULT_PLAN_BOUNDS)
  const [planCaption, setPlanCaption] = useState('')
  const [offset, setOffset] = useState<ViewportOffset>({ x: 0, y: 0 })
  const [panning, setPanning] = useState(false)
  const panGesture = useRef<{ id: number; start: DOMPoint; matrix: DOMMatrix; offset: ViewportOffset } | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [perimeterBand, setPerimeterBand] = useState<'frontCorr' | 'backCorr' | 'sideCorr' | null>(null)
  const [bandRemoval, setBandRemoval] = useState<string | null>(null)
  useEffect(() => {
    const root = host.current
    if (!root || !ready) return
    const select = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const control: unknown = event.detail?.control
      if (control !== 'frontCorr' && control !== 'backCorr' && control !== 'sideCorr') return
      event.preventDefault()
      mount.current?.planner.select(null)
      setPerimeterBand(control); setBandRemoval(null); showProperties()
    }
    root.addEventListener('homeplanner:perimeter-band', select)
    return () => root.removeEventListener('homeplanner:perimeter-band', select)
  }, [ready])
  useEffect(() => {
    const root = host.current
    if (!root || !ready) return
    const place = () => {
      setPanning(false); setExpanded(false)
      panGesture.current = null
    }
    root.addEventListener('homeplanner:placement-mode', place)
    return () => root.removeEventListener('homeplanner:placement-mode', place)
  }, [ready])
  useEffect(() => {
    const update = () => setFullscreen(window.document.fullscreenElement === host.current)
    window.document.addEventListener('fullscreenchange', update)
    return () => window.document.removeEventListener('fullscreenchange', update)
  }, [])
  useEffect(() => {
    const svg = host.current?.querySelector<SVGSVGElement>('#roomPlan')
    if (!ready || !svg) return
    const measure = () => {
      setPlanCaption(svg.querySelector(':scope > text:last-of-type')?.textContent ?? '')
      const planner = mount.current?.planner
      if (planner) markPlanSelection(svg, planner.getScene(), planner.getSelection())
      const rect = svg.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const next = measurePlanBounds(svg) ?? DEFAULT_PLAN_BOUNDS
      setBounds(previous => Object.keys(next).every(key => next[key as keyof typeof next] === previous[key as keyof typeof next])
        ? previous : next)
    }
    const observer = new MutationObserver(measure)
    observer.observe(svg, { childList: true })
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    resize?.observe(svg)
    measure()
    return () => { observer.disconnect(); resize?.disconnect() }
  }, [ready])
  useEffect(() => {
    const svg = host.current?.querySelector<SVGSVGElement>('#roomPlan')
    const planner = mount.current?.planner
    if (svg && planner) markPlanSelection(svg, planner.getScene(), planner.getSelection())
  }, [ready, version])
  useEffect(() => {
    const library = host.current?.querySelector('[data-design-library]')
    if (!ready || !library) return
    const decorate = () => decoratePlanLibrary(library)
    const observer = new MutationObserver(decorate)
    observer.observe(library, { childList: true, subtree: true })
    decorate()
    return () => observer.disconnect()
  }, [ready])

  function fitPlan() {
    const svg = host.current?.querySelector<SVGSVGElement>('#roomPlan')
    setBounds(svg ? measurePlanBounds(svg) ?? DEFAULT_PLAN_BOUNDS : DEFAULT_PLAN_BOUNDS)
    setZoom(1); setOffset({ x: 0, y: 0 }); setPanning(false)
  }
  function showProperties() {
    if ((host.current?.clientWidth ?? 0) < 1060) setExpanded(false)
    setPropertiesOpen(true)
  }

  async function createFromSite() {
    if (!record || !evaluation || blocked || cache.document) return
    try {
      const next = designSiteSource(record, evaluation)
      if (!Number.isFinite(next.site.latitude) || !Number.isFinite(next.site.longitude) || !next.site.time_zone)
        throw new Error('Apply the Site location and time zone first. The shared Design model requires them; no location is invented.')
      await loadDesignRuntime()
      setSource(next); setInitializing(true); setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Apply Site first.') }
  }

  useEffect(() => {
    if ((!document && !initializing) || !host.current) return
    let active = true
    let dispose: (() => void) | undefined
    let releaseBindings: (() => void) | undefined
    setReady(false); setError('')
    loadDesignRuntime().then(runtime => {
      if (!active || !host.current) return
      if (document) assertEditableDesign(document)
      releaseBindings = () => { runtime.RoomInputs.releaseBindings(window.document) }
      const root = host.current
      if (!root.querySelector('#bedCount')) {
        root.querySelector('[data-design-settings]')!.innerHTML = runtime.Controls.settings
        root.querySelector('[data-design-library]')!.innerHTML = runtime.Controls.palette
      }
      const componentStatus = root.querySelector('#componentStatus')
      const componentFeedback = root.querySelector('[data-design-component-feedback]')
      if (!componentStatus || !componentFeedback) throw new Error('The component placement feedback could not mount. Reload with all local editor assets present.')
      if (componentStatus.closest('[data-design-library]')) componentStatus.textContent = ''
      componentFeedback.append(componentStatus)
      const mounted = runtime.Design.mount(root.querySelector<SVGSVGElement>('#roomPlan')!, root, document, {
        Model: runtime.Model, Bridge: runtime.Bridge, Regions: runtime.Regions, Layout: runtime.Layout,
        Generator: runtime.Generator, RoomInputs: runtime.RoomInputs, siteSource: source,
        onChange: (next: DesignDocument) => {
          cache.document = next; change.current?.(next); setVersion(value => value + 1)
        },
      })
      mount.current = mounted
      dispose = () => { mounted.destroy(); mount.current = null }
      const editor = runtime.Editor.init(mounted.planner, window.document, runtime.Model)
      const visibleEditor = {
        ...editor,
        requestEditSelection(options?: { section?: 'properties' | 'wall-span' }) {
          flushSync(showProperties)
          return editor.requestEditSelection(options)
        },
        requestAddOpening(kind: 'door' | 'window') {
          flushSync(showProperties)
          return editor.requestAddOpening(kind)
        },
        requestDeleteSelection() {
          flushSync(showProperties)
          return editor.requestDeleteSelection()
        },
        requestChooseFloor() {
          const floors = root.querySelector<HTMLDetailsElement>('.native-design-floors')
          if (floors) floors.open = true
          return editor.requestChooseFloor()
        },
      }
      inspector.current = visibleEditor
      const gallery = root.querySelector('.hp-editor-object-gallery')
      const savedGallery = root.querySelector('[data-saved-objects-gallery]')
      if (gallery && savedGallery) savedGallery.replaceChildren(gallery)
      dispose = () => { editor.destroy(); mounted.destroy(); mount.current = null; inspector.current = null }
      const three = runtime.Three.mount(root.querySelector('[data-native-three]')!, mounted.planner, runtime.Model, { editor: visibleEditor })
      const unsubscribe = mounted.planner.subscribe(event => {
        if (event.type !== 'selection') setDirty(true)
        if (event.type === 'restore') { setZoom(1); setOffset({ x: 0, y: 0 }); setPanning(false) }
        if (event.type !== 'selection' || event.selection) {
          setPerimeterBand(null); setBandRemoval(null)
        }
        if (event.type === 'selection' && event.selection) showProperties()
        setVersion(value => value + 1)
      })
      dispose = () => {
        plannerChange.current?.(null)
        unsubscribe(); three.destroy(); editor.destroy(); mounted.destroy()
        mount.current = null; inspector.current = null
      }
      setReady(true)
      if (!document) setDirty(true)
      cache.document = mounted.planner.getProject() as unknown as DesignDocument
      change.current?.(cache.document)
      plannerChange.current?.(mounted.planner)
    }).catch(failure => {
      dispose?.(); dispose = undefined
      releaseBindings?.()
      if (active) {
        setError(failure instanceof Error ? failure.message : 'Design could not load.')
        if (!document) setInitializing(false)
      }
    })
    return () => { active = false; dispose?.() }
  }, [document, cache, initializing, source, mountAttempt])
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!unsaved() && !hasPending()) return
      event.preventDefault(); event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  async function open(file: File) {
    if ((unsaved() || hasPending()) &&
      !window.confirm('Replace this Design working copy? Export wanted edits first. Unapplied inspector drafts are not included.')) return
    const sequence = ++openSequence.current
    const owner = mount.current
    const source = owner?.planner.exportProject()
    const drafts = JSON.stringify(inspector.current?.getPendingDrafts() ?? [])
    try {
      const runtime = await loadDesignRuntime()
      const next = runtime.Model.parseProject(await file.text())
      assertEditableDesign(next)
      if (sequence !== openSequence.current) return
      if (mount.current !== owner || owner?.planner.exportProject() !== source ||
        JSON.stringify(inspector.current?.getPendingDrafts() ?? []) !== drafts)
        throw new Error('Design changed while the JSON was being opened. Current edits and drafts were kept; choose the file again when ready.')
      if (owner) {
        owner.planner.replaceProject(next as unknown as Parameters<PlannerApi['replaceProject']>[0])
        cache.document = owner.planner.getProject() as unknown as DesignDocument
      } else {
        cache.document = next; setDocument(next)
      }
      setDirty(true); setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The JSON could not be opened. Current work was kept.') }
  }
  function download() {
    if (!mount.current) return
    const url = URL.createObjectURL(new Blob([mount.current.planner.exportProject()], { type: 'application/json' }))
    const link = window.document.createElement('a')
    link.href = url; link.download = 'homeplanner-design.json'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const planner = mount.current?.planner
  const current = planner?.getProject()
  const sceneRooms = planner?.getScene()?.rooms
  const emptyFloor = ready && Array.isArray(sceneRooms) && sceneRooms.length === 0
  const savedObjectCount = host.current?.querySelectorAll('.hp-editor-object-tile').length ?? 0
  const actionState = inspector.current?.getActionState()
  const bandLabel = perimeterBand === 'frontCorr' ? 'Front corridor' : perimeterBand === 'backCorr' ? 'Rear corridor' : 'Side corridor'
  function removePerimeterBand() {
    if (!planner || !perimeterBand || !bandRemoval) return
    try {
      if (hasPending()) throw new Error('Apply or discard pending inputs before removing a perimeter corridor.')
      if (planner.exportProject() !== bandRemoval) throw new Error('The project changed. Review the corridor before removing it.')
      const project = planner.getProject()
      const control = project.legacy.controls[perimeterBand]
      if (!control || typeof control !== 'object' || !('value' in control) || typeof control.value !== 'string')
        throw new Error('The saved perimeter corridor width is unavailable. The project was kept.')
      planner.execute({ type: 'update-room-controls', projectId: project.id, floorId: project.activeFloorId,
        patch: { [perimeterBand]: 0 }, expected: { [perimeterBand]: control.value } })
      setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Corridor removal failed.') }
  }
  const toolbar = <div className="native-design-toolbar" aria-label="Floor plan tools">
        <div className="native-design-toolgroup">
          <button disabled={!ready} onClick={() => {
            setExpanded(value => !value)
            if ((host.current?.clientWidth ?? 0) < 1060) setPropertiesOpen(false)
          }} aria-expanded={expanded} aria-controls="native-design-library"><PlanIcon kind="rooms"/><span>Rooms &amp; settings</span></button>
          <button disabled={!ready} onClick={() => {
            setPropertiesOpen(value => !value)
            if ((host.current?.clientWidth ?? 0) < 1060) setExpanded(false)
          }} aria-expanded={propertiesOpen} aria-controls="native-design-properties"><PlanIcon kind="properties"/><span>Properties</span></button>
        </div>
        <div className="native-design-toolgroup">
          <button disabled={!ready || !planner?.canUndo()} onClick={() => {
          try { planner?.undo() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Undo failed.') }
          }} aria-label="Undo" title="Undo"><PlanIcon kind="undo"/></button>
          <button disabled={!ready || !planner?.canRedo()} onClick={() => {
          try { planner?.redo() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Redo failed.') }
          }} aria-label="Redo" title="Redo"><PlanIcon kind="redo"/></button>
        </div>
        <div className="native-design-toolgroup native-design-camera">
          <button disabled={!ready} aria-label={panning ? 'Pan active' : 'Pan view'} title="Pan view" aria-pressed={panning} onClick={() => setPanning(value => !value)}><PlanIcon kind="pan"/></button>
          <button disabled={!ready || zoom <= .5} aria-label="Zoom out" onClick={() => setZoom(value => Math.max(.5, value - .25))}>−</button>
          <output aria-label="Plan zoom">{Math.round(zoom * 100)}%</output>
          <button disabled={!ready || zoom >= 4} aria-label="Zoom in" onClick={() => setZoom(value => Math.min(4, value + .25))}>+</button>
          <button disabled={!ready} aria-label="Fit plan" title="Fit plan" onClick={fitPlan}><PlanIcon kind="fit"/></button>
        </div>
        <button disabled={!ready} aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={() => {
          const request = fullscreen ? window.document.exitFullscreen() : host.current?.requestFullscreen()
          void request?.catch(() => setError('Fullscreen is unavailable in this browser. The editor remains usable.'))
        }}><PlanIcon kind="fullscreen"/></button>
      </div>
  return <section className="native-design" aria-labelledby="native-design-title" data-version={version}>
    <header className="native-design-heading">
      <h2 id="native-design-title">Floor plan editor</h2>
    </header>
    {error && <>
      <p role="alert">{error}</p>
      {!ready && document && <button type="button" onClick={() => setMountAttempt(value => value + 1)}>Retry editor</button>}
    </>}
    {!document && !initializing && <div>
      <button disabled={blocked || !record || !evaluation} onClick={() => void createFromSite()}>Create layout from applied Site</button>
      <p>Uses the saved plot envelope, frontage, setbacks and location. No JSON or coordinate registration is needed.</p>
    </div>}
    {(document || initializing) && <div ref={host} className="native-design-workbench">
      <div className={`native-design-grid${expanded ? ' library-open' : ''}${propertiesOpen ? ' properties-open' : ''}`}>
        <aside id="native-design-library" className="native-design-library" hidden={!expanded} data-library-tab={libraryTab}
          onDragStartCapture={() => {
            // Let the browser capture the live tile before uncovering its drop target.
            requestAnimationFrame(() => setExpanded(false))
          }} aria-label="Room and component library">
          <div className="native-design-panel-heading"><h3>Library</h3><button aria-label="Close library" onClick={() => setExpanded(false)}>Close</button></div>
          <div className="native-design-library-tabs" aria-label="Library categories">
            {(['rooms', 'components', 'settings'] as const).map(tab =>
              <button key={tab} aria-pressed={libraryTab === tab} onClick={() => {
                setLibraryTab(tab)
                const content = host.current?.querySelector('.native-design-panel-content')
                if (content) content.scrollTop = 0
              }}><PlanIcon kind={tab === 'rooms' ? 'rooms' : tab === 'components' ? 'components' : 'settings'}/><span>{tab[0].toUpperCase() + tab.slice(1)}</span></button>)}
          </div>
          <details className="native-design-library-help"><summary>Library help</summary><p>{libraryTab === 'rooms' ? 'Click a tile to add a room, or drag it onto the plan. The arrow opens its defaults.'
            : libraryTab === 'components' ? 'Choose a component, then click its tile and a compatible room or wall. You can also drag the tile onto the plan.'
              : 'Floor, wall and planning defaults. Room dimensions are in feet; selected-object properties are in metres.'}</p></details>
          <div className="native-design-panel-content">
            <div data-design-settings hidden={libraryTab !== 'settings'} />
            <div data-design-library onClick={event => {
              if (event.target instanceof Element && event.target.closest('.component-item')) setExpanded(false)
            }} />
            <div hidden={libraryTab !== 'settings'} className="native-design-layout-actions">
              {record && evaluation && <button disabled={!ready || blocked} onClick={() => {
          try {
            if (hasPending()) throw new Error('Apply or discard pending inputs before reviewing Site changes.')
            const next = designSiteSource(record, evaluation)
            if (!window.confirm('Apply the saved Site to this Design? Existing room coordinates and independent floors will be preserved. An incompatible envelope is rejected; this does not regenerate the layout.')) return
            mount.current?.applySite(next); setError('')
          } catch (failure) { setError(failure instanceof Error ? failure.message : 'Site was not linked.') }
              }}>Review / apply Site changes</button>}
              <button type="button" id="roomReset">Reset to suggested layout</button>
              <p>Reset regenerates the whole layout. Add individual rooms to preserve existing placements.</p>
            </div>
          </div>
        </aside>
        <div className="native-design-canvas">
          <div className="native-design-canvas-heading">
            <span className="native-design-project-name">{ready ? projectName || current?.name : error ? 'Editor unavailable' : 'Loading editor…'}</span>
            <label className="native-design-floor-picker">Planning floor <select aria-label="Planning floor"
              disabled={!ready} value={current?.activeFloorId ?? ''} onChange={event => {
                try { planner?.execute({ type: 'select-floor', id: event.target.value }); setError('') }
                catch (failure) { setError(failure instanceof Error ? failure.message : 'Floor selection failed.') }
              }}>{current?.floors.map(floor => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select></label>
          </div>
          <div className="native-design-viewport" data-pan={panning}>
            <span className="native-design-north" aria-label="True north is upwards"><span>N</span><svg viewBox="0 0 24 32" aria-hidden="true"><path d="M12 2 3 28l9-6 9 6Z M12 2v20"/></svg></span>
            <svg id="roomPlan" tabIndex={0} viewBox={planViewBox(bounds, zoom, offset)} aria-label="Editable Room Planner floor plan"
              aria-describedby="native-design-gesture-help"
              onPointerDownCapture={event => {
                if (!panning || event.button !== 0) return
                const matrix = event.currentTarget.getScreenCTM()?.inverse()
                if (!matrix) return
                event.preventDefault(); event.stopPropagation()
                event.currentTarget.focus({ preventScroll: true })
                panGesture.current = { id: event.pointerId, matrix, start: new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix), offset }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMoveCapture={event => {
                const gesture = panGesture.current
                if (!gesture || gesture.id !== event.pointerId) return
                event.preventDefault(); event.stopPropagation()
                const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(gesture.matrix)
                setOffset({ x: gesture.offset.x + gesture.start.x - point.x, y: gesture.offset.y + gesture.start.y - point.y })
              }}
              onPointerUpCapture={event => {
                if (!panGesture.current || panGesture.current.id !== event.pointerId) return
                event.stopPropagation(); panGesture.current = null
                event.currentTarget.releasePointerCapture(event.pointerId)
              }}
              onPointerCancelCapture={() => {
                if (panGesture.current) setOffset(panGesture.current.offset)
                panGesture.current = null
              }}
              onClickCapture={event => { if (panning) { event.preventDefault(); event.stopPropagation() } }}
              onKeyDown={event => {
                if (event.target !== event.currentTarget || event.defaultPrevented || event.nativeEvent.isComposing) return
                if (event.key === 'Escape' && panning) {
                  if (panGesture.current) setOffset(panGesture.current.offset)
                  panGesture.current = null; setPanning(false); event.preventDefault()
                } else if (panning && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
                  event.preventDefault()
                  setOffset(value => ({ x: value.x + (event.key === 'ArrowLeft' ? -24 : event.key === 'ArrowRight' ? 24 : 0) / zoom,
                    y: value.y + (event.key === 'ArrowUp' ? -24 : event.key === 'ArrowDown' ? 24 : 0) / zoom }))
                }
              }} />
            {toolbar}
          </div>
          <div className="native-design-feedback">
            {emptyFloor && <p role="status">This floor has no rooms yet. Add rooms from Rooms &amp; settings, or choose an existing layout in Floors &amp; history below.</p>}
            <p id="roomEditHint" role="status">Select a room or component. Drag to move; drag an edge to resize.</p>
            <div data-design-component-feedback />
          </div>
          {planCaption && <p className={`native-design-plan-caption${planCaption.includes('NON-COMPLIANT') ? ' warning' : ''}`}
            role={planCaption.includes('NON-COMPLIANT') ? 'alert' : undefined}>{planCaption}</p>}
          <p id="native-design-gesture-help" className="native-design-gesture-help">{panning ? 'Pan mode: drag the view or focus the plan and use arrow keys. Escape returns to editing.'
            : 'Properties for exact dimensions · Escape cancels · One completed gesture = one Undo'}</p>
        </div>
        <aside id="native-design-properties" className="native-design-properties" hidden={!propertiesOpen} aria-label="Selected object properties">
          <div className="native-design-panel-heading"><h3>Properties</h3><button aria-label="Close properties" onClick={() => setPropertiesOpen(false)}>Close</button></div>
          {perimeterBand && <section className="native-design-band-properties" aria-label={`${bandLabel} properties`}>
            <h4>{bandLabel}</h4>
            <p>This saved perimeter band is not a room. Removing it sets its width/depth to zero, retains room positions and expands the available floor core.</p>
            <button type="button" onClick={() => {
              if (hasPending()) { setError('Apply or discard pending inputs before removing a perimeter corridor.'); return }
              if (planner) setBandRemoval(planner.exportProject())
            }}>Remove {bandLabel.toLowerCase()}…</button>
            {bandRemoval && <div role="dialog" aria-labelledby="native-band-removal-title"
              onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setBandRemoval(null) } }}>
              <h4 id="native-band-removal-title">Remove {bandLabel.toLowerCase()}?</h4>
              <p>Only this floor changes. One Undo restores the corridor and its previous geometry.</p>
              <button type="button" autoFocus onClick={() => setBandRemoval(null)}>Cancel</button>{' '}
              <button type="button" onClick={removePerimeterBand}>Remove corridor</button>
            </div>}
          </section>}
          <details className="native-design-saved" open>
            <summary>Saved objects ({savedObjectCount})</summary>
            <div data-saved-objects-gallery />
          </details>
          <div className="native-design-selection-actions">
            <button disabled={!ready || !actionState?.canEdit} onClick={() => inspector.current?.requestEditSelection()}>Edit selected</button>
            <button disabled={!ready || !actionState?.canDelete} onClick={() => inspector.current?.requestDeleteSelection()}>Delete selected…</button>
          </div>
          <div id="plannerInspector" hidden={!!perimeterBand} />
        </aside>
      </div>
      <details className="native-design-floors"><summary>Floors &amp; history</summary>
        <div id="plannerProjectTools" />
      </details>
      <div data-native-three />
      <details><summary>Model scope</summary><p>Existing generator, destination checks, programme/library, shared inspector and 3D. Account save is separate from working-copy edits. Schematic geometry is not structural, accessibility or legal approval.</p></details>
    </div>}
    <details className="native-design-files"><summary>Project files</summary>
      <div>
        <label>Open Room Planner JSON <input type="file" accept=".json,application/json" onChange={event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void open(file)
        }} /></label>
        <button type="button" disabled={!ready} onClick={download}>Export Design JSON</button>
        <OpenStudioExport planner={ready ? planner ?? null : null} />
        <p>Includes committed geometry, not unapplied drafts. Import replaces only this working copy; account Save is separate.</p>
      </div>
    </details>
  </section>
}
