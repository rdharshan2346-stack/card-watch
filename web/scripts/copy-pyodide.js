// Put the Python runtime next to the static build, so no outside CDN is needed.
import { cpSync, mkdirSync } from 'node:fs'

const out = new URL('../dist-static/pyodide/', import.meta.url)
mkdirSync(out, { recursive: true })
for (const name of ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  try {
    cpSync(new URL(`../node_modules/pyodide/${name}`, import.meta.url), new URL(name, out))
  } catch (error) {
    if (!name.startsWith('pyodide.asm.') || name.endsWith('wasm')) throw error
  }
}
