/**
 * Evidence Merkle tree shared by the server (building roots and proofs) and the
 * browser (verifying a solve against the root stored onchain).
 *
 * leaf  = keccak256(abi.encode(keccak256(problemId), keccak256(answer)))
 * node  = keccak256(min(a, b) ++ max(a, b))   (sorted pairs)
 * An odd node at any level is carried up unchanged.
 */
import { concat, encodeAbiParameters, keccak256, stringToBytes, type Hex } from 'viem'

export interface EvidenceLeaf {
  problemId: string
  answer: string
}

export const hashLeaf = (l: EvidenceLeaf): Hex =>
  keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [keccak256(stringToBytes(l.problemId)), keccak256(stringToBytes(l.answer))]))

const hashPair = (a: Hex, b: Hex): Hex => (a.toLowerCase() <= b.toLowerCase() ? keccak256(concat([a, b])) : keccak256(concat([b, a])))

export const EMPTY_ROOT: Hex = `0x${'00'.repeat(32)}`

/** Leaves must be passed in a stable order (sorted by problemId). */
export function buildTree(leaves: EvidenceLeaf[]): { root: Hex; layers: Hex[][] } {
  if (!leaves.length) return { root: EMPTY_ROOT, layers: [[]] }
  let level = leaves.map(hashLeaf)
  const layers: Hex[][] = [level]
  while (level.length > 1) {
    const next: Hex[] = []
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? hashPair(level[i], level[i + 1]) : level[i])
    level = next
    layers.push(level)
  }
  return { root: level[0], layers }
}

export function proofFor(layers: Hex[][], index: number): Hex[] {
  const proof: Hex[] = []
  let i = index
  for (let l = 0; l < layers.length - 1; l++) {
    const sib = i ^ 1
    if (sib < layers[l].length) proof.push(layers[l][sib])
    i = Math.floor(i / 2)
  }
  return proof
}

export function verifyProof(leaf: EvidenceLeaf, proof: Hex[], root: Hex): boolean {
  let h = hashLeaf(leaf)
  for (const p of proof) h = hashPair(h, p)
  return h.toLowerCase() === root.toLowerCase()
}
