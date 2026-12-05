// Exceptions for certificate errors. Needed so a user can get online in a hotel or airport: signing in to the Wi-Fi there
// goes through a substituted certificate, and without a bypass the browser looks broken. But a bypass is exactly the hole people get caught on,
// so it is reduced to the minimum:
//  - the key is "profile + host:port": another profile or another site does not get the exception;
//  - lives ONLY in process memory: never written to disk, an app restart wipes everything ("remember forever" does not exist and will not);
//  - set only from our error page after a second confirmation (tabs.ts -> allowCertificate).
export class CertificateExceptions {
  private mm = new Map<number, Set<string>>()

  allow(profileNumber: number, hostName: string): void {
    let ss = this.mm.get(profileNumber)
    if (!ss) this.mm.set(profileNumber, (ss = new Set()))
    ss.add(hostName.toLowerCase())
  }
  has(profileNumber: number, hostName: string): boolean { return !!this.mm.get(profileNumber)?.has(hostName.toLowerCase()) }
  forgetProfile(profileNumber: number): void { this.mm.delete(profileNumber) }
}

// "host:port" from the address; not https means no exception (plain http has no certificate at all)
export function hostForException(url: string): string {
  try { const u = new URL(url); return u.protocol === 'https:' ? u.host : '' } catch { return '' }
}
