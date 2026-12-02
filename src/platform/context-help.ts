import { buildHelpContent, normalizeHelpTitle, type HelpContent } from './context-help-content'
import './context-help.css'

const headingSelector = 'h1,h2,h3,h4,h5,h6,legend,summary,figcaption,caption'
const tabSelector = 'nav.local-tabs > button,nav.project-nav > button,.native-design-library-tabs > button,[role=tab]'
const chartSelector = 'svg[aria-label],canvas[aria-label]'
const panelSelector = 'section[aria-label],aside[aria-label],[role=region][aria-label]'
const owned = '[data-context-help]'

function cleanText(node: Element): string {
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  while (walker.nextNode()) {
    const text = walker.currentNode
    if (text.parentElement?.closest(`${owned},button,input,select,textarea,.library-count,.library-dim,.mini`)) continue
    parts.push(text.textContent ?? '')
  }
  return normalizeHelpTitle(parts.join(' '))
}

function fieldLabel(control: Element): string {
  const explicit = control.getAttribute('aria-label')
  if (explicit) return explicit
  const labels = control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement
    ? control.labels : null
  return labels?.length ? [...labels].map(cleanText).join(' ') : ''
}

function sourceContent(anchor: HTMLElement, title: string): HelpContent {
  const scope = anchor.matches('legend') ? anchor.closest('fieldset')
    : anchor.matches('summary') ? anchor.closest('details')
      : anchor.matches(chartSelector) ? anchor.closest('figure,section,fieldset') ?? anchor.parentElement
        : anchor.matches(panelSelector) ? anchor
          : anchor.closest('fieldset,section,aside,details,form') ?? anchor.parentElement
  const notes: string[] = []
  const fields: string[] = []
  if (scope && !anchor.matches(tabSelector)) {
    // Read existing explanatory copy, never transient success/errors, numeric
    // results, private project JSON or values typed into a control.
    const candidates = scope.querySelectorAll<HTMLElement>('p,.field-hint,.library-note,.hp-editor-help,.hp-editor-note,.mini')
    for (const note of candidates) {
      if (notes.length >= 5) break
      if (note.closest(`${owned},[role=status],[role=alert],[aria-live],pre`)) continue
      if (note.id === 'componentStatus' || note.id === 'roomEditHint') continue
      const moved = note.closest('[data-context-help-note]')
      if (!moved && note.closest('fieldset,section,aside,details,form') !== scope && !scope.matches('details')) continue
      if (moved && moved.parentElement?.closest('fieldset,section,aside,details,form') !== scope) continue
      const text = normalizeHelpTitle(note.textContent ?? '')
      if (text && text.length < 1600 && !notes.includes(text)) notes.push(text)
    }
    for (const control of scope.querySelectorAll('input:not([type=hidden]),select,textarea')) {
      if (fields.length >= 16) break
      if (control.closest(owned)) continue
      const text = fieldLabel(control)
      if (text && !fields.includes(text)) fields.push(text)
    }
  }
  const chartDescription = anchor.querySelector('desc')?.textContent
  if (chartDescription) notes.unshift(chartDescription)
  const labels = scope ? [...scope.querySelectorAll('dt')].map(cleanText) : []
  return buildHelpContent(title, notes, fields, labels)
}

interface Entry {
  anchor: HTMLElement
  trigger: HTMLElement
  slot: HTMLElement | null
  title: string
  originalLabel: string | null
  suppliedLabel: boolean
  originalTabIndex: string | null
  originalDescription: string | null
  dispose: () => void
}

/**
 * One presentation adapter covers React surfaces and the incumbent imperative
 * workbenches. It never moves, clones or rewrites their controls or data.
 */
export function installContextHelp(root: HTMLElement): () => void {
  const doc = root.ownerDocument
  const entries = new Map<HTMLElement, Entry>()
  const popup = doc.createElement('div')
  popup.dataset.contextHelp = 'popup'
  popup.className = 'context-help-popup'
  popup.id = `context-help-${crypto.randomUUID()}`
  popup.setAttribute('popover', 'auto')
  popup.setAttribute('role', 'dialog')
  popup.setAttribute('aria-labelledby', `${popup.id}-title`)
  const titleNode = doc.createElement('h2')
  titleNode.id = `${popup.id}-title`
  const close = doc.createElement('button')
  close.type = 'button'; close.className = 'context-help-close'; close.textContent = 'Close'
  const heading = doc.createElement('div')
  heading.className = 'context-help-popup-heading'
  heading.append(titleNode, close)
  const body = doc.createElement('div')
  body.className = 'context-help-popup-body'
  popup.append(heading, body)
  doc.body.append(popup)
  let active: Entry | null = null
  let frame = 0
  let disposed = false
  let hoverTimer = 0
  let hideTimer = 0

  function hide(returnFocus = false) {
    const trigger = active?.trigger
    clearTimeout(hoverTimer); clearTimeout(hideTimer)
    if (popup.matches(':popover-open')) popup.hidePopover()
    if (active?.slot) trigger?.setAttribute('aria-expanded', 'false')
    active = null
    if (returnFocus && trigger?.isConnected) trigger.focus({ preventScroll: true })
  }
  function place() {
    if (!active) return
    let rect = active.trigger.getBoundingClientRect()
    if (!active.slot && active.anchor.matches(headingSelector)) {
      const range = doc.createRange()
      range.selectNodeContents(active.anchor)
      const textRect = range.getBoundingClientRect()
      if (textRect.width && textRect.height) rect = textRect
    }
    const width = popup.offsetWidth
    const height = popup.offsetHeight
    const viewportWidth = doc.documentElement.clientWidth
    const viewportHeight = window.innerHeight
    const left = active.slot ? rect.right - width : rect.left
    popup.style.left = `${Math.max(8, Math.min(left, viewportWidth - width - 8))}px`
    const below = rect.bottom + 8
    popup.style.top = `${Math.max(8, Math.min(below + height > viewportHeight ? rect.top - height - 8 : below, viewportHeight - height - 8))}px`
  }
  function open(entry: Entry, hover = false) {
    if (active === entry && popup.matches(':popover-open')) {
      if (!hover) hide(true)
      return
    }
    hide()
    active = entry
    popup.setAttribute('role', hover ? 'tooltip' : 'dialog')
    close.hidden = hover
    titleNode.textContent = `About ${entry.title}`
    close.setAttribute('aria-label', `Close info about ${entry.title}`)
    body.replaceChildren()
    const content = sourceContent(entry.anchor, entry.title)
    const purpose = doc.createElement('p'); purpose.textContent = content.purpose; body.append(purpose)
    if (content.items.length) {
      const itemHeading = doc.createElement('h3'); itemHeading.textContent = 'What each item means'; body.append(itemHeading)
      const list = doc.createElement('dl')
      for (const item of content.items) {
        const term = doc.createElement('dt'); term.textContent = item.label
        const meaning = doc.createElement('dd'); meaning.textContent = item.meaning
        list.append(term, meaning)
      }
      body.append(list)
    }
    const unexplainedFields = content.fields.filter(field => !content.items.some(item => item.label === field))
    if (unexplainedFields.length) {
      const fieldHeading = doc.createElement('h3'); fieldHeading.textContent = 'Inputs in this group'; body.append(fieldHeading)
      const list = doc.createElement('ul')
      for (const field of unexplainedFields) { const item = doc.createElement('li'); item.textContent = field; list.append(item) }
      body.append(list)
    }
    if (content.instructions.length) {
      const noteHeading = doc.createElement('h3'); noteHeading.textContent = 'Usage & scope'; body.append(noteHeading)
      for (const note of content.instructions) { const paragraph = doc.createElement('p'); paragraph.textContent = note; body.append(paragraph) }
    }
    // Popovers must belong to the fullscreen subtree to stay in its top layer.
    const parent = doc.fullscreenElement ?? doc.body
    if (popup.parentElement !== parent) parent.append(popup)
    if (entry.slot) entry.trigger.setAttribute('aria-expanded', 'true')
    popup.showPopover()
    place()
    if (!hover) close.focus({ preventScroll: true })
  }
  popup.addEventListener('pointerenter', () => clearTimeout(hideTimer))
  popup.addEventListener('pointerleave', () => {
    if (active && !active.slot) hideTimer = window.setTimeout(() => hide(), 250)
  })
  close.addEventListener('click', () => hide(true))
  popup.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault(); event.stopPropagation(); hide(true)
    }
  })
  popup.addEventListener('toggle', () => {
    if (!popup.matches(':popover-open')) {
      if (active?.slot) active.trigger.setAttribute('aria-expanded', 'false')
      active = null
    }
  })
  function add(anchor: HTMLElement, title: string, kind: 'heading' | 'tab' | 'chart' | 'panel') {
    if (!title || entries.has(anchor) || anchor.closest(`${owned},.visually-hidden,[aria-hidden=true]`)) return
    const originalTabIndex = anchor.getAttribute('tabindex')
    const originalDescription = anchor.getAttribute('aria-describedby')
    const originalLabel = anchor.getAttribute('aria-label')
    const hoverTitle = kind === 'tab' || kind === 'heading' || kind === 'panel'
    if (hoverTitle) {
      const entry: Entry = { anchor, trigger: anchor, slot: null, title, originalLabel,
        suppliedLabel:false, originalTabIndex, originalDescription, dispose: () => {} }
      const enter = () => {
        clearTimeout(hideTimer); clearTimeout(hoverTimer)
        hoverTimer = window.setTimeout(() => {
          if (root.contains(anchor) && anchor.getClientRects().length) open(entry, true)
        }, 350)
      }
      const leave = () => {
        clearTimeout(hoverTimer)
        hideTimer = window.setTimeout(() => { if (active === entry) hide() }, 250)
      }
      const focus = () => { if (active !== entry) open(entry, true) }
      const blur = () => { if (active === entry) hide() }
      const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing) {
          clearTimeout(hoverTimer)
          if (active === entry) {
            event.preventDefault(); event.stopPropagation(); hide()
          }
        }
      }
      anchor.dataset.contextHelpTitle = 'true'
      if (originalTabIndex === null && !anchor.matches('button,summary,a[href]')) anchor.tabIndex = 0
      anchor.setAttribute('aria-describedby', [originalDescription, popup.id].filter(Boolean).join(' '))
      anchor.addEventListener('pointerenter', enter)
      anchor.addEventListener('pointerleave', leave)
      anchor.addEventListener('focus', focus)
      anchor.addEventListener('blur', blur)
      anchor.addEventListener('keydown', escape)
      entry.dispose = () => {
        anchor.removeEventListener('pointerenter', enter); anchor.removeEventListener('pointerleave', leave)
        anchor.removeEventListener('focus', focus); anchor.removeEventListener('blur', blur)
        anchor.removeEventListener('keydown', escape)
        delete anchor.dataset.contextHelpTitle
        if (originalTabIndex === null) anchor.removeAttribute('tabindex'); else anchor.setAttribute('tabindex', originalTabIndex)
        if (originalDescription === null) anchor.removeAttribute('aria-describedby'); else anchor.setAttribute('aria-describedby', originalDescription)
      }
      entries.set(anchor, entry)
      return
    }
    const slot = doc.createElement('span')
    slot.dataset.contextHelp = 'slot'
    slot.className = `context-help-slot context-help-${kind}`
    const trigger = doc.createElement('button')
    trigger.type = 'button'; trigger.className = 'context-help-trigger'
    trigger.setAttribute('aria-label', `Info about ${title}`)
    trigger.setAttribute('aria-haspopup', 'dialog')
    trigger.setAttribute('aria-controls', popup.id)
    trigger.setAttribute('aria-expanded', 'false')
    trigger.draggable = false
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('viewBox', '0 0 20 20'); icon.setAttribute('aria-hidden', 'true')
    icon.setAttribute('focusable', 'false')
    const circle = doc.createElementNS(icon.namespaceURI, 'circle')
    circle.setAttribute('cx', '10'); circle.setAttribute('cy', '10'); circle.setAttribute('r', '7.25')
    const stem = doc.createElementNS(icon.namespaceURI, 'path')
    stem.setAttribute('d', 'M10 9v5')
    const dot = doc.createElementNS(icon.namespaceURI, 'circle')
    dot.setAttribute('cx', '10'); dot.setAttribute('cy', '6'); dot.setAttribute('r', '.75')
    dot.setAttribute('class', 'context-help-icon-dot')
    icon.append(circle, stem, dot)
    trigger.append(icon); slot.append(trigger)
    const suppliedLabel = false
    if (suppliedLabel) anchor.setAttribute('aria-label', title)
    const entry: Entry = { anchor, trigger, slot, title, originalLabel, suppliedLabel,
      originalTabIndex, originalDescription, dispose: () => {} }
    trigger.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); open(entry) })
    trigger.addEventListener('pointerdown', event => event.stopPropagation())
    trigger.addEventListener('dragstart', event => { event.preventDefault(); event.stopPropagation() })
    if (kind === 'chart' && anchor.id === 'roomPlan') {
      const cameraHeading = anchor.closest('.native-design-canvas')?.querySelector('.native-design-canvas-heading')
      if (cameraHeading) cameraHeading.append(slot)
      else anchor.after(slot)
    } else if (kind === 'chart') anchor.after(slot)
    else anchor.append(slot)
    entries.set(anchor, entry)
  }
  function scan() {
    frame = 0
    if (disposed) return
    for (const [anchor, entry] of entries) {
      if (!root.contains(anchor) || entry.slot && (!entry.slot.isConnected ||
        !['tab', 'chart'].some(kind => entry.slot?.classList.contains(`context-help-${kind}`)) && !anchor.contains(entry.slot))) {
        if (active === entry) hide()
        entry.slot?.remove(); entry.dispose(); entries.delete(anchor)
        if (entry.suppliedLabel) anchor.removeAttribute('aria-label')
      } else if (anchor.matches(headingSelector)) {
        const title = cleanText(anchor)
        if (title && title !== entry.title) {
          if (active === entry) hide()
          entry.title = title
          if (entry.slot) entry.trigger.setAttribute('aria-label', `Info about ${title}`)
          if (entry.suppliedLabel) anchor.setAttribute('aria-label', title)
        }
      }
    }
    for (const anchor of root.querySelectorAll<HTMLElement>(headingSelector)) {
      if (anchor.closest('svg,pre') || anchor.closest(owned)) continue
      if (anchor.querySelector('.hp-info-tip,[data-context-help=slot]')) continue
      add(anchor, cleanText(anchor), 'heading')
    }
    for (const anchor of root.querySelectorAll<HTMLElement>(tabSelector))
      add(anchor, anchor.getAttribute('aria-label') ?? normalizeHelpTitle(anchor.textContent ?? ''), 'tab')
    for (const anchor of root.querySelectorAll<HTMLElement>(chartSelector)) {
      if (anchor.closest(owned)) continue
      // A titled chart already has hover/focus help on its title. Keep just one
      // explicit button for untitled diagrams and the interactive plan canvas.
      const titled = anchor.closest('figure,section')?.querySelector('h2,h3,h4,figcaption')
      if (titled && anchor.id !== 'roomPlan') continue
      add(anchor, anchor.getAttribute('aria-label') ?? '', 'chart')
    }
    for (const anchor of root.querySelectorAll<HTMLElement>(panelSelector)) {
      if (anchor.querySelector(headingSelector) || anchor.querySelector(chartSelector) || anchor.querySelector(owned)) continue
      add(anchor, anchor.getAttribute('aria-label') ?? '', 'panel')
    }
  }
  function schedule() { if (!frame && !disposed) frame = requestAnimationFrame(scan) }
  const observer = new MutationObserver(changes => {
    if (changes.some(change => !((change.target instanceof Element ? change.target : change.target.parentElement)?.closest(owned)) &&
      (change.type !== 'childList' || [...change.addedNodes, ...change.removedNodes].some(node => !(node instanceof Element && node.matches(owned)))))) {
      followView()
      schedule()
    }
  })
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] })
  const resize = new ResizeObserver(() => { if (active) place() })
  resize.observe(popup)
  function followView() {
    if (active && (!active.trigger.isConnected || !active.trigger.getClientRects().length)) hide()
    else place()
  }
  window.addEventListener('resize', followView)
  doc.addEventListener('scroll', followView, true)
  const fullscreenChanged = () => hide()
  doc.addEventListener('fullscreenchange', fullscreenChanged)
  root.classList.add('context-help-enabled')
  scan()
  return () => {
    disposed = true; observer.disconnect(); resize.disconnect(); cancelAnimationFrame(frame)
    window.removeEventListener('resize', followView); doc.removeEventListener('scroll', followView, true)
    doc.removeEventListener('fullscreenchange', fullscreenChanged)
    root.classList.remove('context-help-enabled')
    hide(); popup.remove()
    for (const entry of entries.values()) {
      entry.slot?.remove(); entry.dispose()
      if (entry.suppliedLabel) entry.anchor.removeAttribute('aria-label')
    }
    entries.clear()
  }
}
