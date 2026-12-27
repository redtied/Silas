// Network access in wallet unit tests is a test failure.
export default class SignClient {
  static async init(): Promise<never> { throw new Error('WalletConnect network must not run in unit tests') }
}
