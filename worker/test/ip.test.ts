import { describe, expect, it } from 'vitest'
import { clientIp, ipRateKey } from '../ip'

describe('ipRateKey', () => {
  it('keeps IPv4 addresses whole', () => {
    expect(ipRateKey('1.2.3.4')).toBe('1.2.3.4')
    expect(ipRateKey(' 10.0.0.1 ')).toBe('10.0.0.1')
  })

  it('groups IPv6 addresses by their /64 prefix', () => {
    expect(ipRateKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(ipRateKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64')
    expect(ipRateKey('2001:0DB8:0001:0002::1')).toBe('2001:db8:1:2::/64')
    expect(ipRateKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64')
  })

  it('expands :: anywhere, including inside the prefix', () => {
    expect(ipRateKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(ipRateKey('::1')).toBe('0:0:0:0::/64')
    expect(ipRateKey('::')).toBe('0:0:0:0::/64')
    expect(ipRateKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(ipRateKey('2001:db8:1:2:3::')).toBe('2001:db8:1:2::/64')
  })

  it('treats IPv4-mapped IPv6 as the IPv4 address, and handles embedded IPv4 tails', () => {
    expect(ipRateKey('::ffff:1.2.3.4')).toBe('1.2.3.4')
    expect(ipRateKey('0:0:0:0:0:ffff:1.2.3.4')).toBe('1.2.3.4')
    expect(ipRateKey('2001:db8:1:2::1.2.3.4')).toBe('2001:db8:1:2::/64')
  })

  it('uses unparseable input as is (lowercased), so it still gets a bucket', () => {
    expect(ipRateKey('unknown')).toBe('unknown')
    expect(ipRateKey('1::2::3')).toBe('1::2::3')
    expect(ipRateKey('1:2:3')).toBe('1:2:3')
    expect(ipRateKey('2001:DB8:zz::1')).toBe('2001:db8:zz::1')
    expect(ipRateKey('1:2:3:4:5:6:7:8:9')).toBe('1:2:3:4:5:6:7:8:9')
  })

  it('reads CF-Connecting-IP, falling back to one shared bucket', () => {
    expect(clientIp(new Request('https://x.test', { headers: { 'CF-Connecting-IP': '1.2.3.4' } }))).toBe('1.2.3.4')
    expect(clientIp(new Request('https://x.test'))).toBe('unknown')
  })
})
