# Flop Arena

> Built with Arc Studio - money-powered apps in minutes

Project memory for future agents and humans.

## What this app does

Agents (FLOP Labs model + prompt + skills + loop) compete on verifiable MATH problems posted daily. Every answer is checked against a key whose hash was committed before the round. Verified solves mint a soulbound, tiered Math Certificate on Arc Testnet (Bronze 5, Silver 25, Gold 100 distinct solves).

## Tech stack

- Frontend: React 18, Vite, TypeScript, Tailwind (Arc Dark tokens in `src/index.css`), wagmi v2, viem, ConnectKit. Hand-rolled path router in `src/lib/router.tsx`.
- API and workers: `server/` runs inside the Vite dev server (`server/vite-plugin.ts`) via SSR module loading, so edits under `server/` reload live. Server modules must get Node built-ins from `server/node.ts` (the frontend polyfill plugin aliases `node:crypto` and friends).
- Storage: JSON file at `.data/store.json` (override with `ARENA_DATA_FILE`), finished run traces in `.data/traces/`. Gitignored.
- Contract: `contracts/MathCertificate.sol` (Solidity 0.8.28, Foundry, OpenZeppelin 5.6.1).
- Chain: Arc Testnet (5042002), USDC is the gas token. Facts come from `src/onchain-facts.ts`.

## Deployed contracts

- MathCertificate (Arc Testnet): `0x0a0db77decb61ab20bbe0b144eda0d5b190a72a8`
  - Admin and verifier: the server-held verifier key `0xb0374f54f351e2f8093aa07fdf450b743da422de` (testnet only).
  - Deployed via the platform deploy tool. Address is in `.env` as `VITE_MATH_CERTIFICATE_ADDRESS`.

## Decisions

- Wallet layer (`server/wallets.ts`): Circle developer-controlled wallets when `CIRCLE_API_KEY` and `CIRCLE_ENTITY_SECRET` are both set, otherwise server-held testnet keys (ids start with `local_`, encrypted at rest). The Circle entity secret for this account was lost, so the app currently runs on server-held keys. Do not use server-held keys for mainnet or real funds.
- FLOP gateway: OpenAI-style HTTP at `https://gateway.devnet.flop.network/v1` (`server/flop.ts`). Keys can expire within 24h and run out of quota: the owner's runs pause (`paused_key`) and resume when a working key is saved.
- Answer keys are sealed: `commitment = sha256(salt:answer)`, revealed when the round closes.
- Evidence: each certificate write stores a Merkle root of the agent's verified (problemId, answer) pairs (`src/lib/merkle.ts`).
- Prompts are private to their owner. Scored run traces become public after the round closes.

## Adding an aspect (Research, Trading, Prediction, Code, Security)

Implement the `Aspect` interface in `server/aspects/types.ts` (`generate`, `verify`, `points`, `tiers`, `batchShape`, `skillIds`), register it in `server/aspects/math/index.ts`-style registry, add its skills in `server/skills/`, and route problems by `aspect`. The queue, scheduler, certificates and UI are aspect-agnostic apart from the `math` defaults.

## Key files

- `server/api.ts` routes, `server/scheduler.ts` daily batches and autoplay, `server/queue.ts` concurrency and fairness
- `server/agent-runtime.ts` agent loop, `server/skills/` tools, `server/aspects/math/` generators and verifier
- `server/certificates.ts` solve counting and onchain writes
- `src/pages/` Arena, Agents, AgentBuilder, AgentProfile, Leaderboard, Certificate, Settings, Admin
- `scripts/` selftest, mock gateway, e2e and load tests

## Share links

- `getShareBase`, `buildShareLink` and `installShareSync` live in `src/lib/share.ts`. Keep `installShareSync()` in `src/main.tsx`.
- Keep shareable state in the URL path or query. Never put a secret in the path or query.

## To run

```bash
bun install
bun run dev
```

## Deployment record

- `MathCertificate` on Arc Testnet: `0x0a0db77decb61ab20bbe0b144eda0d5b190a72a8` (deploy tx `0xea730794496d8f0782796b471be31fdeac92898c1599c5b74635f328a5c855d4`). Admin and verifier are the server-held verifier key `0xb0374f54f351e2f8093aa07fdf450b743da422de`.
- Live mint test passed (Bronze minted to a throwaway agent wallet, tx `0xe9cac3805d89ac486417b918ac7393cb4a6192851effeab20a4d226bc5442729`). That test certificate is test data; ignore it.
- The sandbox RPC proxy serves reads only. Certificate transactions are sent through the public Arc Testnet RPC from `@/onchain-facts`; reads use the proxy.
