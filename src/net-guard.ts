import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF koruması: bir host'un DNS çözümü özel/yerel/ayrılmış bir aralığa düşüyorsa taranmaz.
 * API girişte host adını doğrular; burası DNS sonrası (ve her yönlendirme adımında) ikinci kapıdır.
 */

type Cidr4 = readonly [base: number, bits: number];

const ip4ToInt = (ip: string): number => ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
const cidr = (base: string, bits: number): Cidr4 => [ip4ToInt(base), bits];

const BLOCKED_V4: readonly Cidr4[] = [
  cidr('0.0.0.0', 8), // "bu ağ"
  cidr('10.0.0.0', 8), // RFC1918
  cidr('100.64.0.0', 10), // CGNAT
  cidr('127.0.0.0', 8), // loopback
  cidr('169.254.0.0', 16), // link-local + bulut metadata (169.254.169.254)
  cidr('172.16.0.0', 12), // RFC1918
  cidr('192.0.0.0', 24), // IETF protokol atamaları
  cidr('192.0.2.0', 24), // TEST-NET-1
  cidr('192.88.99.0', 24), // 6to4 relay
  cidr('192.168.0.0', 16), // RFC1918
  cidr('198.18.0.0', 15), // kıyaslama testleri
  cidr('198.51.100.0', 24), // TEST-NET-2
  cidr('203.0.113.0', 24), // TEST-NET-3
  cidr('224.0.0.0', 4), // multicast
  cidr('240.0.0.0', 4), // ayrılmış + 255.255.255.255
];

function inCidr4(ip: number, [base, bits]: Cidr4): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (base & mask);
}

export function isPrivateIPv4(ip: string): boolean {
  const n = ip4ToInt(ip);
  return BLOCKED_V4.some((c) => inCidr4(n, c));
}

/** IPv6'yı 8 adet 16 bitlik gruba açar (gömülü IPv4 sonekini de destekler). */
function expandIPv6(ip: string): number[] | null {
  const raw = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
  let text = raw;
  if (v4Tail?.[1]) {
    const n = ip4ToInt(v4Tail[1]);
    text = `${raw.slice(0, -v4Tail[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const parse = (s: string): number[] => (s ? s.split(':').map((h) => Number.parseInt(h, 16)) : []);
  const left = parse(head);
  const right = tail === undefined ? [] : parse(tail);
  const fill = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<number>(Math.max(fill, 0)).fill(0), ...right];
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

export function isPrivateIPv6(ip: string): boolean {
  const g = expandIPv6(ip);
  if (!g) return true; // ayrıştırılamayan adres: temkinli davran
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, h7 = 0, h8 = 0] = g;
  const embeddedV4 = `${h7 >> 8}.${h7 & 0xff}.${h8 >> 8}.${h8 & 0xff}`;
  const allZeroPrefix = a === 0 && b === 0 && c === 0 && d === 0 && e === 0;
  if (allZeroPrefix && f === 0 && h7 === 0 && (h8 === 0 || h8 === 1)) return true; // :: ve ::1
  if (allZeroPrefix && f === 0xffff) return isPrivateIPv4(embeddedV4); // IPv4-mapped ::ffff:a.b.c.d
  if (a === 0x64 && b === 0xff9b) return isPrivateIPv4(embeddedV4); // NAT64 64:ff9b::/96
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0x0db8) return true; // dokümantasyon
  if (a === 0x2002) return isPrivateIPv4(`${b >> 8}.${b & 0xff}.${c >> 8}.${c & 0xff}`); // 6to4
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip.replace(/^\[|\]$/g, ''));
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) return isPrivateIPv6(ip);
  return true;
}

export type Resolver = (hostname: string) => Promise<readonly string[]>;

const systemResolver: Resolver = async (hostname) => (await lookup(hostname, { all: true, verbatim: true })).map((r) => r.address);

export interface HostGuard {
  /** Host herkese açık bir adrese çözülüyorsa null, değilse Türkçe ret nedeni döner. */
  readonly checkHost: (hostname: string) => Promise<string | null>;
  readonly checkUrl: (url: string) => Promise<string | null>;
}

const BLOCKED_HOSTNAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i;

/** Sonuçlar süreç boyunca önbelleklenir (aynı host için tekrar DNS sorgusu yok). */
export function createHostGuard(resolve: Resolver = systemResolver): HostGuard {
  const cache = new Map<string, Promise<string | null>>();
  const evaluate = async (host: string): Promise<string | null> => {
    if (BLOCKED_HOSTNAME.test(host)) return `Yerel ağ adı taranamaz: ${host}`;
    if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) {
      return isPrivateIp(host) ? `Özel/ayrılmış IP adresi taranamaz: ${host}` : null;
    }
    try {
      const addresses = await resolve(host);
      if (addresses.length === 0) return `DNS kaydı yok: ${host}`;
      const bad = addresses.find(isPrivateIp);
      return bad ? `Host özel/ayrılmış bir adrese çözülüyor (${host} -> ${bad})` : null;
    } catch (err) {
      return `DNS çözümlenemedi: ${host} (${err instanceof Error ? err.message : String(err)})`;
    }
  };
  const checkHost = (hostname: string): Promise<string | null> => {
    const host = hostname.toLowerCase().replace(/\.$/, '');
    const cached = cache.get(host);
    if (cached) return cached;
    const result = evaluate(host);
    cache.set(host, result);
    return result;
  };
  const checkUrl = async (url: string): Promise<string | null> => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return `Geçersiz URL: ${url}`;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return `Yalnızca http(s): ${parsed.protocol}`;
    if (parsed.username || parsed.password) return 'URL içinde kimlik bilgisi kabul edilmez';
    return checkHost(parsed.hostname);
  };
  return { checkHost, checkUrl };
}

/** Tarama motorunun paylaşılan koruması. */
export const hostGuard: HostGuard = createHostGuard();

export class SsrfBlockedError extends Error {
  constructor(reason: string) {
    super(`SSRF koruması: ${reason}`);
    this.name = 'SsrfBlockedError';
  }
}
