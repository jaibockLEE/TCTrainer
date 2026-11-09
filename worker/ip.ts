// Client addresses for rate limiting.

/** The caller's address as Cloudflare reports it ('unknown' when absent, e.g. in tests: one shared bucket). */
export const clientIp = (request: Request) => request.headers.get('CF-Connecting-IP') || 'unknown'

const HEXTET = /^[0-9a-f]{1,4}$/
const DOTTED = /^\d{1,3}(\.\d{1,3}){3}$/

/**
 * The bucket an address is rate limited under: the full address for IPv4, the /64 prefix for IPv6
 * (one subscriber line or host usually owns a whole /64, so per-address limits are trivial to dodge
 * there). IPv4-mapped IPv6 (::ffff:1.2.3.4) counts as the IPv4 address. Anything unparseable is used
 * as is (lowercased), so it still gets its own bucket.
 */
export function ipRateKey(ip: string): string {
  const s = ip.trim().toLowerCase()
  if (!s.includes(':')) return s
  const addr = s.split('%')[0]!
  const mapped = /^::(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr) ?? /^(?:0{1,4}:){5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(addr)
  if (mapped) return mapped[1]!
  const halves = addr.split('::')
  if (halves.length > 2) return s
  const part = (t: string | undefined) => {
    const g = t ? t.split(':') : []
    // An embedded IPv4 tail fills the last two groups (it never reaches the /64 prefix).
    if (g.length && DOTTED.test(g[g.length - 1]!)) g.splice(g.length - 1, 1, '0', '0')
    return g
  }
  const head = part(halves[0])
  const tail = halves.length === 2 ? part(halves[1]) : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return s
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  if (!groups.every((g) => HEXTET.test(g))) return s
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/64'
}
