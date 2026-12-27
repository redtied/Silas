import type { Profile, FingerprintOptions, FingerprintValues } from "../shared/ipc"
import { tr } from "../shared/i18n"
export const fingerprintOptions = (): FingerprintOptions => ({ screens: [], gpus: [], base2: [], languages: [], cores: [], memory: [], timezones: [], templates: [] })
export const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
/** Preview reports native system settings, not a generated browser identity. */
export function fingerprintValues(_profile: Profile): FingerprintValues {
  const system = tr("fp.src.system")
  return { seedHex: "-", languages: system, languagesSource: "system", screen: system, cores: system, memory: system, gpu: system, timezone: systemTimezone(), timezoneSource: "system", summary: { ok: true, lines: [] } }
}
