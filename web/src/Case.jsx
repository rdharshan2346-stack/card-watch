import { FRAUD_LABELS, RULE_LABELS, money, when } from './format.js'

function Travel({ alert }) {
  const minutes = Math.max(1, Math.round(alert.seconds / 60))
  return (
    <div className="travel">
      <strong>{alert.from}</strong>
      <div className="leg">
        <span>{alert.km.toLocaleString('en-IN')} km in {minutes} min</span>
        <i />
        <span>needs {alert.kmh.toLocaleString('en-IN')} km/h; a plane does about 800</span>
      </div>
      <strong>{alert.to}</strong>
    </div>
  )
}

function Amount({ alert, amount }) {
  return (
    <div className="bars">
      <span>Usual for this card</span>
      <b style={{ width: `${Math.max((alert.usual / amount) * 100, 2)}%` }} />
      <span>{money(alert.usual)}</span>
      <span>This payment</span>
      <b className="hot" style={{ width: '100%' }} />
      <span>{money(amount)}</span>
    </div>
  )
}

export default function Case({ item, onReview }) {
  if (!item) return <p className="empty">Alerts appear here. Pick one to look into it.</p>
  return (
    <>
      <h2>{money(item.amount)} at {item.merchant}</h2>
      <p className="sub">{item.card}, {when(item.at)}{item.approved ? '' : ', declined'}</p>

      {item.alerts.map((a) => (
        <div className="reason" key={a.rule}>
          <h3>{RULE_LABELS[a.rule]}</h3>
          {a.rule === 'impossible_travel' ? <Travel alert={a} />
            : a.rule === 'unusual_amount' ? <Amount alert={a} amount={item.amount} />
            : <p>{a.why}</p>}
        </div>
      ))}

      <h3>Just before this, on the same card</h3>
      {item.history.length === 0 ? <p className="sub">Nothing yet.</p> : (
        <table>
          <thead><tr><th>When</th><th>Where</th><th className="num">Amount</th></tr></thead>
          <tbody>
            {[...item.history].reverse().map((t) => (
              <tr key={t.id} className={t.flagged ? 'was-flagged' : ''}>
                <td>{when(t.at)}</td>
                <td>{t.merchant}{t.approved ? '' : ' (declined)'}</td>
                <td className="num">{money(t.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {item.others.length > 0 && (
        <p className="shared">Also flagged at this merchant: {item.others.join(', ')}.</p>
      )}

      <div className="decide">
        {item.verdict ? (
          <p className={(item.verdict === 'fraud') === Boolean(item.truth) ? 'right' : 'wrong'}>
            You said {item.verdict === 'fraud' ? 'fraud' : 'false alarm'}.{' '}
            {item.truth ? `It was fraud: ${FRAUD_LABELS[item.truth]}.` : 'It was an honest payment.'}
          </p>
        ) : (
          <>
            <p>A flag means “check this”, not “this is fraud”. What do you think?</p>
            <button className="fraud" onClick={() => onReview(item.id, 'fraud')}>It’s fraud</button>
            <button onClick={() => onReview(item.id, 'false_alarm')}>False alarm</button>
          </>
        )}
      </div>
    </>
  )
}
