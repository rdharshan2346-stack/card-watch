import { useCallback, useEffect, useRef, useState } from 'react'

// "static" builds run the Python in the browser; normal builds talk to the server.
export const IN_BROWSER = import.meta.env.MODE === 'static'

function connect(onMessage, onClose) {
  if (IN_BROWSER) {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => onMessage(JSON.parse(event.data))
    worker.onerror = onClose
    worker.postMessage({ type: 'start', base: new URL(import.meta.env.BASE_URL, location.href).href })
    return { send: (message) => worker.postMessage(message), close: () => worker.terminate() }
  }
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const ws = new WebSocket(`${scheme}://${location.host}/ws`)
  ws.onmessage = (event) => onMessage(JSON.parse(event.data))
  ws.onclose = onClose
  return {
    send: (message) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message)),
    close: () => ws.close(),
  }
}

export default function useMonitor() {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('connecting')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const link = useRef(null)

  useEffect(() => {
    setStatus('connecting')
    let done = false
    const onMessage = (message) => {
      if (done) return
      if (message.type === 'state') {
        setData(message)
        setStatus('live')
      } else if (message.type === 'error') {
        setError(message.text)
      } else if (message.type === 'full' || message.type === 'failed') {
        done = true
        setStatus(message.type === 'full' ? 'full' : 'lost')
      }
    }
    link.current = connect(onMessage, () => !done && setStatus('lost'))
    return () => {
      done = true
      link.current.close()
    }
  }, [attempt])

  const send = useCallback((message) => {
    setError('')
    link.current?.send(message)
  }, [])

  return { data, status, error, send, reconnect: () => setAttempt((n) => n + 1) }
}
