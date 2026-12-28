import { useEffect, useRef, useState } from 'react'
import { RULE_LABELS, percent } from './format.js'

const SLIDERS = [
  ['max_tx_in_window', 'Payments allowed in 10 minutes', 2, 12, 1],
  ['max_speed_kmh', 'Fastest believable travel, km/h', 200, 5000, 100],
  ['max_zscore', 'How unusual an amount must be', 1, 10, 0.5],
  ['max_declines_in_window', 'Declines allowed in 10 minutes', 1, 6, 1],
]

function Slider({ name, label, min, max, step, value, onSet }) {
  const [local, setLocal] = useState(value)
  const timer = useRef(null)
  useEffect(() => setLocal(value), [value])
  const change = (event) => {
    const next = Number(event.target.value)
    setLocal(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => onSet(name, next), 250)
  }
  return (
    <label>
      <span>{label}<b>{local}</b></span>
      <input type="range" min={min} max={max} step={step} value={local} onChange={change} />
    </label>
  )
}

export default function Rules({ rules, score, onSet }) {
  return (
    <>
      <h2>Rules</h2>
      <p className="sub">Move a slider and every payment is checked again.</p>
      {SLIDERS.map(([name, label, min, max, step]) => (
        <Slider key={name} {...{ name, label, min, max, step, onSet }} value={rules[name]} />
      ))}
      <table>
        <thead><tr><th>Rule</th><th className="num">Fired</th><th className="num">Right</th></tr></thead>
        <tbody>
          {Object.entries(score.rules).map(([name, r]) => (
            <tr key={name}>
              <td>{RULE_LABELS[name]}</td>
              <td className="num">{r.fired}</td>
              <td className="num">{percent(r.fired ? r.right / r.fired : null)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
