export const mathCertificateAbi = [
  {
    type: 'function',
    name: 'certificateOf',
    stateMutability: 'view',
    inputs: [{ name: 'agent', type: 'address' }],
    outputs: [
      { name: 'tokenId', type: 'uint256' },
      {
        name: 'cert',
        type: 'tuple',
        components: [
          { name: 'solves', type: 'uint32' },
          { name: 'tier', type: 'uint8' },
          { name: 'updatedAt', type: 'uint64' },
          { name: 'evidenceRoot', type: 'bytes32' },
        ],
      },
    ],
  },
  { type: 'function', name: 'tokenURI', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'string' }] },
  { type: 'function', name: 'locked', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] },
] as const

/** Decode the fully onchain tokenURI into its JSON metadata and SVG image. */
export function decodeTokenUri(uri: string): { name: string; description: string; image: string; attributes: Array<{ trait_type: string; value: string | number }> } | null {
  try {
    const prefix = 'data:application/json;base64,'
    if (!uri.startsWith(prefix)) return null
    const json = JSON.parse(atob(uri.slice(prefix.length))) as { name: string; description: string; image: string; attributes: Array<{ trait_type: string; value: string | number }> }
    return json
  } catch {
    return null
  }
}
