/**
 * Everything that differs between networks lives here, so a later mainnet move is one file.
 * Testnet only for now. Any value can still be overridden with its environment variable.
 */
export const NETWORK = {
  name: 'testnet',
  /** Public page, install scripts, certificate service and the anonymous counters. */
  hub: 'https://arena.0xhieu.xyz',
  /** MathCertificate on Arc Testnet (chain 5042002). */
  certificate: '0x75027bb9976bb4f800e990e6b104dca46c61a9d8' as `0x${string}`,
  arcExplorer: 'https://explorer.testnet.arc.io',
  flopRpc: 'wss://testnet.flop.network',
  flopExplorer: 'https://testnet.flopscan.io',
  offerFeed: 'https://flopmesh.com/api/session-offers?limit=500',
}
