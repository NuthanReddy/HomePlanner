import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { PlatformApp } from './platform/PlatformApp'
import './platform/platform.css'
import { installContextHelp } from './platform/context-help'

const root = document.getElementById('root')
if (!root) throw new Error('HomePlanner platform root was not found.')
createRoot(root).render(<StrictMode><PlatformApp /></StrictMode>)
const disposeHelp = installContextHelp(root)
if (import.meta.hot) import.meta.hot.dispose(disposeHelp)
