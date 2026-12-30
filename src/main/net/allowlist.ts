/**
 * Outbound network guard. Only hosts explicitly declared by a provider's
 * `allowedDomains` (in config) may be contacted. Everything else is refused
 * before a socket is opened. This backs the requirement that the app never
 * phones home to arbitrary domains.
 */

let allowed = new Set<string>()

export function setAllowedDomains(domains: string[]): void {
  allowed = new Set(domains.map((d) => d.toLowerCase().replace(/^\*\./, '')))
}

export function getAllowedDomains(): string[] {
  return [...allowed]
}

export function isAllowedUrl(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
  if (allowed.has(host)) return true
  // allow subdomains of an allowed apex (e.g. api.x.com matches x.com)
  for (const d of allowed) {
    if (host === d || host.endsWith('.' + d)) return true
  }
  return false
}

export function assertAllowedUrl(url: string): void {
  if (!isAllowedUrl(url)) {
    throw new Error(`Bloklandı: icazə verilməyən domenə sorğu (${url}).`)
  }
}
