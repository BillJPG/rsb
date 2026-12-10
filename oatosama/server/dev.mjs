// Local + tunnel server. Mounts every api/<name>.ts that exports `POST` / `GET` (Web Request→Response,
// the same signature Vercel uses), plus Vite in dev or dist/ in production.
import 'dotenv/config'
import express from 'express'
import { readdirSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { tsImport } from 'tsx/esm/api'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const prod = process.env.NODE_ENV === 'production'
const app = express()
app.use(express.raw({ type: '*/*', limit: '5mb' }))

for (const f of readdirSync(path.join(root, 'api')).filter((f) => f.endsWith('.ts') && !f.startsWith('_'))) {
  const name = f.replace(/\.ts$/, '')
  app.all(`/api/${name}`, async (req, res) => {
    try {
      const mod = await tsImport(pathToFileURL(path.join(root, 'api', f)).href, import.meta.url)
      const handler = mod[req.method]
      if (!handler) return res.status(405).send('method not allowed')
      const url = `http://${req.headers.host}${req.originalUrl}`
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : req.body
      // Client IP for the rate limit in api/_guard.ts: a tunnel's own header if present, else the socket.
      // Any client-supplied copy is overwritten so it cannot be spoofed.
      const headers = { ...req.headers, 'x-oato-client-ip': String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? 'unknown') }
      const webReq = new Request(url, { method: req.method, headers, body })
      const out = await handler(webReq)
      res.status(out.status)
      out.headers.forEach((v, k) => res.setHeader(k, v))
      res.send(Buffer.from(await out.arrayBuffer()))
    } catch (e) {
      console.error(e) // details stay in the server log; callers (maybe over a tunnel) only see a generic message
      res.status(500).json({ error: 'internal error' })
    }
  })
}

if (prod) {
  app.use(express.static(path.join(root, 'dist')))
  app.get('/{*splat}', (_req, res) => res.sendFile(path.join(root, 'dist', 'index.html')))
} else {
  const { createServer } = await import('vite')
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' })
  app.use(vite.middlewares)
}
const port = Number(process.env.PORT ?? 5173)
app.listen(port, () => console.log(`Oatosama on http://localhost:${port}`))
