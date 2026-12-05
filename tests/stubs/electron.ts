// Minimal stand-in for the `electron` module so main-process code that only needs `app.getPath` and `safeStorage` can run under plain Node.
// The "encryption" is a visible marker prefix: enough to prove data goes through the encrypt/decrypt path and that garbage is refused.
export const app = { getPath: (_name: string): string => process.env.SILAS_TEST_DIR ?? '' }
export const safeStorage = {
  isAsyncEncryptionAvailable: async (): Promise<boolean> => true,
  encryptStringAsync: async (text: string): Promise<Buffer> => Buffer.from('ENC1' + text),
  decryptStringAsync: async (data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }> => {
    const text = data.toString()
    if (!text.startsWith('ENC1')) throw new Error('cannot decrypt')
    return { result: text.slice(4), shouldReEncrypt: false }
  },
}
