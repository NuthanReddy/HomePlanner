import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Obstacle, Rect, Site } from './native-api'

type Point = {x: number; y: number}
export function footprint(a: Point, b: Point): Rect {
  return {x: Math.min(a.x,b.x), y: Math.min(a.y,b.y), width: Math.abs(a.x-b.x), depth: Math.abs(a.y-b.y)}
}
type Handle = 'nw' | 'ne' | 'sw' | 'se'
export function resizeFootprint(box: Rect, handle: Handle, point: Point): Rect {
  const anchor = {x: handle.endsWith('w') ? box.x+box.width : box.x,
    y: handle.startsWith('n') ? box.y+box.depth : box.y}
  return footprint(anchor,point)
}
type Gesture = {pointerId:number; origin:Point; client:Point; before:Rect|null; mode:'move'|'draw'|'pan'|Handle; moved:boolean
  camera?:{x:number;y:number;a:number;b:number;c:number;d:number}}

export function SurroundingsCanvas({ site, envelope, busy: externalBusy, onAdd, onRemove }: {
  site: Site; envelope: Rect | null; busy: boolean
  onAdd: (object: Obstacle) => Promise<boolean>; onRemove: (id: string) => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const drawing=useRef<HTMLDivElement>(null)
  const [fullscreen,setFullscreen]=useState(false)
  const [saving,setSaving]=useState(false)
  const busy=externalBusy||saving
  const [kind, setKind] = useState<'cuboid' | 'tree'>('cuboid')
  const [start, setStart] = useState<Point | null>(null)
  const [end, setEnd] = useState<Point | null>(null)
  const [name, setName] = useState('')
  const [height, setHeight] = useState('')
  const [base, setBase] = useState('')
  const [transmission, setTransmission] = useState('')
  const [range, setRange] = useState(30)
  const [message, setMessage] = useState('')
  const [manual, setManual] = useState({x:'',y:'',width:'',depth:''})
  const [placing, setPlacing] = useState(false)
  const [panMode,setPanMode]=useState(false)
  const [camera,setCamera]=useState({zoom:1,x:0,y:0})
  const [editingId,setEditingId]=useState<string|null>(null)
  const [canvasPixels,setCanvasPixels]=useState(800)
  const gesture = useRef<Gesture|null>(null)
  const [hover,setHover]=useState<Point|null>(null)
  const factor = site.units === 'ft' ? .3048 : 1
  useEffect(()=>{
    const changed=()=>setFullscreen(document.fullscreenElement===drawing.current)
    document.addEventListener('fullscreenchange',changed)
    return ()=>document.removeEventListener('fullscreenchange',changed)
  },[])
  async function toggleFullscreen(){
    try {
      if(document.fullscreenElement===drawing.current)await document.exitFullscreen()
      else if(drawing.current?.requestFullscreen)await drawing.current.requestFullscreen()
      else setMessage('Fullscreen is unavailable in this browser.')
    } catch(failure){
      setMessage(`Fullscreen could not open: ${failure instanceof Error?failure.message:String(failure)}`)
    }
  }
  const width = (site.width ?? 0) * factor, depth = (site.depth ?? 0) * factor
  const selected = start && end ? footprint(start,end) : null
  useEffect(()=>{
    const element=svg.current
    if(!element)return
    const observer=new ResizeObserver(()=>setCanvasPixels(element.getBoundingClientRect().width||800))
    observer.observe(element)
    return ()=>observer.disconnect()
  },[width,depth])
  const obstacleKey=JSON.stringify(site.obstacles)
  useEffect(()=>{
    gesture.current=null;setStart(null);setEnd(null);setEditingId(null);setPlacing(false);setHover(null)
  },[obstacleKey])
  function preview(box:Rect) {
    setStart({x:box.x,y:box.y});setEnd({x:box.x+box.width,y:box.y+box.depth})
    setManual({x:String(box.x),y:String(box.y),width:String(box.width),depth:String(box.depth)})
  }
  function edit(o:Obstacle) {
    setPanMode(false)
    setEditingId(o.id);preview({x:o.x,y:o.y,width:o.width_m,depth:o.depth_m})
    setName(o.name);setKind(o.kind);setHeight(o.height_m===null?'':String(o.height_m))
    setBase(o.base_m===null?'':String(o.base_m));setTransmission(o.transmission===null?'':String(o.transmission))
    setPlacing(false);setMessage('Drag to move, drag a corner to resize, or edit numeric dimensions. Save object applies this preview.')
  }
  function point(event: PointerEvent<SVGSVGElement>): Point | null {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return null
    const point = new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse())
    return {x: point.x,y: point.y}
  }
  function cancel() { gesture.current=null;setStart(null); setEnd(null); setHover(null);setPlacing(false);setPanMode(false); setEditingId(null); setMessage('Placement preview cancelled.') }
  function drawObject(nextKind: 'cuboid' | 'tree') {
    gesture.current=null
    setKind(nextKind);setEditingId(null);setStart(null);setEnd(null);setHover(null)
    setPanMode(false)
    setName('');setHeight('');setBase('');setTransmission('')
    setManual({x:'',y:'',width:'',depth:''});setPlacing(true)
    setMessage(`Draw a ${nextKind==='tree'?'tree canopy':'building'}: drag a footprint or click two opposite corners. Completing the footprint saves it; unknown properties stay unknown.`)
    svg.current?.focus({preventScroll:true})
  }
  function removeSelected() {
    if (!editingId || busy) return
    onRemove(editingId)
    cancel()
  }
  function begin(event:PointerEvent<SVGSVGElement>, mode:Gesture['mode'], box:Rect|null) {
    const origin=point(event)
    if(!origin)return
    gesture.current={pointerId:event.pointerId,origin,client:{x:event.clientX,y:event.clientY},before:box,mode,moved:false}
    if(mode==='pan'){
      const inverse=svg.current?.getScreenCTM()?.inverse()
      if(!inverse){gesture.current=null;setMessage('Canvas coordinate mapping unavailable.');return}
      gesture.current.camera={x:camera.x,y:camera.y,a:inverse.a,b:inverse.b,c:inverse.c,d:inverse.d}
    }
    svg.current?.focus({preventScroll:true})
    svg.current?.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  function down(event:PointerEvent<SVGSVGElement>) {
    if(busy||event.button!==0)return
    if(panMode){begin(event,'pan',null);return}
    if(placing){begin(event,'draw',selected);return}
    const target=event.target as Element
    const handle=target.getAttribute('data-handle') as Handle|null
    if(handle&&selected){begin(event,handle,selected);return}
    if(target.getAttribute('data-preview')&&selected){begin(event,'move',selected);return}
    const id=target.closest('[data-object]')?.getAttribute('data-object')
    const object=site.obstacles.find(o=>o.id===id)
    if(object){
      edit(object)
      begin(event,'move',{x:object.x,y:object.y,width:object.width_m,depth:object.depth_m})
    }
  }
  function move(event:PointerEvent<SVGSVGElement>) {
    if(busy)return
    const next=point(event)
    if(!next)return
    const drag=gesture.current
    if(!drag){if(placing&&start&&!end)setHover(next);return}
    if(drag.pointerId!==event.pointerId)return
    if(Math.hypot(event.clientX-drag.client.x,event.clientY-drag.client.y)>4)drag.moved=true
    if(!drag.moved)return
    if(drag.mode==='pan'&&drag.camera){
      const dx=event.clientX-drag.client.x,dy=event.clientY-drag.client.y
      const before=drag.camera
      setCamera(previous=>({...previous,x:before.x-dx*before.a-dy*before.c,y:before.y-dx*before.b-dy*before.d}))
    }
    else if(drag.mode==='draw')preview(footprint(drag.origin,next))
    else if(drag.before&&drag.mode!=='pan')preview(drag.mode==='move'
      ? {...drag.before,x:drag.before.x+next.x-drag.origin.x,y:drag.before.y+next.y-drag.origin.y}
      : resizeFootprint(drag.before,drag.mode,{
        x:(drag.mode.endsWith('w')?drag.before.x:drag.before.x+drag.before.width)+next.x-drag.origin.x,
        y:(drag.mode.startsWith('n')?drag.before.y:drag.before.y+drag.before.depth)+next.y-drag.origin.y,
      }))
  }
  function finish(event:PointerEvent<SVGSVGElement>) {
    const drag=gesture.current
    if(drag&&drag.pointerId!==event.pointerId)return
    gesture.current=null
    if(svg.current?.hasPointerCapture(event.pointerId))svg.current.releasePointerCapture(event.pointerId)
    if(busy)return
    if(drag?.moved){
      setPlacing(false);setHover(null)
      if(drag.mode==='pan'){setMessage('View panned; saved object geometry is unchanged.');return}
      if(drag.mode==='draw'){
        const next=point(event)
        if(!next){setMessage('Canvas coordinate mapping unavailable. Use numeric placement.');return}
        const box=footprint(drag.origin,next)
        preview(box)
        void saveFootprint(box,true)
      } else setMessage('Footprint preview updated. Save the object to apply.')
      return
    }
    click(event)
  }
  function cancelGesture() {
    const drag=gesture.current
    gesture.current=null
    if(drag)setPlacing(false)
    const beforeCamera=drag?.camera
    if(beforeCamera)setCamera(previous=>({...previous,x:beforeCamera.x,y:beforeCamera.y}))
    if(drag?.before)preview(drag.before)
    else if(drag){setStart(null);setEnd(null)}
    setHover(null)
  }
  function click(event: PointerEvent<SVGSVGElement>) {
    if (busy || !placing || event.button !== 0) return
    const next = point(event)
    if (!next) { setMessage('Canvas coordinate mapping unavailable. Use numeric placement.'); return }
    if (!start || end) { setStart(next); setEnd(null) }
    else {
      const box=footprint(start,next)
      preview(box);setPlacing(false);setHover(null)
      void saveFootprint(box,true)
    }
  }
  async function saveFootprint(box:Rect|null, automatic=false) {
    const objectName=name.trim()||(automatic?(kind==='tree'?'Tree canopy':'Building'):'')
    if (!box || box.width <= 0 || box.depth <= 0 || !objectName) {
      setMessage('Draw a positive footprint and supply an object name.'); return
    }
    const optional = (value: string) => value.trim() === '' ? null : Number(value)
    setSaving(true)
    try {
      const ok = await onAdd({
        id: editingId ?? crypto.randomUUID(), kind, name: objectName, x: box.x,y: box.y,
        width_m: box.width,depth_m: box.depth,
        height_m: optional(height),base_m: optional(base),transmission: optional(transmission),
      })
      if (ok) { setStart(null); setEnd(null); setEditingId(null); setMessage('Object saved. Undo reverses this placement.'); setName('') }
      else setMessage('Object was not saved. Review the reported error; the footprint preview is retained.')
    } finally {setSaving(false)}
  }
  if (!width || !depth) return <p>Apply plot dimensions before drawing surroundings.</p>
  const margin = Math.max(range,...Object.values(site.roads).map(value => value ?? 0))
  const viewWidth=(width+2*margin)/camera.zoom,viewDepth=(depth+2*margin)/camera.zoom
  const handleSize=viewWidth*12/canvasPixels
  function zoom(factor:number) {setCamera(previous=>({...previous,zoom:Math.max(.25,Math.min(8,previous.zoom*factor))}))}
  const live=selected??(start&&hover?footprint(start,hover):null)
  const outside = site.obstacles.some(o => o.x < -margin || o.y < -margin || o.x+o.width_m > width+margin || o.y+o.depth_m > depth+margin)
  return <section className="surroundings" aria-label="Draw site surroundings">
    <h2>Nearby Buildings &amp; Trees</h2>
    <p>North is up. Drawing saves on release or the second corner click. Select an object to edit. Escape cancels an unfinished gesture.</p>
    <p data-context-help-note>Choose Building or Tree, then drag or click two opposite corners to draw, including beyond roads. Finishing a drawn footprint saves it with a default name and unknown physical properties. Select an object to move it or drag its corners to resize. These edits and numeric placement remain previews until Add object / Save object. Zoom, Fit and Pan view change only the camera, not saved geometry.</p>
    <p data-context-help-note>Trees represent simplified canopy bounds, not species, growth or measured shading. Unknown height, base and transmission remain unknown. Saved objects alone do not establish a shade result.</p>
    {outside && <p role="status">Some saved objects are outside this view. Increase the surrounding extent to see them; they have not been removed.</p>}
    <div ref={drawing} className="surroundings-drawing">
    <div className="surroundings-canvas-frame">
    <svg ref={svg} className="site-canvas" viewBox={`${width/2+camera.x-viewWidth/2} ${depth/2+camera.y-viewDepth/2} ${viewWidth} ${viewDepth}`}
      role="group" aria-label="Interactive north-up plot, roads and surrounding objects"
      style={{touchAction:'none',cursor:panMode?'grab':placing?'crosshair':'default'}}
      tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture}
      onKeyDown={e => {if(e.key==='Escape'){if(gesture.current)cancelGesture();else cancel()}}}>
      <title>Site surroundings, including objects across roads</title>
      <rect x={-margin} y={-margin} width={width+2*margin} height={depth+2*margin} fill="#f0f4f6"/>
      {site.facing.split('').map(edge => {
        const road = site.roads[edge as keyof Site['roads']]
        if (!road) return null
        const box = edge==='N'?{x:-margin,y:-road,width:width+2*margin,height:road}
          :edge==='S'?{x:-margin,y:depth,width:width+2*margin,height:road}
          :edge==='W'?{x:-road,y:-margin,width:road,height:depth+2*margin}
          :{x:width,y:-margin,width:road,height:depth+2*margin}
        return <rect key={edge} {...box} fill="#c7cdd3"><title>{edge} road: {road} m</title></rect>
      })}
      <rect x={0} y={0} width={width} height={depth} fill="#fff" stroke="#334155" strokeWidth=".2"/>
      {envelope && <rect x={envelope.x} y={envelope.y} width={envelope.width} height={envelope.depth} fill="#dbeafe" stroke="#2563eb" strokeWidth=".15"><title>Applied setback envelope, not a building</title></rect>}
      {site.obstacles.map(o => <g key={o.id} data-object={o.id} role="button" tabIndex={busy?-1:0}
        aria-label={`Edit ${o.name} on canvas`} aria-pressed={editingId===o.id} style={{cursor:'move'}}
        opacity={editingId===o.id ? .3:1}
        onKeyDown={e=>{if(!busy&&(e.key==='Enter'||e.key===' ')){e.preventDefault();edit(o)}}}>
        {o.kind==='tree'
          ? <ellipse cx={o.x+o.width_m/2} cy={o.y+o.depth_m/2} rx={o.width_m/2} ry={o.depth_m/2} fill="#86bc8b" stroke="#28633d" strokeWidth=".2"><title>{o.name}: canopy bounding footprint</title></ellipse>
          : <rect x={o.x} y={o.y} width={o.width_m} height={o.depth_m} fill="#a9a1b4" stroke="#645473" strokeWidth=".2"><title>{o.name}</title></rect>}
      </g>)}
      {start && !end && <circle cx={start.x} cy={start.y} r=".5" fill="#d97706"/>}
      {live && <g>
        {kind==='tree'&&<ellipse pointerEvents="none" cx={live.x+live.width/2} cy={live.y+live.depth/2} rx={live.width/2} ry={live.depth/2} fill="#86bc8b88" stroke="#28633d" strokeWidth=".2"/>}
        <rect data-preview="true" x={live.x} y={live.y} width={live.width} height={live.depth}
          style={{cursor:'move'}} fill={kind==='tree'?'transparent':'#fbbf2455'} stroke="#b45309" strokeWidth=".25" strokeDasharray=".8 .4"/>
        {selected&&(['nw','ne','sw','se'] as const).map(handle=><g key={handle}
          transform={`translate(${handle.endsWith('w')?selected.x:selected.x+selected.width} ${handle.startsWith('n')?selected.y:selected.y+selected.depth})`}>
          <rect data-handle={handle} x={-handleSize} y={-handleSize} width={handleSize*2} height={handleSize*2}
            fill="transparent" style={{cursor:handle==='nw'||handle==='se'?'nwse-resize':'nesw-resize'}}>
            <title>Resize {handle.toUpperCase()} corner</title>
          </rect>
          <rect pointerEvents="none" x={-handleSize/2} y={-handleSize/2} width={handleSize} height={handleSize}
            fill="white" stroke="#b45309" strokeWidth=".2"/>
        </g>)}
        <text pointerEvents="none" x={live.x} y={live.y-handleSize*2} fontSize={handleSize*2}>{live.width.toFixed(2)} × {live.depth.toFixed(2)} m</text>
      </g>}
    </svg>
    <div className="surroundings-compass" aria-label="North is up">
      <span>N</span>
      <svg viewBox="0 0 24 32" aria-hidden="true"><path d="m12 2 8 25-8-5-8 5 8-25Z"/><path d="M12 2v20"/></svg>
    </div>
    <div className="surroundings-camera-overlay" role="group" aria-label="Surroundings view controls">
      <div className="surroundings-camera-controls">
        <button type="button" aria-label="Zoom in surroundings" onClick={()=>zoom(1.25)}>+</button>
        <output aria-label="Surroundings zoom">{Math.round(camera.zoom*100)}%</output>
        <button type="button" aria-label="Zoom out surroundings" onClick={()=>zoom(.8)}>−</button>
      </div>
      <div className="surroundings-view-icons">
      <button type="button" aria-label="Pan view" title="Pan view" aria-pressed={panMode} disabled={busy} onClick={()=>{setPanMode(!panMode);setPlacing(false);setHover(null)}}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3 12h18m-12-6 3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/></svg>
      </button>
      <button type="button" aria-label="Fit view" title="Fit view" onClick={()=>setCamera({zoom:1,x:0,y:0})}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8h8v8H8Z"/></svg>
      </button>
      <button type="button" aria-label={fullscreen?'Exit fullscreen':'Fullscreen surroundings'} title={fullscreen?'Exit fullscreen':'Fullscreen'} aria-pressed={fullscreen} onClick={()=>void toggleFullscreen()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/></svg>
      </button>
      </div>
    </div>
    <aside className="surroundings-palette surroundings-tools" aria-label="Surrounding object tools">
      <h3>Objects</h3>
      <div className="surroundings-object-icons">
      <button type="button" disabled={busy} aria-label="Draw building" aria-pressed={placing&&kind==='cuboid'}
        onClick={()=>drawObject('cuboid')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21V5l8-3 8 3v16H4Zm4-13h2m4 0h2M8 12h2m4 0h2M8 16h2m4 0h2M10 21v-3h4v3"/></svg>
        <span>Building</span>
      </button>
      <button type="button" disabled={busy} aria-label="Draw tree canopy" aria-pressed={placing&&kind==='tree'}
        onClick={()=>drawObject('tree')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16v6m-4 0h8"/><path d="M7 17a5 5 0 0 1-2-9 7 7 0 0 1 14 0 5 5 0 0 1-2 9H7Z"/></svg>
        <span>Tree</span>
      </button>
      <button type="button" disabled={busy} aria-label="Select surrounding objects" aria-pressed={!placing}
        onClick={cancel}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 3 14 10-7 1-3 7-4-18Z"/></svg>
        <span>Select</span>
      </button>
      </div>
      <label>Surrounding extent <select aria-label="Surrounding extent" value={range} onChange={e => {setRange(Number(e.target.value));setCamera({zoom:1,x:0,y:0})}}>
        {[15,30,60,120,300,1000].map(value => <option key={value} value={value}>{value} m beyond plot</option>)}
      </select></label>
      <button type="button" onClick={cancel}>Cancel placement</button>
    </aside>
    </div>
    <aside className="surroundings-inspector" aria-label="Surrounding object properties">
    <section className="surroundings-palette surroundings-saved" aria-label="Saved objects">
      <h3>Saved Objects ({site.obstacles.length})</h3>
      {(['cuboid','tree'] as const).map(type=>{
        const objects=site.obstacles.filter(object=>object.kind===type)
        return <div key={type}>
          <h4>{type==='tree'?'Trees':'Buildings'} ({objects.length})</h4>
          {objects.length?<ul>{objects.map(o=><li key={o.id}>
            <button type="button" disabled={busy} aria-pressed={editingId===o.id} onClick={()=>edit(o)}
              aria-label={`Select ${o.name}`}>{o.name}<span>{o.width_m.toFixed(2)} × {o.depth_m.toFixed(2)} m</span></button>
          </li>)}</ul>:<p className="surroundings-feedback">None yet</p>}
        </div>
      })}
    </section>
    <section className="surroundings-palette surroundings-property-section" aria-label="Object Properties">
    <h3>Object Properties</h3>
    {editingId&&<>
      <strong className="surroundings-selection">{name || 'Selected object'}</strong>
      <button type="button" disabled={busy} onClick={() => {setPanMode(false);setPlacing(true);setStart(null);setEnd(null);setHover(null);setMessage('Draw the selected object’s replacement footprint. Completing it saves the change.')}}>Redraw selected footprint</button>
      <button type="button" className="surroundings-delete" disabled={busy} onClick={removeSelected}>Delete selected object</button>
    </>}
    {!selected&&<p className="surroundings-feedback">Select an object on the canvas or in Saved objects to edit its properties.</p>}
    {selected&&<form className="surroundings-properties" onSubmit={event=>{
        event.preventDefault()
        const values = Object.values(manual)
        if(values.some(v=>v.trim()===''||!Number.isFinite(Number(v)))||Number(manual.width)<=0||Number(manual.depth)<=0) {
          setMessage('Supply finite coordinates and positive dimensions.');return
        }
        const box={x:Number(manual.x),y:Number(manual.y),width:Number(manual.width),depth:Number(manual.depth)}
        preview(box)
        setPlacing(false)
        void saveFootprint(box)
      }}><fieldset disabled={busy}><legend>Selected object</legend><div className="native-fields">
      <label>Object name<input value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
      {(['x','y','width','depth'] as const).map(key => <label key={key}>{key==='x'?'X position':key==='y'?'Y position':key==='width'?'Footprint width':'Footprint depth'} (m)
        <input type="number" step="any" value={manual[key]} onChange={e=>setManual({...manual,[key]:e.target.value})}/></label>)}
      <label>Object height (m; blank unknown)<input type="number" step="any" value={height} onChange={e=>setHeight(e.target.value)}/></label>
      <label>Absolute base elevation (m; blank unknown)<input type="number" step="any" value={base} onChange={e=>setBase(e.target.value)}/></label>
      <label>Beam transmission (0-1; blank unknown)<input type="number" min="0" max="1" step="any" value={transmission} onChange={e=>setTransmission(e.target.value)}/></label>
    </div>
    <button type="submit" disabled={busy||!selected}>{editingId?'Save object':'Add object'}</button>
    </fieldset></form>}
    </section>
    </aside>
    </div>
    {message && <p role="status" className="surroundings-feedback">{message}</p>}
  </section>
}
