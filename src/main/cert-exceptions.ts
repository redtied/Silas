// TLS overrides are explicit, process-local and limited to the exact certificate and error.
import { X509Certificate } from 'node:crypto'

const OVERRIDABLE = new Set(['ERR_CERT_AUTHORITY_INVALID', 'ERR_CERT_COMMON_NAME_INVALID', 'ERR_CERT_DATE_INVALID'])
export function certificateErrorName(error: string): string { return error.replace(/^net::/, '') }
export function certificateDigest(data: string): string {
  try { return new X509Certificate(data).fingerprint256.replace(/:/g, '').toLowerCase() } catch { return '' }
}
export function eligibleCertificateException(error: string, digest: string): boolean {
  return OVERRIDABLE.has(certificateErrorName(error)) && /^[a-f0-9]{64}$/.test(digest)
}

export class CertificateExceptions {
  private mm = new Map<number, Set<string>>()
  private key(hostName: string, digest: string, error: string): string {
    return JSON.stringify([hostName.toLowerCase(), digest, certificateErrorName(error)])
  }
  allow(profileNumber: number, hostName: string, digest: string, error: string): boolean {
    if (!Number.isSafeInteger(profileNumber) || profileNumber <= 0 || !hostName || !eligibleCertificateException(error, digest)) return false
    let ss = this.mm.get(profileNumber)
    if (!ss) this.mm.set(profileNumber, (ss = new Set()))
    ss.add(this.key(hostName, digest, error))
    return true
  }
  has(profileNumber: number, hostName: string, digest: string, error: string): boolean {
    return eligibleCertificateException(error, digest) && !!this.mm.get(profileNumber)?.has(this.key(hostName, digest, error))
  }
  forgetProfile(profileNumber: number): void { this.mm.delete(profileNumber) }
}

// Include the HTTPS endpoint (with nondefault port) rather than only the DNS name.
export function hostForException(url: string): string {
  try { const u = new URL(url); return u.protocol === 'https:' ? u.host : '' } catch { return '' }
}
