import {
  clientIp,
  displayIp,
  edgeIpHeaders,
  isLocalIp,
  isLoopbackIp,
  normaliseIp,
} from './client-ip';

describe('clientIp', () => {
  it('unwraps IPv4-mapped IPv6 and ports', () => {
    expect(normaliseIp('::ffff:49.37.10.2')).toBe('49.37.10.2');
    expect(normaliseIp('49.37.10.2:5123')).toBe('49.37.10.2');
  });
  it('treats loopback and private ranges as local', () => {
    for (const ip of [
      '::1',
      '127.0.0.1',
      '10.0.3.4',
      '192.168.1.9',
      '172.20.0.1',
    ])
      expect(isLocalIp(ip)).toBe(true);
    expect(isLocalIp('49.37.10.2')).toBe(false);
  });
  it('keeps a public req.ip', () => {
    expect(clientIp({ ip: '49.37.10.2', headers: {} })).toBe('49.37.10.2');
  });
  it('falls back to the first public x-forwarded-for entry', () => {
    expect(
      clientIp({
        ip: '10.0.0.5',
        headers: { 'x-forwarded-for': '10.0.0.9, 103.21.244.12, 10.0.0.5' },
      }),
    ).toBe('103.21.244.12');
  });
  it('returns the loopback when nothing better exists', () => {
    expect(clientIp({ ip: '::1', headers: {} })).toBe('::1');
  });
});

describe('clientIp behind an edge that names the caller', () => {
  // Render: Cloudflare, then Render's proxy. One trusted hop leaves req.ip on
  // a Cloudflare address that changes between requests.
  const viaRender = {
    ip: '104.22.17.40',
    headers: {
      'x-forwarded-for': '1.2.3.4, 49.37.10.2, 104.22.17.40',
      'cf-connecting-ip': '49.37.10.2',
      'true-client-ip': '49.37.10.2',
    },
  };

  it("uses Cloudflare's header on Render", () => {
    expect(clientIp(viaRender, { RENDER: 'true' })).toBe('49.37.10.2');
  });
  it('ignores the header off Render, where anyone could send it', () => {
    expect(clientIp(viaRender, {})).toBe('104.22.17.40');
  });
  it('uses the header CLIENT_IP_HEADER names, and only that one', () => {
    const req = {
      ip: '10.0.0.5',
      headers: { 'x-real-client': '49.37.10.9', 'cf-connecting-ip': '1.2.3.4' },
    };
    expect(clientIp(req, { CLIENT_IP_HEADER: 'X-Real-Client' })).toBe(
      '49.37.10.9',
    );
    expect(edgeIpHeaders({ CLIENT_IP_HEADER: 'a, B' })).toEqual(['a', 'b']);
    expect(edgeIpHeaders({ RENDER: 'true', CLIENT_IP_HEADER: 'a' })).toEqual([
      'a',
    ]);
  });
  it('falls back when the header is missing or not an address', () => {
    expect(
      clientIp({ ip: '49.37.10.2', headers: {} }, { RENDER: 'true' }),
    ).toBe('49.37.10.2');
    expect(
      clientIp(
        { ip: '49.37.10.2', headers: { 'cf-connecting-ip': 'nonsense' } },
        { RENDER: 'true' },
      ),
    ).toBe('49.37.10.2');
    expect(
      clientIp(
        { ip: '49.37.10.2', headers: { 'cf-connecting-ip': '10.1.2.3' } },
        { RENDER: 'true' },
      ),
    ).toBe('49.37.10.2');
  });
});

describe('loopback addresses are never shown or stored as the caller', () => {
  it('recognises 127.x, ::1 and ::', () => {
    expect(isLoopbackIp('127.0.0.1')).toBe(true);
    expect(isLoopbackIp('127.0.1.1')).toBe(true);
    expect(isLoopbackIp('::1')).toBe(true);
    expect(isLoopbackIp('::')).toBe(true);
    expect(isLoopbackIp('49.36.10.2')).toBe(false);
    expect(isLoopbackIp('10.0.0.4')).toBe(false);
  });

  it('displays nothing for a loopback string, the address otherwise', () => {
    expect(displayIp('::ffff:127.0.0.1')).toBeUndefined();
    expect(displayIp('::1')).toBeUndefined();
    expect(displayIp('::ffff:49.36.10.2')).toBe('49.36.10.2');
    expect(displayIp(undefined)).toBeUndefined();
  });
});
