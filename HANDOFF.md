# HANDOFF: arc_flop-arena

Updated 2026-12-01.

## State

- Imported from Arc Studio. Goal now: one agent solves one Arena problem on real FLOP compute.
- PC setup: Bun 1.3.14 (`npm i -g bun@1.3.14`; add `npm prefix -g` to PATH in Git Bash).
- Passed 12-01: `test:math`, `forge test` 49/49, `test:e2e` on the mock gateway.
- Failing 12-01 (not fixed): `typecheck` (Arc Studio script `scripts/compass-deploy.ts` imports a missing package);
  lint errors in that script and in `server/node.ts`, `server/skills/index.ts`.
- Live 12-01: Arena's default gateway `gateway.devnet.flop.network` does not connect. `api.flop.network/v1/models` and
  `gateway.testnet.flop.network/v1/models` answer 200. Miner `flop.ultimateprod.com` answers 401 without a session
  (host up; inference not tested). Testnet wallet: 5.69 FLOP.
- No real FLOP call made from Arena. Cost per question: not measured.
- Verifier key for the deployed contract lives in Arc Studio's `.data/`, not in git.

## Waiting for Hiếu

- Approval of the proof run (LLM, tool calling, tools, limits).
