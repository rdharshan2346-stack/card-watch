import { useCallback, useEffect, useRef, useState } from 'react'

export default function useMonitor() {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('connecting')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const socket = useRef(null)

  useEffect(() => {
    setStatus('connecting')
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${location.host}/ws`)
    socket.current = ws
    let done = false
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.type === 'state') {
        setData(message)
        setStatus('live')
      } else if (message.type === 'error') {
        setError(message.text)
      } else if (message.type === 'full') {
        done = true
        setStatus('full')
      }
    }
    ws.onclose = () => !done && setStatus('lost')
    return () => {
      done = true
      ws.close()
    }
  }, [attempt])

  const send = useCallback((message) => {
    setError('')
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(message))
    }
  }, [])

  return { data, status, error, send, reconnect: () => setAttempt((n) => n + 1) }
}
