import "server-only";
import { createHmac } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";

/**
 * The client's IP address as reported by the hosting platform, or null when
 * it cannot be trusted. Vercel sets `x-forwarded-for` to the connecting
 * client's address, replacing anything the client sent. A comma-separated
 * chain means the header passed through proxies we cannot vouch for, so it
 * is ignored (the same rule Better Auth applies to its own rate limits).
 */
export function clientIpFromHeaders(headers: Headers): string | null {
  const value = headers.get("x-forwarded-for");
  if (!value) return null;
  const hops = value
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  return hops.length === 1 ? normalizeIp(hops[0]!) : null;
}

/**
 * Canonical address for rate limiting, or null if `ip` is not an address.
 * IPv4-mapped IPv6 becomes plain IPv4. Other IPv6 clients usually control a
 * whole /64, so they are grouped by that prefix rather than per address.
 */
export function normalizeIp(ip: string): string | null {
  if (isIPv4(ip)) return ip;

  const address = ip.split("%")[0]!;
  if (!isIPv6(address)) return null;
  const groups = ipv6Groups(address);
  if (!groups) return null;

  const isMapped =
    groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isMapped) {
    const [high, low] = [groups[6]!, groups[7]!];
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address (dotted IPv4 tail allowed). */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  const tail: number[] = [];

  const dotted = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    const octets = dotted[1]!.split(".").map(Number);
    if (!isIPv4(dotted[1]!)) return null;
    tail.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!);
    text = text.slice(0, -dotted[1]!.length);
    if (!text.endsWith("::")) text = text.slice(0, -1);
  }

  const parse = (part: string) =>
    part === "" ? [] : part.split(":").map((group) => parseInt(group, 16));
  const halves = text.split("::");
  const width = 8 - tail.length;
  if (halves.length > 2) return null;

  if (halves.length === 1) {
    const groups = parse(halves[0]!);
    return groups.length === width ? [...groups, ...tail] : null;
  }
  const head = parse(halves[0]!);
  const rest = parse(halves[1]!);
  const zeros = width - head.length - rest.length;
  if (zeros < 1) return null;
  return [...head, ...new Array<number>(zeros).fill(0), ...rest, ...tail];
}

/**
 * A stable identifier for a client address that cannot be turned back into
 * the address (raw IPs are never stored). Unknown addresses share one bucket.
 */
export function clientFingerprint(key: Buffer, ip: string | null): string {
  if (!ip) return "unknown";
  return createHmac("sha256", key).update(ip).digest("base64url").slice(0, 22);
}
