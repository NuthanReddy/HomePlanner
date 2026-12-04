import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError, errorMessage, platformApi, type AccountSession, type Challenge, type Jobs, type ProjectRecord } from './api'
import { AnalysisTabs } from './AnalysisTabs'
import { NativeWorkspace, type NativeDraftCache, type AppliedWorkspaceState } from './NativeWorkspace'
import { NativeDesign, type NativeDesignCache } from './NativeDesign'
import { AIPlans } from './AIPlans'
import type { PlannerApi } from '../domain/project/planner-api'
import { DesignStorage, type DesignStorageState } from './DesignStorage'
import { DesignDisciplineTabs } from './DesignDisciplineTabs'
import { ReportWorkspace } from './ReportWorkspace'
import type { SolarResult } from './solar-api'

type Workspace = 'Site' | 'Design' | 'Analyze' | 'Report' | 'Compare'
const workspaces: Workspace[] = ['Site', 'Design', 'Analyze', 'Report', 'Compare']

function SignIn({ onSignedIn }: { onSignedIn: (session: AccountSession) => void }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [resendAt, setResendAt] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [delivery, setDelivery] = useState<'local-inbox' | 'sms' | null>(null)
  const [localCode, setLocalCode] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
  }, [challenge])
  useEffect(() => {
    let active = true
    platformApi.delivery().then(value => { if (active) setDelivery(value) })
      .catch(failure => { if (active) setError(errorMessage(failure)) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!challenge) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [challenge])

  async function sendCode() {
    setBusy(true); setError('')
    try {
      const next = await platformApi.challenge(phone)
      setChallenge(next); setCode(''); setLocalCode(''); setNow(Date.now())
      setResendAt(Date.now() + next.resend_after * 1000)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  async function readLocalCode() {
    if (!challenge?.local_inbox_ticket) return
    setBusy(true); setError('')
    try { setLocalCode(await platformApi.localCode(challenge.local_inbox_ticket)) }
    catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!challenge) { await sendCode(); return }
    setBusy(true); setError('')
    try { onSignedIn(await platformApi.verify(challenge.challenge_id, code)) }
    catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  const countdown = Math.max(0, Math.ceil((resendAt - now) / 1000))
  return <main className="account-page">
    <h1>HomePlanner</h1>
    <form onSubmit={submit} className="account-form">
      <h2>{challenge ? 'Verify your phone' : 'Sign in to your projects'}</h2>
      {delivery === 'local-inbox' && <p role="status">Local development: simulated OTP delivery. No SMS is sent and phone ownership is not verified. Use a fictional valid-format number such as +12025550123.</p>}
      <p>{challenge ? delivery === 'local-inbox' ? 'Open the local inbox, then enter its random code.' : 'Enter the code sent by SMS.' : 'Use your phone number with its country code.'}</p>
      {challenge?.local_inbox_ticket && <div>
        <button type="button" disabled={busy} onClick={readLocalCode}>Open local OTP inbox</button>
        {localCode && <p role="status">Simulated local code: <strong>{localCode}</strong></p>}
      </div>}
      <label htmlFor="sign-in-value">{challenge ? 'Verification code' : 'Phone number'}</label>
      {challenge
        ? <input ref={input} id="sign-in-value" autoComplete="one-time-code" inputMode="numeric"
            pattern="[0-9]{6}" maxLength={6} required value={code}
            aria-describedby={error ? 'sign-in-error' : undefined}
            onChange={event => setCode(event.target.value)} disabled={busy} />
        : <input ref={input} id="sign-in-value" type="tel" autoComplete="tel" placeholder="+ country code and number"
            maxLength={32} required value={phone}
            aria-describedby={error ? 'sign-in-error' : undefined}
            onChange={event => setPhone(event.target.value)} disabled={busy} />}
      {error && <p id="sign-in-error" role="alert" className="error">{error}</p>}
      <button className="primary" disabled={busy || delivery === null}>{busy ? 'Please wait...' : challenge ? 'Verify' : delivery === 'local-inbox' ? 'Create local code' : 'Send code'}</button>
      {challenge && <div className="actions">
        <button type="button" disabled={busy} onClick={() => { setChallenge(null); setCode(''); setLocalCode(''); setError('') }}>Change phone</button>
        <button type="button" disabled={busy || countdown > 0} onClick={sendCode}>
          {countdown > 0 ? `Resend in ${countdown}s` : 'Resend code'}
        </button>
      </div>}
    </form>
  </main>
}

function ProjectWorkspace({ project, name, onNameDraft, csrf, onUpdate, onBack, nativeCache, designCache }: {
  project: ProjectRecord; name: string; onNameDraft: (name: string) => void
  csrf: string; onUpdate: (project: ProjectRecord) => void; onBack: () => void
  nativeCache: NativeDraftCache
  designCache: NativeDesignCache
}) {
  const [designPlanner,setDesignPlanner]=useState<PlannerApi|null>(null)
  const [designStorage,setDesignStorage]=useState<DesignStorageState|null>(null)
  const cfdContext=useMemo(()=>({projectId:project.id,csrf,
    designVersion:designStorage?.projectId===project.id?designStorage.version:null,
    blocked:!designStorage||designStorage.projectId!==project.id||designStorage.blocked}),
  [project.id,csrf,designStorage])
  const [solarResult,setSolarResult]=useState<SolarResult|null>(null)
  const [applied,setApplied]=useState<AppliedWorkspaceState>({record:null,evaluation:null,blocked:true})
  const [workspace, setWorkspace] = useState<Workspace>('Site')
  const [tab, setTab] = useState('Layout')
  const [study, setStudy] = useState('Solar')
  const [reportTab, setReportTab] = useState('Drawings')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(name === project.name ? 'Saved' : 'Unsaved name')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [jobsOpen, setJobsOpen] = useState(false)
  const [jobs, setJobs] = useState<Jobs | null>(null)
  const [jobsError, setJobsError] = useState('')
  const [actionHost,setActionHost]=useState<HTMLDivElement|null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setStatus('Saving...')
    try {
      const saved = await platformApi.rename(project, name, csrf)
      onUpdate(saved); onNameDraft(saved.name); setStatus('Saved'); setConflict(false)
    } catch (failure) {
      setError(errorMessage(failure)); setStatus('Not saved')
      setConflict(failure instanceof ApiError && failure.status === 409)
    } finally { setBusy(false) }
  }
  async function reload() {
    setBusy(true); setError('')
    try {
      onUpdate(await platformApi.project(project.id)); setConflict(false)
      setStatus('Server version reloaded; your name draft is retained')
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  async function toggleJobs() {
    const opening = !jobsOpen
    setJobsOpen(opening)
    if (!opening) return
    setJobs(null); setJobsError('')
    try { setJobs(await platformApi.jobs(project.id)) }
    catch (failure) { setJobsError(errorMessage(failure)) }
  }
  const tabs = workspace === 'Design'
    ? ['Layout', 'AI Plans', 'Structure', 'Elevations', 'Plumbing', 'Drainage', 'Electrical', 'Review']
    : workspace === 'Analyze' ? ['Solar', 'Light', 'Materials', 'Airflow', 'Pressure / CFD', 'Thermal & energy', 'Ergonomics', 'Costs', 'Utilization']
    : workspace === 'Report' ? ['Drawings', 'Document Package', 'Schedules', 'Exports'] : []
  return <div className="project-layout">
    <header className="project-header">
      <strong>HomePlanner</strong>
      <form className="project-name" onSubmit={save}>
        <label className="visually-hidden" htmlFor="project-name">Project name</label>
        <input id="project-name" value={name} maxLength={150} required disabled={busy}
          onChange={event => { onNameDraft(event.target.value); setStatus('Unsaved name') }} />
        <button disabled={busy || name === project.name}>Save name</button>
      </form>
      <span role="status">{status}</span>
      <div ref={setActionHost} className="project-quick-actions" role="group" aria-label="Workspace history and Design save"/>
      <button aria-expanded={jobsOpen} aria-controls="project-jobs" onClick={toggleJobs}>Jobs</button>
    </header>
    {error && <div className="workspace-error" role="alert">{error}
      {conflict && <button disabled={busy} onClick={reload}>Reload server version; keep draft</button>}
    </div>}
    <nav className="project-nav" aria-label="Project workspaces">
      <button onClick={onBack} disabled={busy}>My projects</button>
      {workspaces.map(item => <button key={item} aria-current={workspace === item ? 'page' : undefined}
        onClick={() => { setWorkspace(item); window.requestAnimationFrame(() => heading.current?.focus()) }}>{item}</button>)}
    </nav>
    <main className={`project-workspace${workspace==='Site'?' site-workspace':workspace==='Analyze'?' analysis-workspace':''}`}>
      {tabs.length > 0 && <nav className="local-tabs" aria-label={`${workspace} sections`}>
        {tabs.map(item => <button key={item}
          aria-current={(workspace === 'Design' ? tab : workspace === 'Report' ? reportTab : study) === item ? 'page' : undefined}
          onClick={() => workspace === 'Design' ? setTab(item) : workspace === 'Report' ? setReportTab(item) : setStudy(item)}>{item}</button>)}
      </nav>}
      <div className={workspace==='Site'||workspace==='Analyze'?'visually-hidden':'workspace-tools'}>
        <h1 ref={heading} tabIndex={-1}>{workspace}</h1>
      </div>
      <NativeWorkspace id={project.id} csrf={csrf} workspace={workspace} study={study} cache={nativeCache} planner={designPlanner} onAppliedChange={setApplied} onSolarResultChange={setSolarResult}/>
      <DesignStorage id={project.id} csrf={csrf} cache={designCache} planner={designPlanner} onStateChange={setDesignStorage} actionHost={actionHost}>
        {savedDocumentText=><div hidden={workspace!=='Design'||tab!=='Layout'}>
          <NativeDesign cache={designCache} projectName={project.name} savedDocumentText={savedDocumentText} onPlannerChange={setDesignPlanner} record={applied.record} evaluation={applied.evaluation} blocked={applied.blocked}/>
        </div>}
      </DesignStorage>
      <AIPlans projectId={project.id} csrf={csrf} planner={designPlanner} active={workspace==='Compare'||workspace==='Design'&&tab==='AI Plans'}
        onUse={()=>{setWorkspace('Design');setTab('Layout')}}/>
      <DesignDisciplineTabs planner={designPlanner} activeTab={workspace==='Design'?tab.toLowerCase():''}
        onNavigate={next=>{setWorkspace('Design');setTab(next.charAt(0).toUpperCase()+next.slice(1))}}/>
      <AnalysisTabs planner={designPlanner} activeTab={workspace==='Analyze'?study:''}
        cfdContext={cfdContext}
        airflowContext={applied.record?{record:applied.record,csrf,blocked:applied.blocked}:null}
        solarSource={applied.record?{record:applied.record,result:solarResult,blocked:applied.blocked}:null}
        onNavigate={()=>{setWorkspace('Design');setTab('Layout')}}/>
      <ReportWorkspace planner={designPlanner} projectName={project.name} active={workspace==='Report'} activeTab={reportTab}
        onOpenDesign={()=>{setWorkspace('Design');setTab('Layout')}}/>
    </main>
    {jobsOpen && <aside id="project-jobs" className="jobs-panel" aria-labelledby="jobs-heading">
      <div className="actions"><h2 id="jobs-heading">Jobs</h2><button onClick={() => setJobsOpen(false)}>Close</button></div>
      {jobsError ? <p role="alert" className="error">{jobsError}</p>
        : jobs ? <p>{jobs.reason}</p> : <p role="status">Loading jobs...</p>}
    </aside>}
  </div>
}

export function PlatformApp() {
  const [account, setAccount] = useState<AccountSession | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [records, setRecords] = useState<ProjectRecord[]>([])
  const [selected, setSelected] = useState<ProjectRecord | null>(null)
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [offset, setOffset] = useState(0)
  const nativeCache=useRef<NativeDraftCache>(new Map())
  const designCaches=useRef(new Map<string,NativeDesignCache>())
  if(selected&&!designCaches.current.has(selected.id))designCaches.current.set(selected.id,{document:null})

  async function restore() {
    setLoading(true); setError('')
    try { setAccount(await platformApi.session()) }
    catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) setError(errorMessage(failure))
    } finally { setLoading(false) }
  }
  useEffect(() => { void restore() }, [])
  useEffect(() => {
    if (!account) return
    let active = true
    setBusy(true); setError('')
    platformApi.projects(offset).then(items => { if (active) setRecords(items) })
      .catch(failure => { if (active) setError(errorMessage(failure)) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [account, offset])

  async function create() {
    if (!account) return
    setBusy(true); setError('')
    try {
      const project = await platformApi.create(account.csrf_token)
      setRecords(previous => [project, ...previous]); setSelected(project)
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  async function logout() {
    if (!account) return
    setBusy(true); setError('')
    try {
      await platformApi.logout(account.csrf_token)
      setAccount(null); setRecords([]); setSelected(null); setNameDrafts({}); setOffset(0)
      nativeCache.current.clear()
      designCaches.current.clear()
    } catch (failure) { setError(errorMessage(failure)) }
    finally { setBusy(false) }
  }
  if (loading) return <main className="account-page"><h1>HomePlanner</h1><p role="status">Checking sign-in...</p></main>
  if (!account && error) return <main className="account-page"><h1>HomePlanner</h1>
    <p role="alert" className="error">{error}</p><button onClick={restore}>Retry connection</button></main>
  if (!account) return <SignIn onSignedIn={setAccount} />
  return <>
    {selected ? <ProjectWorkspace key={selected.id} project={selected} csrf={account.csrf_token} nativeCache={nativeCache.current} designCache={designCaches.current.get(selected.id)!}
      name={nameDrafts[selected.id] ?? selected.name}
      onNameDraft={draft => setNameDrafts(previous => ({ ...previous, [selected.id]: draft }))}
      onUpdate={next => { setSelected(next); setRecords(previous => previous.map(item => item.id === next.id ? next : item)) }}
      onBack={() => setSelected(null)} />
      : <main className="projects-page">
          <header className="projects-header"><h1>My projects</h1>
            <div className="projects-header-actions">
              <button className="primary" onClick={create} disabled={busy}>New project</button>
              <button onClick={logout} disabled={busy}>Sign out</button>
            </div>
          </header>
          {error && <p role="alert" className="error">{error}</p>}
          {busy && <p role="status">Loading...</p>}
          {!busy && !error && records.length === 0 && <p>No projects yet. Create one to begin.</p>}
          <ul className="project-list">{records.map(record => <li key={record.id}>
            <button onClick={() => setSelected(record)}><strong>{record.name}</strong>
              <span>Last saved {new Date(record.updated_at * 1000).toLocaleString()}</span></button>
          </li>)}</ul>
          {(offset > 0 || records.length >= 50) && <nav className="project-pagination" aria-label="Project pages">
            {offset > 0 && <button disabled={busy} onClick={() => setOffset(previous => Math.max(0, previous - 50))}>Previous</button>}
            {records.length >= 50 && <button disabled={busy} onClick={() => setOffset(previous => previous + 50)}>Next</button>}
          </nav>}
        </main>}
  </>
}
