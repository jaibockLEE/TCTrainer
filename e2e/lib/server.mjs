// Tiny static server over app/dist: SPA fallback, byte-range support (audio seeking), restartable on the same port.
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.txt': 'text/plain', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/gzip',
}

// The guide videos, captions, posters and PDFs are release assets, not in the build (CI and local builds have none). When a
// /help/ media file is missing, answer with the tiny placeholder of the same kind from e2e/fixtures/help, so every suite that
// opens a guide page gets media that loads (the Help suite itself still checks the page, not the media).
const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'help')
const FIXTURE_FOR = { '.mp4': 'video.mp4', '.vtt': 'captions.vtt', '.pdf': 'doc.pdf', '.jpg': 'poster.jpg' }
function helpFixture(pathname) {
  if (!pathname.startsWith('/help/')) return null
  const name = FIXTURE_FOR[extname(pathname)]
  if (!name) return null
  const full = join(FIXTURES, name)
  try { return statSync(full).isFile() ? { full, size: statSync(full).size } : null } catch { return null }
}

function fileFor(root, pathname) {
  let p = normalize(decodeURIComponent(pathname))
  if (p.endsWith(sep) || p === '.') p = join(p, 'index.html')
  const full = resolve(root, '.' + sep + p)
  if (full !== root && !full.startsWith(root + sep)) return null
  try { return statSync(full).isFile() ? { full, size: statSync(full).size } : null } catch { return null }
}

/**
 * @param {{ log?: { path: string, range: string | undefined }[] }} [opts] `log` collects every request (path and Range header).
 * @returns {Promise<{url: string, port: number, close: () => Promise<void>}>} port 0 picks a free port.
 */
export function startServer(dir, port = 0, { log } = {}) {
  const root = resolve(dir)
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    log?.push({ path: url.pathname, range: req.headers.range })
    let f
    try { f = fileFor(root, url.pathname) } catch { res.writeHead(400); res.end(); return }
    // SPA fallback only for extension-less routes; a missing asset must stay a 404.
    if (!f && !extname(url.pathname)) f = fileFor(root, '/index.html')
    if (!f) f = helpFixture(url.pathname)
    if (!f) { res.writeHead(404); res.end('not found'); return }
    const headers = { 'Content-Type': TYPES[extname(f.full)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' }
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : f.size - Number(m[2])
      let end = m[1] && m[2] ? Number(m[2]) : f.size - 1
      start = Math.max(0, start); end = Math.min(end, f.size - 1)
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${f.size}` }); res.end(); return }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${f.size}`, 'Content-Length': end - start + 1 })
      if (req.method === 'HEAD') { res.end(); return }
      createReadStream(f.full, { start, end }).pipe(res)
      return
    }
    res.writeHead(200, { ...headers, 'Content-Length': f.size })
    if (req.method === 'HEAD') { res.end(); return }
    createReadStream(f.full).on('error', () => res.destroy()).pipe(res)
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port
      ok({
        url: `http://127.0.0.1:${p}`, port: p,
        close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections() }),
      })
    })
  })
}
