// The no-server demo: the Python rule engine runs here, in a background thread.
import bridge from './browser.py?raw'
import rules from '../../rules.json?raw'
import engine from '../../monitor/engine.py?raw'
import evaluate from '../../monitor/evaluate.py?raw'
import session from '../../monitor/session.py?raw'
import simulator from '../../monitor/simulator.py?raw'

let demo = null

async function start(base) {
  const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide/pyodide.mjs`)
  const python = await loadPyodide({ indexURL: `${base}pyodide/` })
  const files = {
    'rules.json': rules,
    'browser.py': bridge,
    'monitor/__init__.py': '',
    'monitor/engine.py': engine,
    'monitor/evaluate.py': evaluate,
    'monitor/session.py': session,
    'monitor/simulator.py': simulator,
  }
  python.FS.mkdirTree('/app/monitor')
  for (const [name, text] of Object.entries(files)) python.FS.writeFile(`/app/${name}`, text)
  python.runPython('import sys; sys.path.insert(0, "/app")')
  demo = python.pyimport('browser')
  self.postMessage(demo.state())
  setInterval(() => {
    const next = demo.tick()
    if (next) self.postMessage(next)
  }, 1000)
}

self.onmessage = ({ data }) => {
  if (data.type === 'start') {
    start(data.base).catch((error) => {
      console.error(error)
      self.postMessage(JSON.stringify({ type: 'failed' }))
    })
  } else if (demo) {
    self.postMessage(demo.handle(JSON.stringify(data)))
  }
}
