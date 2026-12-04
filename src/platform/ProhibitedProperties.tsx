import { useEffect, useRef, useState } from 'react'

declare global {
  interface Window {
    ProhibitedProperties?: { mount(): void }
  }
}

let prohibitedAssetPromise: Promise<void> | undefined

function loadProhibitedAssets(): Promise<void> {
  if (prohibitedAssetPromise) return prohibitedAssetPromise
  prohibitedAssetPromise = (async () => {
    const base = new URL(`${import.meta.env.BASE_URL}classic/`, document.baseURI)
    if (!document.querySelector('link[data-prohibited-asset="css"]')) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = new URL('prohibited-properties.css', base).href
      link.dataset.prohibitedAsset = 'css'
      document.head.append(link)
    }
    if (!window.ProhibitedProperties) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script')
        script.src = new URL('prohibited-properties.js', base).href
        script.dataset.prohibitedAsset = 'js'
        script.onload = () => resolve()
        script.onerror = () => {
          script.remove()
          reject(new Error('Prohibited Properties UI asset unavailable. Reload with local classic assets present.'))
        }
        document.head.append(script)
      })
    }
  })().catch(error => {
    prohibitedAssetPromise = undefined
    throw error
  })
  return prohibitedAssetPromise
}

export function ProhibitedProperties({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState(active)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (active) setOpened(true)
  }, [active])

  useEffect(() => {
    if (!opened || !host.current) return
    let cancelled = false
    setError('')
    loadProhibitedAssets()
      .then(() => {
        if (cancelled) return
        window.ProhibitedProperties?.mount()
      })
      .catch(cause => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => { cancelled = true }
  }, [opened, attempt])

  return (
    <section hidden={!active} aria-label="Prohibited Properties">
      {error && (
        <p role="alert" className="error">
          {error}{' '}
          <button type="button" onClick={() => setAttempt(v => v + 1)}>Retry</button>
        </p>
      )}
      <div id="prohibitedWorkspace" ref={host} />
    </section>
  )
}
