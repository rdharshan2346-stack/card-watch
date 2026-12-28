const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export const money = (value) => rupees.format(value)

// seconds since the start of the demo -> "Day 2, 14:05"
export function when(seconds) {
  const day = Math.floor(seconds / 86400) + 1
  const hh = String(Math.floor(seconds / 3600) % 24).padStart(2, '0')
  const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0')
  return `Day ${day}, ${hh}:${mm}`
}

export const percent = (value) => (value === null ? '–' : `${Math.round(value * 100)}%`)

export const RULE_LABELS = {
  velocity: 'Too many payments',
  impossible_travel: 'Impossible travel',
  unusual_amount: 'Unusual amount',
  repeated_declines: 'Repeated declines',
}

export const FRAUD_LABELS = {
  burst: 'a stolen card used many times quickly',
  clone: 'a copied card used in another city',
  cashout: 'one very large purchase',
  testing: 'someone guessing card details',
  quiet: 'fraud that looks like normal shopping',
}
