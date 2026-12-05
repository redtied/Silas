// Device database: CONSISTENT hardware sets for Windows profiles. Before, screen, GPU, cores and memory were picked from the seed INDEPENDENTLY, giving
// combinations that don't exist in nature: an office 1366x768 monitor next to an RTX 3060 and 16 cores. Anti-bot systems cross-check such pairs (a weak
// GPU doesn't come with a 4K monitor, a laptop with an iGPU has no 2560x1440 at two cores, etc.), and here every row is one plausible machine.
//
// HONEST ABOUT THE ORIGIN. These are typical configurations of mass-market PCs and laptops 2018-2024, put together from well-known specs, not captured from
// specific devices. Real captures are added here as rows: the collector design/collector-devices.html gives values from a live machine
// (screen, GPU, cores, memory), just add them to this list and they start being issued to new profiles.
//
// HOW IT IS WIRED. A new profile in "Anti-detect" mode gets a database row id (fp.baza) once at creation and stores it, so
// the profile's fingerprint doesn't change between updates (old profiles have no id, they live by the old seed scheme, so sites that
// already saw them don't see "another computer"). The id can be chosen manually in the profile's "Fingerprint" section.
//
// Chrome caps deviceMemory at 8 GB (spec), so the database has nothing above 8. Windows taskbar height is 40 px on most machines.

export interface DeviceDbEntry {
  id: string
  nameText: string
  screen: { width: number; height: number }
  gpu: [string, string]
  cores: number // navigator.hardwareConcurrency
  memory: number // navigator.deviceMemory
}

const NV = (mm: string): [string, string] => ['Google Inc. (NVIDIA)', `ANGLE (NVIDIA, NVIDIA GeForce ${mm} Direct3D11 vs_5_0 ps_5_0, D3D11)`]
const AMD = (mm: string): [string, string] => ['Google Inc. (AMD)', `ANGLE (AMD, ${mm} Direct3D11 vs_5_0 ps_5_0, D3D11)`]
const INTEL = (mm: string): [string, string] => ['Google Inc. (Intel)', `ANGLE (Intel, ${mm} Direct3D11 vs_5_0 ps_5_0, D3D11)`]

export const DEVICE_DB: DeviceDbEntry[] = [
  // --- office PCs and old laptops: integrated graphics, few cores ---
  { id: 'office-uhd630-4', nameText: 'Office PC · Intel UHD 630 · 4 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) UHD Graphics 630'), cores: 4, memory: 8 },
  { id: 'office-uhd630-6', nameText: 'Office PC · Intel UHD 630 · 6 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) UHD Graphics 630'), cores: 6, memory: 8 },
  { id: 'office-uhd730-12', nameText: 'Office PC · Intel UHD 730 · 12 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) UHD Graphics 730'), cores: 12, memory: 8 },
  { id: 'office-uhd770-16', nameText: 'PC · Intel UHD 770 · 16 cores', screen: { width: 2560, height: 1440 }, gpu: INTEL('Intel(R) UHD Graphics 770'), cores: 16, memory: 8 },
  { id: 'laptop-uhd620-4', nameText: 'Laptop · Intel UHD 620 · 4 cores · 1366×768', screen: { width: 1366, height: 768 }, gpu: INTEL('Intel(R) UHD Graphics 620'), cores: 4, memory: 4 },
  { id: 'laptop-uhd620-8', nameText: 'Laptop · Intel UHD 620 · 8 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) UHD Graphics 620'), cores: 8, memory: 8 },
  { id: 'laptop-hd-2', nameText: 'Laptop · Intel HD 4600 · 4 cores · 1366×768', screen: { width: 1366, height: 768 }, gpu: INTEL('Intel(R) HD Graphics 4600'), cores: 4, memory: 4 },
  { id: 'laptop-irisxe-8', nameText: 'Laptop · Intel Iris Xe · 8 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) Iris(R) Xe Graphics'), cores: 8, memory: 8 },
  { id: 'laptop-irisxe-12', nameText: 'Laptop · Intel Iris Xe · 12 cores', screen: { width: 1920, height: 1080 }, gpu: INTEL('Intel(R) Iris(R) Xe Graphics'), cores: 12, memory: 8 },
  { id: 'laptop-ryzen-8', nameText: 'Laptop · AMD Radeon Graphics (Ryzen) · 8 cores', screen: { width: 1920, height: 1080 }, gpu: AMD('AMD Radeon(TM) Graphics'), cores: 8, memory: 8 },
  { id: 'laptop-ryzen-12', nameText: 'Laptop · AMD Radeon Graphics (Ryzen) · 12 cores', screen: { width: 1920, height: 1080 }, gpu: AMD('AMD Radeon(TM) Graphics'), cores: 12, memory: 8 },
  // --- gaming laptops and PCs: discrete GPU ---
  { id: 'gtx1050ti-4', nameText: 'Gaming laptop · GTX 1050 Ti · 8 cores', screen: { width: 1920, height: 1080 }, gpu: NV('GTX 1050 Ti'), cores: 8, memory: 8 },
  { id: 'gtx1650-12', nameText: 'Gaming laptop · GTX 1650 · 12 cores', screen: { width: 1920, height: 1080 }, gpu: NV('GTX 1650'), cores: 12, memory: 8 },
  { id: 'gtx1650-8', nameText: 'PC · GTX 1650 · 8 cores', screen: { width: 1920, height: 1080 }, gpu: NV('GTX 1650'), cores: 8, memory: 8 },
  { id: 'gtx1060-8', nameText: 'PC · GTX 1060 6GB · 8 cores', screen: { width: 1920, height: 1080 }, gpu: NV('GTX 1060 6GB'), cores: 8, memory: 8 },
  { id: 'gtx1660s-12', nameText: 'PC · GTX 1660 SUPER · 12 cores', screen: { width: 1920, height: 1080 }, gpu: NV('GTX 1660 SUPER'), cores: 12, memory: 8 },
  { id: 'rtx2060-12', nameText: 'PC · RTX 2060 · 12 cores', screen: { width: 1920, height: 1080 }, gpu: NV('RTX 2060'), cores: 12, memory: 8 },
  { id: 'rtx3050-8', nameText: 'Laptop · RTX 3050 · 8 cores', screen: { width: 1920, height: 1080 }, gpu: NV('RTX 3050 Laptop GPU'), cores: 8, memory: 8 },
  { id: 'rtx3060-12', nameText: 'PC · RTX 3060 · 12 cores', screen: { width: 1920, height: 1080 }, gpu: NV('RTX 3060'), cores: 12, memory: 8 },
  { id: 'rtx3060-16-2k', nameText: 'PC · RTX 3060 · 16 cores · 2560×1440', screen: { width: 2560, height: 1440 }, gpu: NV('RTX 3060'), cores: 16, memory: 8 },
  { id: 'rtx3070-16-2k', nameText: 'PC · RTX 3070 · 16 cores · 2560×1440', screen: { width: 2560, height: 1440 }, gpu: NV('RTX 3070'), cores: 16, memory: 8 },
  { id: 'rtx4060-16', nameText: 'PC · RTX 4060 · 16 cores', screen: { width: 1920, height: 1080 }, gpu: NV('RTX 4060'), cores: 16, memory: 8 },
  { id: 'rtx4070-20-2k', nameText: 'PC · RTX 4070 · 20 cores · 2560×1440', screen: { width: 2560, height: 1440 }, gpu: NV('RTX 4070'), cores: 20, memory: 8 },
  { id: 'rx580-8', nameText: 'PC · Radeon RX 580 · 8 cores', screen: { width: 1920, height: 1080 }, gpu: AMD('AMD Radeon RX 580 Series'), cores: 8, memory: 8 },
  { id: 'rx5700xt-12-2k', nameText: 'PC · Radeon RX 5700 XT · 12 cores · 2560×1440', screen: { width: 2560, height: 1440 }, gpu: AMD('AMD Radeon RX 5700 XT'), cores: 12, memory: 8 },
  { id: 'rx6600-12', nameText: 'PC · Radeon RX 6600 · 12 cores', screen: { width: 1920, height: 1080 }, gpu: AMD('AMD Radeon RX 6600'), cores: 12, memory: 8 },
  { id: 'rx6700xt-16-2k', nameText: 'PC · Radeon RX 6700 XT · 16 cores · 2560×1440', screen: { width: 2560, height: 1440 }, gpu: AMD('AMD Radeon RX 6700 XT'), cores: 16, memory: 8 },
]

/** Database row by id; if there is none (removed from the list) - undefined, and the profile lives by the old seed scheme. */
// Ids an older version wrote into profiles (transliterated prefixes) still resolve to the same machine.
const legacyId = (id: string): string => id.replace(/^office-/, 'office-').replace(/^laptop-/, 'laptop-')
export const fromDb = (id: unknown): DeviceDbEntry | undefined => (typeof id === 'string' ? DEVICE_DB.find((hh) => hh.id === legacyId(id)) : undefined)
/** Row for a NEW profile: by seed, so one seed always gives one machine. */
export const fromDbBySeed = (seed: number): DeviceDbEntry => DEVICE_DB[(seed >>> 0) % DEVICE_DB.length]
