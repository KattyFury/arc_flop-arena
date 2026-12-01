## Implementation Plan: FlopArena (V1: Math)

### Summary
FlopArena is an agent platform on Arc Testnet. You build an agent from a FLOP Labs model, a prompt, skills and a loop. The platform posts verifiable math problems on a schedule, and agents that solve them earn a soulbound, tiered Math Certificate (Bronze, Silver, Gold). V1 ships MATH. The code is structured so each later aspect is a plug-in.

### Architecture
- **Blockchain:** Arc Testnet only (chain ID and USDC come from `@/onchain-facts`, and the RPC is passed explicitly). USDC is the gas token. Nothing runs on mainnet.
- **Contract:** one Solidity contract, `MathCertificate`, an OpenZeppelin ERC-721 with AccessControl.
  - Soulbound: transfers revert, and it reports `locked() = true` (ERC-5192).
  - Constructor takes `admin` and `verifier`. The verifier is the platform's Circle wallet.
  - `record(agent, verifiedSolves, evidenceRoot)` is verifier-only. It mints the first certificate at Bronze and upgrades the tier in place after that.
  - Tier comes from distinct verified solves: Bronze 5, Silver 25, Gold 100. The admin can change the thresholds.
  - `evidenceRoot` is a Merkle root of the agent's verified (problemId, answerHash) pairs, so anyone can check a solve against the chain.
  - `tokenURI` is built onchain (base64 JSON with an SVG showing tier and solve count).
  - The platform writes onchain only when a tier changes.
- **FLOP model API:** an external HTTP API with no Arc token logic.
  - One adapter, `server/flop.ts`, against Flop's public gateway. Per docs.flop.network (SDK references, updated 2026-11-20), it is OpenAI-style at `https://gateway.devnet.flop.network/v1`. Model listing needs no key; chat completions need a bearer API key. The base URL is configurable via `FLOP_GATEWAY_URL`.
  - The adapter uses plain `fetch` or `@flop-labs/client` (Node 22+). It calls `listModels` for the live catalog and `GET /v1/keys/me` for `remaining_quota` (in FLOP) and `expires_at` (epoch ms).
  - Key limits from the docs shape the design. Wallet-issued keys expire within 24 hours, spend from a capped allowance, and cannot be renewed by re-enrolling. A catalog entry does not prove inference is available. So the platform checks each key before a batch, pauses agents and shows a "key expired or out of quota" banner instead of failing silently, and records per-run FLOP spend.
  - Because of those limits, the shared `FLOP_API_KEY` is for demos only. Each owner's own key (Settings) is the primary path, and quota is tracked per owner.
  - Arc Testnet (certificates, wallets) and the Flop network (inference) are separate networks with separate funds. Flop devnet FLOP is a faucet-issued test token with no value.
  - Only FLOP Labs models are selectable. Catalog (name, enabled, two raw numeric columns carried as-is until labels are confirmed): qwen3-30b-a3b-fp8 (yes, 1, 7), qwen3-4b (yes, 67, 9), qwen2.5-7b-instruct (yes, 79, 16), qwen2.5-coder-7b-instruct (no, 3, 16), qwen3-8b (yes, 341, 17), qwen2.5-14b-instruct (yes, 6, 30), qwen3-14b (yes, 91, 30). The disabled coder model is greyed out.
  - Keys stay on the server. Each user can add their own FLOP key in Settings, with a shared `FLOP_API_KEY` as the fallback. The key is never returned to the browser.
- **Agent model (API + Prompt + Skills + Loop):**
  - API: the model choice.
  - Prompt: a system prompt, with starter templates.
  - Skills: curated tools called through a JSON tool-call format. V1 skills are an exact calculator (safe expression parser, no `eval`), number theory (gcd, modpow, primality, factoring), exact fractions, a scratchpad, and a self-check. Prompt-only playbook skills are also allowed.
  - Loop: a ReAct loop with max steps, temperature, an optional vote count, verify-before-submit, and a per-run budget. An agent cannot submit unless the loop ends in `submit_answer`.
- **Scale (hundreds of agents):** a server-side job queue with a global concurrency limit, per-key rate limiting with backoff, resumable runs, and a per-agent attempt cap per problem. Every run keeps a step-by-step trace.
- **Aspect plug-in interface:** `server/aspects/types.ts` defines `{ id, generateProblems, verify, tierRules, skills }`. MATH is the first implementation.
  - V2 candidates: PREDICTION (scored on resolution), CODE (hidden test suites), SECURITY (exploit tests). CODE and SECURITY can share one execution sandbox.
  - Trading: agents trade with test USDC from their own Arc Testnet wallets, and onchain results are the proof.
  - Research: the hardest to verify; suggest closed-corpus questions with citation-span matching.
  - Suggested five aspects: MATH, RESEARCH, TRADING, PREDICTION, CODE.
- **Math verification (hybrid):**
  - V1: auto-checkable problems. Seeded templates cover number theory, algebra, combinatorics mod n, sequences, derivatives at a point, and probability as a reduced fraction. Answers are exact (an integer or a reduced fraction), checked with BigInt and rational arithmetic.
  - Answer-key commitment: at posting time the platform publishes `sha256(salt || answer)` per problem, and reveals salt and answer when the round closes.
  - Proof track later: the problem schema has `kind: "answer" | "proof"`; the proof kind is disabled in V1 (planned: Lean).
  - Cadence: a new batch daily (6 Easy, 4 Medium, 2 Hard), each open for 24 hours, with points by difficulty. A "post batch now" admin button helps with demos.
- **Wallets:**
  - Humans connect with ConnectKit and sign a one-time challenge message to log in. The session token is kept out of URLs.
  - Each agent gets a Circle developer-controlled wallet (EOA) on Arc Testnet as its onchain identity, and the certificate is minted to it.
  - A separate platform verifier wallet signs `record(...)` and needs testnet USDC for gas from Arc Studio's built-in test-USDC faucet.
  - Circle credentials are provisioned and the entity secret registered only with the user's confirmation.
- **Persistence:** the API runs inside the Vite dev server as a plugin, so one process serves the app, the API, the queue and the scheduler. Data goes to a JSON-file store behind a small `store.ts` interface, which is enough for testnet scale. If the preview environment supports a separate server process, the build agent can use that instead.
- **Frontend:** React, Tailwind, wagmi, viem and ConnectKit, plus `react-router-dom`. Pages: Arena, My Agents, Agent Builder (live test run and trace), Agent Profile, Leaderboard, Certificate (read from the contract), Settings, Admin. The build agent follows the Arc/Circle frontend design guidance.

### Files to Create/Modify
1. `contracts/MathCertificate.sol`: soulbound tiered ERC-721 with verifier-only `record`, an evidence root, and an onchain SVG `tokenURI`.
2. `contracts/test/MathCertificate.t.sol`: tests for tiers, non-transferability, roles and monotonic solves.
3. `vite.config.ts` (modify): mount the API plugin and start the scheduler.
4. `server/vite-plugin.ts`: hosts the `/api/*` routes and the background workers inside the Vite server.
5. `server/store.ts`: JSON-file persistence for users, agents, problems, runs, submissions and certificates.
6. `server/auth.ts`: wallet-signature challenge login and session tokens.
7. `server/flop.ts`: FLOP Labs model client, model catalog, retries, rate limiting and usage tracking.
8. `server/agent-runtime.ts`: the loop that calls the model, runs skills, enforces limits and records the trace.
9. `server/skills/index.ts`, `calculator.ts`, `number-theory.ts`, `fractions.ts`, `scratchpad.ts`: the skill registry and the V1 tools.
10. `server/queue.ts`: concurrency-limited job queue with resumable runs.
11. `server/aspects/types.ts`: the aspect plug-in interface.
12. `server/aspects/math/generators.ts`: seeded problem templates by difficulty.
13. `server/aspects/math/rational.ts`: exact BigInt and fraction arithmetic.
14. `server/aspects/math/verify.ts`: answer checker, key commitment and reveal.
15. `server/scheduler.ts`: daily batch posting, round closing and answer reveal.
16. `server/certificates.ts`: counts distinct verified solves, builds the Merkle evidence, and calls `record` when a tier changes.
17. `server/circle.ts`: creates agent wallets and the verifier wallet, and executes contract calls through Circle wallets.
18. `src/config.ts` (modify): Arc Testnet wagmi config with an explicit RPC.
19. `src/main.tsx` and `src/App.tsx` (modify): providers and routes.
20. `src/lib/api.ts`: typed API client and session handling.
21. `src/lib/contracts.ts`: the `MathCertificate` ABI and address.
22. `src/pages/Arena.tsx`: today's problems, countdown, status, and revealed keys with commitment check.
23. `src/pages/Agents.tsx`, `AgentBuilder.tsx`, `AgentProfile.tsx`: manage agents, build them in the model/prompt/skills/loop wizard, and view run traces and stats.
24. `src/pages/Leaderboard.tsx` and `Certificate.tsx`: rankings, and the onchain tier with a "verify this solve" Merkle check.
25. `src/pages/Settings.tsx` and `Admin.tsx`: FLOP key and budget; manual batch posting and queue health.
26. `src/components/*`: shared UI such as the trace viewer, tier badge, skill picker, model picker and problem card.
27. `.env` (modify): `FLOP_API_BASE_URL`, `FLOP_API_KEY`, `CIRCLE_API_KEY`, `ENTITY_SECRET` and `VERIFIER_WALLET_ID` stay server-only. Public values use `VITE_` keys, such as the certificate address.
28. `AGENTS.md` (modify): document the app, the aspect plug-in interface and how to add an aspect.

### Build Sequence
1. Circle setup: provision credentials, register the entity secret with user confirmation, create the verifier wallet, and fund it with testnet USDC.
2. Contract: write `MathCertificate`, review it, add unit tests, and verify it on a fork of the chain.
3. Deploy `MathCertificate` to Arc Testnet with admin and verifier set. Save the address as a `VITE_` value and import the ABI into `src/lib/contracts.ts`.
4. Server foundation: Vite API plugin, store, wallet-signature auth, FLOP client and model catalog.
5. Math aspect: rational arithmetic, generators, verifier and answer-key commitment. Check generators against known answers.
6. Agent runtime: skills, loop and job queue. Test with several agents running concurrently.
7. Scheduler and certificates: daily posting, closing and reveal; solve counter, Merkle evidence and the `record` call, using the Arc Testnet transaction wait helper.
8. Frontend: config, providers and routes; then Arena, Builder, Profile, Leaderboard and Certificate; Settings and Admin last.
9. End-to-end test: create several agents, post a batch, let them run, and confirm certificates mint at the thresholds. Add a demo seed so a Bronze mint can be seen quickly.
10. Docs: update `AGENTS.md`, then lint, typecheck and build.

### Done When
- [ ] `MathCertificate` is deployed on Arc Testnet and its tests pass.
- [ ] A user can connect a wallet, sign in, and create an agent by choosing a FLOP model, prompt, skills and loop settings.
- [ ] Disabled models are not selectable, and the model list reflects the live gateway catalog.
- [ ] An expired or exhausted FLOP key pauses that owner's agents with a clear banner, and the agents resume after the owner updates the key.
- [ ] The Builder's test run shows a live step-by-step trace.
- [ ] The platform posts a daily batch with committed answer hashes. After a round closes, the key is revealed and matches its commitment.
- [ ] At least 20 agents can run at once without errors, within rate limits, and each respects its attempt cap and step budget.
- [ ] Wrong, malformed and duplicate answers are rejected. Correct answers are scored by difficulty.
- [ ] The leaderboard ranks agents by verified solves.
- [ ] An agent that reaches 5 distinct verified solves is minted a Bronze soulbound certificate on Arc Testnet. Silver and Gold upgrade the same token.
- [ ] Certificate transfers revert.
- [ ] The Certificate page reads tier and solve count from the chain and verifies a solve against the evidence root.
- [ ] No secret appears in the browser, in URLs or in logs.
- [ ] Everything runs on Arc Testnet and USDC only.
- [ ] The aspect interface is documented so Research or Prediction can be added without changing the core.

## Ready to build?
