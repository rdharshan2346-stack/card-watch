import { useEffect, useRef, useState } from 'react'
import Case from './Case.jsx'
import Rules from './Rules.jsx'
import { RULE_LABELS, money, percent, when } from './format.js'
import useMonitor, { IN_BROWSER } from './useMonitor.js'

export default function App() {
  const { data, status, error, send, reconnect } = useMonitor()
  const [picked, setPicked] = useState(null)
  const seenVersion = useRef(0)
  const detail = useRef(null)

  // keep the case you are reading on screen, even when newer alerts arrive
  useEffect(() => {
    if (!data) return
    const rulesChanged = seenVersion.current !== data.version
    seenVersion.current = data.version
    setPicked((current) => {
      const fresh = current && data.alerts.find((a) => a.id === current.id)
      // under new rules the old reasons may be wrong, so do not keep them
      return fresh || (rulesChanged ? null : current) || data.alerts[0] || null
    })
  }, [data])

  if (!data) {
    return (
      <main className="wait">
        <h1>Card Watch</h1>
        <p>{status === 'full' ? 'The demo is full. Try again in a few minutes.'
          : status === 'lost' ? (IN_BROWSER ? 'Could not start the demo.' : 'Could not connect.')
          : IN_BROWSER ? 'Starting the demo… the first visit takes a few seconds.' : 'Starting the demo…'}</p>
        {status !== 'connecting' && <button onClick={reconnect}>Try again</button>}
      </main>
    )
  }

  const { score } = data
  const pick = (alert) => {
    setPicked(alert)
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => detail.current.scrollIntoView({ block: 'start' }))
    }
  }

  return (
    <main>
      <header>
        <div>
          <h1>Card Watch</h1>
          <p>Checks made-up card payments as they arrive and flags the odd ones.</p>
        </div>
        <button onClick={() => send({ type: 'pause', paused: !data.paused })}>
          {data.paused ? 'Resume payments' : 'Pause payments'}
        </button>
      </header>

      {status === 'lost' && (
        <p className="notice">Connection lost. <button onClick={reconnect}>Start again</button></p>
      )}
      {error && <p className="notice">{error}</p>}
      {data.finished && <p className="notice">The demo has ended. Reload the page to start over.</p>}

      <dl className="score">
        <div><dt>Payments checked</dt><dd>{score.checked.toLocaleString('en-IN')}</dd></div>
        <div><dt>Alerts that were real fraud</dt><dd>{percent(score.precision)}</dd></div>
        <div><dt>Fraud payments caught</dt><dd>{percent(score.recall)}</dd></div>
        <div><dt>Fraud cases caught</dt><dd>{score.episodes_caught} of {score.episodes}</dd></div>
      </dl>

      <div className="columns">
        <section className="queue">
          <h2>Alerts</h2>
          <ul>
            {data.alerts.map((a) => (
              <li key={a.id}>
                <button className={picked?.id === a.id ? 'row on' : 'row'} onClick={() => pick(a)}>
                  <span>{a.card}</span>
                  <b>{money(a.amount)}</b>
                  <em>{a.alerts.map((x) => RULE_LABELS[x.rule]).join(', ')}</em>
                  <small>{data.reviewed[a.id] ? 'checked' : when(a.at)}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="case" ref={detail}>
          <Case item={picked && { ...picked, ...data.reviewed[picked.id] }} onReview={(id, verdict) => send({ type: 'review', id, verdict })} />
        </section>

        <section className="side">
          <Rules rules={data.rules} score={score}
            onSet={(name, value) => send({ type: 'rules', values: { [name]: value } })} />
          <h2>Latest payments</h2>
          <ul className="feed">
            {data.latest.map((t) => (
              <li key={t.id} className={t.flagged ? 'was-flagged' : ''}>
                <span>{t.merchant}</span><span>{money(t.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <footer>Demo only. Every card, shop and payment is invented, and the fraud was planted on purpose so the rules can be scored.</footer>
    </main>
  )
}
