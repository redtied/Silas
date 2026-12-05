// The Pro signing key pair. Run ONCE, on the owner's machine: node scripts/pro-keygen.mjs
// Prints two lines for .env. The public one goes into the browser build, the private one stays in this machine's .env and nowhere else:
// not in the repository, not on the Worker, not in correspondence. If the private one is lost, there is nothing to sign new Pro keys with (issued ones keep
// working). If the private one leaks, anyone can write themselves Pro, and that is cured only by a new pair and a new build.
// The script writes nothing to disk itself: a secret must not end up in a file the owner does not know about.
import { generateKeyPairSync } from 'node:crypto'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
console.log('Paste both lines into .env and close this window: the private key is saved nowhere else.\n')
console.log('SILAS_PRO_PUBKEYS=' + pub)
console.log('SILAS_PRO_PRIVKEY=' + priv)
