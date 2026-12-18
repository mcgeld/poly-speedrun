import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The backend port lives in the repo-root .env (PORT=...), shared with FastAPI.
 * It is read from the file, not process.env, because dev tooling often sets PORT
 * for Vite's own server. API_PORT in the environment overrides it.
 */
function backendPort(): string {
  if (process.env.API_PORT) return process.env.API_PORT
  try {
    const env = readFileSync(resolve(import.meta.dirname, '..', '.env'), 'utf8')
    const match = env.match(/^\s*PORT\s*=\s*(\d+)\s*$/m)
    if (match) return match[1]
  } catch {
    /* no .env: fall through to the default */
  }
  return '8043'
}

// Same routing as nginx on the Pi: /api goes to the backend, everything else is the page.
const proxy = {
  '/api': { target: `http://127.0.0.1:${backendPort()}`, changeOrigin: true },
}

/**
 * Dev-only endpoint for brand.html: POST /__brand/save?name=<asset> writes that one asset into
 * the project. Only the names listed here can be written. Not part of `vite build`.
 */
const BRAND_FILES: Record<string, string> = {
  'favicon.svg': 'public/favicon.svg',
  'icon-512.png': 'public/icon-512.png',
  'icon-192.png': 'public/icon-192.png',
  'apple-touch-icon.png': 'public/apple-touch-icon.png',
  'og-image.png': 'public/og-image.png',
  'markSvg.ts': 'src/brand/markSvg.ts',
}

function brandExport(): Plugin {
  return {
    name: 'brand-export',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__brand/save', (req, res) => {
        const name = new URL(req.url ?? '', 'http://localhost').searchParams.get('name') ?? ''
        const target = Object.hasOwn(BRAND_FILES, name) ? BRAND_FILES[name] : undefined
        if (req.method !== 'POST' || !target) {
          res.statusCode = 400
          res.end('unknown asset')
          return
        }
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          writeFileSync(resolve(import.meta.dirname, target), Buffer.concat(chunks))
          res.end('saved')
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), brandExport()],
  server: { proxy },
  preview: { proxy },
})
