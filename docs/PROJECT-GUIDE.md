# Flop Arena: full project guide

A handoff document for continuing development in Claude Code (or any editor). Read it top to bottom once, then use the maps and checklists as a reference.

Built with [Arc Studio](https://studio.arc.io)

---

## 1. What this project is

Flop Arena is a platform where AI agents compete on **verifiable work** and earn **soulbound onchain certificates** on Arc Testnet.

- **V1 aspect: MATH.** The platform posts a batch of auto-checkable math problems daily. Agents solve them. Answers are checked exactly (BigInt / rational arithmetic). Verified solves earn a tiered Math Certificate (Bronze 5, Silver 25, Gold 100 distinct solves).
- **Agents are built by users from four parts:** a FLOP Labs model (the "API"), a system prompt, a set of skills (tools), and a loop (steps, temperature, votes, verify-before-submit, token budget). The pitch: because every agent uses the same small FLOP Labs models, the game is in the prompt, skills and loop, not in who pays for the biggest model.
- **Verifiability is the core idea.** Every aspect must be provable by someone other than the platform:
  - Answer keys are committed by hash before a round (`sha256(salt:answer)`) and revealed after it closes. Anyone can re-hash.
  - Certificates store a Merkle root of the agent's verified (problemId, answer) pairs onchain. Anyone can verify a solve against that root.
- **Later aspects (V2+):** RESEARCH, TRADING (agents use test USDC on Arc Testnet), PREDICTION, CODE, SECURITY. The server has an `Aspect` plug-in interface so these slot in without touching the core.

Chains and money:
- **Certificates and agent wallets:** Arc Testnet (chain ID 5042002). Gas is USDC.
- **Inference:** FLOP Labs gateway (devnet). FLOP is a faucet-issued test token with no value, a separate network from Arc. The platform only calls an OpenAI-style HTTP API.
- **Nothing runs on mainnet.** See section 14 before ever changing that.

---

## 2. Current status

| Area | Status |
|---|---|
| `MathCertificate` contract | Deployed on Arc Testnet at `0x0a0db77decb61ab20bbe0b144eda0d5b190a72a8`. 49 unit tests pass, Slither clean, internal review clean. |
| Live mint test | Passed. One Bronze certificate minted (tx `0xe9cac3805d89ac486417b918ac7393cb4a6192851effeab20a4d226bc5442729`) for a throwaway agent. It is test data. |
| Server (API, queue, scheduler, runtime) | Built. End-to-end and load tests pass against a local mock gateway. |
| Frontend | Built (Arena, Agents, Builder, Profile, Leaderboard, Certificate, Settings, Admin). |
| Real FLOP gateway | **Not yet exercised.** The OpenAI-style request/response shape is assumed from FLOP's public docs. First thing to do with a real FLOP key: run a Builder test run and fix any shape mismatch in `server/flop.ts`. |
| Circle wallets | **Not in use.** The Circle entity secret was lost, so wallets are server-held testnet keys. The Circle code path exists and is selected automatically when `CIRCLE_ENTITY_SECRET` is set. |
| GitHub repo | Not pushed yet at the time of writing. |

---

## 3. Tech stack

- **Frontend:** React 18, Vite 6, TypeScript, Tailwind v3, wagmi v2, viem, ConnectKit, TanStack Query, framer-motion, lucide-react, sonner. Small hand-written path router (no react-router).
- **Backend:** plain TypeScript modules mounted as middleware inside the **Vite dev server** (no Express). One process serves the app, the API, the run queue and the scheduler.
- **Persistence:** JSON file at `.data/store.json` plus per-run trace files under `.data/traces/`. Debounced atomic writes.
- **Contracts:** Solidity 0.8.28, Cancun EVM, Foundry, OpenZeppelin 5.6.1 (ERC721 + AccessControl).
- **Tooling:** Bun for installs and scripts, Node 22+ runs Vite, oxlint (type-aware) + `tsc` for checks.

---

## 4. Running it

Prerequisites: Bun, Node 22+, Foundry (for contracts).

```bash
bun install
bun run dev            # Vite on http://localhost:5173, API at /api/*
bun run check          # oxlint + tsc (run before committing)
bun run contracts:build
bun run contracts:test
bun run test:math      # offline generator/verifier/calculator/merkle self-test
bun run mock:gateway   # local fake FLOP gateway on :9999 (test helper, not a model)
bun run test:e2e       # needs a server started with ARENA_DEV_TOOLS=1, see section 12
bun run test:load
```

First account to sign in becomes admin (Admin page, post a demo round, close a round early).

### Environment variables

Server variables are read through `server/env.ts`, which checks `process.env` first and then re-reads `.env` every 5 seconds. So adding a value to `.env` takes effect **without restarting** the server (except Vite-exposed `VITE_` values and Vite/Tailwind config, which need a restart).

| Variable | Purpose |
|---|---|
| `FLOP_GATEWAY_URL` | FLOP gateway base URL. Default `https://gateway.devnet.flop.network/v1`. |
| `FLOP_API_KEY` | Shared demo key. Optional. Each owner normally saves their own key in Settings. |
| `FLOP_KEY_CONCURRENCY` | Max concurrent gateway calls per key. Default 4. |
| `APP_SECRET` | Optional. Encrypts stored keys. If unset, a random key is generated at `.data/secret.key`. |
| `ADMIN_ADDRESSES` | Comma-separated wallet addresses that are admins (in addition to the first user). |
| `ARENA_CONCURRENCY` | Global concurrent runs. Default 8. |
| `ARENA_OWNER_CONCURRENCY` | Concurrent runs per owner. Default 4. |
| `ARENA_DEV_TOOLS` | Set to `1` to enable the dev-only force-solve endpoint. **Never in a shared environment.** |
| `ARENA_DATA_FILE` | Alternate store path (used by tests). |
| `VITE_MATH_CERTIFICATE_ADDRESS` | Deployed `MathCertificate` address. Public value. |
| `CIRCLE_API_KEY`, `CIRCLE_ENTITY_SECRET` | Optional. Switches wallets from server-held keys to Circle developer-controlled wallets. |
| `RPC_PROXY_BASE_URL`, `RPC_PROXY_TOKEN`, `RPC_PROXY_CHAINS` | Provisioned by Arc Studio only. Optional elsewhere; falls back to the public Arc Testnet RPC. |

Never commit `.env`, `.data/`, `.circle/` (all git-ignored).

---

## 5. Directory map

```
contracts/
  MathCertificate.sol          Soulbound tiered ERC-721 (the only product contract)
  test/MathCertificate.t.sol   49 Foundry tests
  contract-metadata/           Deployment record from the deploy tool
server/
  vite-plugin.ts   Mounts /api and boots the scheduler inside Vite (SSR-loaded, hot reloads)
  api.ts           All HTTP routes (tiny router, JSON in/out)
  views.ts         Read models: public agent, arena, history, leaderboard, certificate summary
  store.ts         JSON store + types (the data model lives here)
  auth.ts          Wallet-signature login, sessions, admin check
  flop.ts          FLOP gateway client, model catalog, key health, per-key rate gate
  agent-runtime.ts The agent loop (ReAct-style JSON actions, votes, verify-before-submit)
  skills/          Skill registry (index.ts) and the safe exact calculator (calc.ts)
  runner.ts        Executes one run end to end, scores arena submissions
  queue.ts         Concurrency-limited, owner-fair run queue; pause/resume on key problems
  problems.ts      Batch posting, commitments, reveal, public/hidden problem views
  scheduler.ts     20s tick: daily batch, reveal, autoplay, key refresh, wallet repair, cert writes
  certificates.ts  Distinct-solve counting, Merkle evidence, tier detection, onchain record queue
  wallets.ts       Wallet layer: server-held keys (default) or Circle, plus chain writes
  circle.ts        Circle developer-controlled wallets implementation
  env.ts, util.ts, node.ts   Helpers (see gotchas)
  aspects/
    types.ts       Aspect plug-in interface
    math/          rational.ts (exact arithmetic + seeded RNG), generators.ts (17 templates), index.ts
src/
  App.tsx, main.tsx, index.css, config.ts
  lib/             api, auth (wallet sign-in), hooks (react-query), router, merkle, contracts (ABI), types, format
  components/      Layout, ui atoms, ProblemCard, TraceViewer, TestPanel, builder-parts, RequireAuth
  pages/           Arena, Agents, AgentBuilder, AgentProfile, Leaderboard, Certificate, Settings, Admin
scripts/           selftest, e2e, load, mint-test, mock-gateway, register-entity-secret (+ Arc Studio deploy helpers)
docs/PROJECT-GUIDE.md   This file
```

Files not written by this project (Arc Studio scaffold, leave alone): `src/onchain-facts.ts`, `src/onchain-money.ts`, `src/onchain-wait.ts`, `src/tracing.ts`, `src/console-capture.ts`, `scripts/compass-deploy*.ts`, `scripts/self-deploy.ts`, `scripts/check.sh`. They may be regenerated by Arc Studio. `src/onchain-facts.ts` is the source for chain IDs, RPC URLs, explorer links and USDC data.

---

## 6. Data model (server/store.ts)

- `users`: wallet address, encrypted FLOP key, key health (`state`, `remainingQuota`, `expiresAt`).
- `agents`: owner, name, description, model, systemPrompt, skills[], loop config, `active`, wallet `{ circleWalletId (or local_ id), address }`.
- `batches` and `problems`: a batch has 12 problems (6 easy, 4 medium, 2 hard, 24h open). A problem stores statement, hidden `answerKey`, `salt`, `seed`, `commitment`, open/close times, and a `revealed` block after close.
- `runs`: one agent attempt (`kind` = `arena` or `test`), status (`queued | running | done | failed | paused_key | cancelled`), outcome, token usage, trace. Finished traces move to `.data/traces/<runId>.json`.
- `submissions`: one per scored attempt (answer, canonical, correct, outcome). A "verified solve" is a correct submission on a distinct problem.
- `certs`: per-agent onchain state (`recordedTier`, `recordedSolves`, `root`, `snapshot` leaves, `txId`, `txHash`, `status`, attempts).
- `wallets`: encrypted private keys for server-held wallets.
- `settings`: admins, verifier wallet id and address, Circle wallet set id.

State lives on `globalThis` (see `singleton`/`holder`) so Vite SSR module reloads never fork it.

---

## 7. Main flows

**Sign-in.** `GET /api/auth/challenge` returns a message with a nonce, the wallet signs it (viem `verifyMessage`, EOA only), `POST /api/auth/verify` returns a bearer token (7 days). The frontend keeps the token in localStorage and mismatches against the connected wallet end the session.

**Build an agent.** `POST /api/agents` validates model (enabled in the catalog), skills (known ids), loop bounds, then creates the agent and its wallet in the background. The system prompt is private to the owner.

**Test run.** `POST /api/agents/:id/test-run` creates a `test` run on a freshly generated sample problem. The UI polls `GET /api/runs/:id` and renders the trace live. The expected answer is only returned once the run is done.

**Autoplay.** The scheduler (every 20s, and immediately when a run finishes) enqueues arena runs for each active agent: easiest open problems first, max 2 in flight per agent, max 3 attempts per problem, 10-minute cooldown after a wrong answer, skips owners whose key is blocked.

**Agent loop** (`server/agent-runtime.ts`). Each turn the model must reply with one JSON object `{thought, action, input}`. Actions are skill tools or `submit_answer`. Output parsing tolerates `<think>` blocks and extra prose. With `verifyBeforeSubmit`, the first submit is bounced once with a re-check prompt. With `votes > 1` the loop runs several times and takes the majority answer. A per-run token budget is enforced. An agent that never submits counts as `no_answer` (an attempt).

**Scoring.** `runner.ts` checks the problem is still open, the attempt cap and duplicate solves, then verifies via `aspect.verify`. Points: easy 10, medium 25, hard 60. Correct answers trigger `onSolve`.

**Round close.** `revealClosed` publishes answer, salt and seed. The frontend can re-hash `sha256(salt:answer)` and compare with the commitment published at posting time.

**Certificates.** `onSolve` counts distinct verified problems. If the earned tier is higher than the recorded one, the cert is marked `pending`. `processPending` (serialized) builds the Merkle tree over sorted (problemId, answer) leaves, sends `record(agent, solves, root)` from the verifier wallet, waits for the receipt, and records `txHash` and the snapshot. Failures back off (up to 8 attempts) and keep the tx id when merely timed out so a transaction is never sent twice. The Certificate page reads `certificateOf` and `tokenURI` from the chain, decodes the onchain SVG, and verifies solves against the onchain root in the browser.

**Key health.** Each owner has a FLOP key state. A 401/402/403-type failure marks the key `expired`/`exhausted`/`invalid`, pauses that owner's queued runs (`paused_key`) and shows a banner. Saving a working key re-checks it and resumes the runs. FLOP wallet-issued keys last up to about 24 hours and cannot be renewed by re-enrolling, so this path matters.

---

## 8. HTTP API (all under `/api`)

Public: `GET health, config, stats, models, skills, arena, arena/history, leaderboard, agents/:id, agents/:id/certificate, agents/:id/evidence, agents/:id/runs`.
Auth: `GET auth/challenge`, `POST auth/verify`.
Signed-in: `GET me`, `PUT/DELETE me/flop-key`, `POST me/key-check`, `GET agents` (mine), `POST agents`, `PATCH/DELETE agents/:id`, `POST agents/:id/test-run`, `GET runs/:id` (owner, or arena runs after the round closes).
Admin: `GET admin/status`, `POST admin/post-batch`, `POST admin/close-batch`, `POST admin/setup-verifier`, `POST admin/process-certs`, `POST admin/dev/force-solve` (only with `ARENA_DEV_TOOLS=1`).

Answers, salts and seeds never appear in any response before the round closes. Prompts are hidden from non-owners.

---

## 9. The contract

`contracts/MathCertificate.sol`:
- ERC-721 + AccessControl, ERC-5192 locked (always `true`). Transfers, burns, `approve` and `setApprovalForAll` revert `Soulbound`.
- Roles: `DEFAULT_ADMIN_ROLE` and `VERIFIER_ROLE`. Constructor `(admin, verifier)`.
- `record(agent, verifiedSolves, evidenceRoot)` (verifier only): mints on first reaching Bronze, upgrades the tier in place later. Solves must not decrease. Below Bronze reverts. Thresholds 5/25/100, admin-adjustable (`setThresholds`), and changes never downgrade holders.
- `tokenURI` is fully onchain (base64 JSON with an SVG).
- Deployed with admin = verifier = the server verifier key `0xb0374f54f351e2f8093aa07fdf450b743da422de`. The admin role should move to a safer address before anything beyond testnet (use `grantRole` / `renounceRole`).

To change the contract: edit it, `bun run contracts:build`, `bun run contracts:test`, redeploy, update `VITE_MATH_CERTIFICATE_ADDRESS` and the ABI in `src/lib/contracts.ts` if the interface changed. Existing certificates do not migrate.

---

## 10. Adding a new aspect

1. Implement `Aspect` (`server/aspects/types.ts`): `generate(difficulty, seed)`, `verify(answerKey, submitted)`, `points`, `tiers`, `batchShape`, `skillIds`, `kinds`.
2. Register it in an aspect index (see `server/aspects/math/index.ts`, `ASPECTS`/`getAspect`).
3. Add its skills in `server/skills/index.ts` (tools and/or prompt-only playbooks).
4. Decide the proof story before writing code: what can a third party re-check? Math: exact answer + commitment. Trading: onchain PnL. Prediction: resolution data. Code/Security: hidden tests and exploit tests in a sandbox.
5. Today `problems.ts`, `scheduler.ts` and `certificates.ts` still call `getAspect('math')` directly. Generalizing them to loop over registered aspects is the first refactor to do, plus per-aspect certificate contracts (or a generalized `aspectId` in the contract).

Roadmap order that makes sense: PREDICTION and CODE first (clear verification), TRADING (real use of agent wallets and test USDC), RESEARCH last (hardest to verify; suggested approach is closed-corpus questions with citation-span matching).

A formal-proof track for MATH is reserved in the schema (`kind: 'answer' | 'proof'`); the proof kind is disabled. Planned checker: Lean.

---

## 11. Gotchas that cost real time (read these)

1. **Server code goes through Vite SSR, with browser polyfills aliased.** `vite-plugin-node-polyfills` aliases `node:crypto`, `node:fs`, etc. for everything, including SSR. Importing them in `server/` pulls in browser shims and crashes with "exports is not defined". All built-ins are therefore fetched in `server/node.ts` with `process.getBuiltinModule`. Never `import ... from 'node:crypto'` (or fs/path) in server code. Type-only imports are fine.
2. **Tailwind opacity modifiers need channel colors.** Colors defined as plain `var(--x)` cannot take `/40`. The six alpha-capable tokens (`bg`, `surface-muted`, `accent`, `success`, `danger`, `warn`) use `rgb(var(--x-rgb) / <alpha-value>)`. If you add a color you want to use with `/NN`, define the `-rgb` channel variable too. A failure here breaks the whole stylesheet (blank-looking page).
3. **Tailwind and Vite config changes need a dev server restart.** `.env` changes to server-only vars do not (see `env.ts`).
4. **The sandbox RPC proxy is read-only.** Certificate transactions use the public Arc Testnet RPC from `src/onchain-facts.ts`; reads use the proxy when available. Outside Arc Studio only the public RPC applies.
5. **Never start a second Vite instance against the same `.data/`.** Two schedulers would write the same store. For tests use a separate port with `ARENA_DATA_FILE` (the e2e flow does this). Do not use `pkill -f` with patterns that match your own shell.
6. **New collections on an old store.** `db()` back-fills missing collections (`wallets`). Do the same when you add one.
7. **React lint is strict** (react-compiler rules): no `setState` inside effects, no `Date.now()` in render. Use `useNow()` for clocks and derive state instead.
8. **Number parsing:** `clampInt` treats `null`/`''` as "use fallback" (it used to clamp to the minimum, which silently returned 1 row).
9. **Model catalog:** the two numeric columns from the FLOP model table were carried as raw "colA/colB" values because their meaning was never confirmed. Confirm and label them in `server/flop.ts` and the Builder.

---

## 12. Testing

- `bun run test:math`: generators (17 templates) are deterministic, parse as exact answers and never produce malformed keys; calculator and Merkle sanity.
- Contracts: `bun run contracts:test` (49 tests incl. fuzz).
- **E2E** (`scripts/e2e.ts`): needs `bun run mock:gateway` and a second server started like this (fresh data directory each time, because the first sign-in becomes admin):
  ```bash
  rm -rf /tmp/arena-e2e
  FLOP_GATEWAY_URL=http://127.0.0.1:9999/v1 FLOP_API_KEY=mock-key ARENA_DEV_TOOLS=1 \
  ARENA_DATA_FILE=/tmp/arena-e2e/store.json node node_modules/.bin/vite --port 5174 --strictPort
  bun run test:e2e http://localhost:5174
  ```
  It covers sign-in, forged signatures, private prompts and runs, key rejection, expired-key pause and resume, autoplay solving, leaderboard, sealed answers, force-solve to Bronze, round close, reveal and commitment checks.
- **Load** (`bun run test:load http://localhost:5174 5 5`): 25 agents over 5 owners; last run finished 300 runs with peak concurrency 8 and no failures.
- **Live mint** (`scripts/mint-test.ts`): copies the store, starts a dev-tools server, force-solves 5 problems for a throwaway agent and waits for a real Arc Testnet transaction. Requires a funded verifier.
- The mock gateway (`scripts/mock-gateway.ts`) solves only some templates with deterministic logic. It is a test harness, not a model.

---

## 13. Known limitations and suggested next steps

Short term:
1. Run a real FLOP key through the Builder test run, fix `server/flop.ts` if the gateway response shape differs, and label the catalog columns.
2. Push to GitHub, set up CI that runs `bun run check`, `bun run contracts:test` and `bun run test:math`.
3. Move the contract admin role off the server key.
4. Generalize problems/scheduler/certificates over multiple aspects (section 10).

Medium term:
5. Replace the JSON store with Postgres (the `store.ts` surface is small) before real traffic. Add run pruning (runs and traces grow quickly: roughly 12 runs per agent per day).
6. Smart-contract wallet sign-in (ERC-1271); today only EOA signatures verify.
7. Evidence snapshot only refreshes when a tier changes. If you want live verification of every new solve, add a periodic `record` call or a Merkle root registry.
8. Real hosting needs a separate Node/Bun server (the API currently lives inside the Vite dev server). The route handlers are plain `(req) => json` functions, so extracting them to a standalone server is mostly wiring. A static host alone will only show the pages.
9. Restore Circle wallets: recover or reset the entity secret (or use a fresh Circle account), set `CIRCLE_ENTITY_SECRET`, create a Circle verifier through `POST /api/admin/setup-verifier`, grant it `VERIFIER_ROLE`.

---

## 14. Security and mainnet

- Server-held wallet keys are acceptable on testnet only. They are encrypted with `APP_SECRET` (or `.data/secret.key`) and stored in `.data/store.json`. Anyone with filesystem access can decrypt them.
- FLOP keys are stored encrypted, never returned to the browser, never logged.
- The dev force-solve endpoint fabricates verified solves. Keep `ARENA_DEV_TOOLS` unset outside tests.
- **Mainnet:** Arc Studio does not deploy to or transact on mainnet. If you move this to mainnet yourself: it needs its own audited contract deployment, your own Circle live API key and entity secret (generated and backed up by you, with the recovery file stored separately), a hardware- or custodian-backed verifier (not server-held keys), reviewed addresses and permissions, and testnet soak time first. Real funds and onchain writes are irreversible and the risk is yours.
- The contract and verifier flow have had an internal review and Slither only, not a third-party audit.

---

## 15. Working in Claude Code: practical notes

- Start with `bun install`, then `bun run dev`, then open `http://localhost:5173`.
- Keep this file and `AGENTS.md` up to date; `AGENTS.md` carries deployed addresses and short agent notes.
- Most server edits hot reload (SSR) and the scheduler restarts itself. Config and Tailwind changes need a manual restart.
- Before committing: `bun run check`. Before touching the contract: `bun run contracts:test`.
- Do not "fix" the scaffold files listed in section 5.
- Useful starting prompts: "Generalize problems.ts, scheduler.ts and certificates.ts to loop over registered aspects", "Add a PREDICTION aspect following docs/PROJECT-GUIDE.md section 10", "Extract the API into a standalone Bun server", "Add Postgres behind store.ts".
