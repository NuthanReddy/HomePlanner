import { useEffect, useRef, useState, type FormEvent } from 'react'
import { errorMessage, platformApi, type AccountSession, type Challenge } from './api'

export function SignIn({ onSignedIn }: { onSignedIn: (session: AccountSession) => void }) {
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
  return (
    <main className="account-page">
      <h1>HomePlanner</h1>
      <form onSubmit={submit} className="account-form">
        <h2>{challenge ? 'Verify your phone' : 'Sign in to your projects'}</h2>
        {delivery === 'local-inbox' && (
          <p role="status">
            Local development: simulated OTP delivery. No SMS is sent and phone ownership is not verified. Use a fictional valid-format number such as +12025550123.
          </p>
        )}
        <p>
          {challenge
            ? delivery === 'local-inbox'
              ? 'Open the local inbox, then enter its random code.'
              : 'Enter the code sent by SMS.'
            : 'Use your phone number with its country code.'}
        </p>
        {challenge?.local_inbox_ticket && (
          <div>
            <button type="button" disabled={busy} onClick={readLocalCode}>Open local OTP inbox</button>
            {localCode && <p role="status">Simulated local code: <strong>{localCode}</strong></p>}
          </div>
        )}
        <label htmlFor="sign-in-value">{challenge ? 'Verification code' : 'Phone number'}</label>
        {challenge ? (
          <input
            ref={input}
            id="sign-in-value"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={code}
            aria-describedby={error ? 'sign-in-error' : undefined}
            onChange={event => setCode(event.target.value)}
            disabled={busy}
          />
        ) : (
          <input
            ref={input}
            id="sign-in-value"
            type="tel"
            autoComplete="tel"
            placeholder="+ country code and number"
            maxLength={32}
            required
            value={phone}
            aria-describedby={error ? 'sign-in-error' : undefined}
            onChange={event => setPhone(event.target.value)}
            disabled={busy}
          />
        )}
        {error && <p id="sign-in-error" role="alert" className="error">{error}</p>}
        <button className="primary" disabled={busy || delivery === null}>
          {busy ? 'Please wait...' : challenge ? 'Verify' : delivery === 'local-inbox' ? 'Create local code' : 'Send code'}
        </button>
        {challenge && (
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => { setChallenge(null); setCode(''); setLocalCode(''); setError('') }}>
              Change phone
            </button>
            <button type="button" disabled={busy || countdown > 0} onClick={sendCode}>
              {countdown > 0 ? `Resend in ${countdown}s` : 'Resend code'}
            </button>
          </div>
        )}
      </form>
    </main>
  )
}
