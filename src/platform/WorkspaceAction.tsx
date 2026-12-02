import type { ButtonHTMLAttributes } from 'react'

type Action = 'undo' | 'redo' | 'reload' | 'save'
const paths: Record<Action, string> = {
  undo: 'M9 5 4 10l5 5M4 10h9a6 6 0 0 1 0 12',
  redo: 'm15 5 5 5-5 5M20 10h-9a6 6 0 0 0 0 12',
  reload: 'M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1',
  save: 'M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8',
}

export function WorkspaceAction({action,label,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{action:Action;label:string}) {
  return <button {...props} type="button" className="workspace-icon-action" aria-label={label} title={label}>
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={paths[action]}/></svg>
  </button>
}
