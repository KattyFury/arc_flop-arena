# HANDOFF: arc_flop-arena

Updated 2026-12-02 (evening).

## State

- Live: https://arena.0xhieu.xyz (Cloudflare proxy, A record → VPS; old sslip.io URL stops working) (VPS `/opt/flop-arena`, compose: app + caddy). Redeploy: `node deploy/deploy.mjs`.
  Other VPS containers (trading-bot, val-price-bot) untouched.
- Built: per-player FLOP wallets (faucet auto-refill, manual top-up, pause/resume, backup/import), paid direct sessions,
  practice mode, daily cap + pacing, free miner check, miner failover, escrow recovery, production server, Docker.
- Passed offline: `test:math`, `forge test` 49/49, `test:e2e` (mock miner, production server), `scripts/miner-check-test.ts`.
- **Real model calls that worked: 2** (12-02 ~19:00 UTC, miner `flop-testnet-m01.frbl.ai`, 0.110 FLOP each, 264-350 s each).
  The first returned a correct answer. The second ran the self-test's first question and the model's reply was
  judged wrong (reply not logged at the time; logging added since). **No full agent run has finished yet.**
- **Since ~19:05 UTC that miner acknowledges nobody** (explorer: no new settled session from any buyer). Every later
  attempt (6) failed with "miner acknowledgement timed out". Not an app bug. The SDK refunds the escrow itself:
  each failed attempt costs only ~0.036 FLOP in fees. The app retries a provably-unpaid call once, then pauses all agents
  for 30 min, 1 h, 2 h ... 6 h. It also re-checks the miner for free before every payment and switches to another
  miner that offers 0.1 FLOP when one appears (none today).
- Wallet (Hiếu's, test runs only): 5.690 → ~5.0 FLOP over all tests, of which two successful calls 0.22 and the rest
  fees and timeouts. A watcher (scratchpad) polls the explorer and reruns `scripts/flop-proof.ts` when the miner serves again.
- **Cost per question: not measured.** One successful call = 0.110 FLOP (0.1 escrow + 0.0085 fee). A problem takes ~2-4 calls.

## What was learned about FLOP (12-02)

- Direct session needs: force-open tx, the miner's on-chain acknowledgement (can take minutes or never come), then HTTP.
  A miner that stops acknowledging leaves the SDK waiting ~12 min, then it refunds. A call takes 4-6 min when it works.
- Miners advertise a minimum escrow in their signed offers (`https://flopmesh.com/api/session-offers`). Most ask
  3.5 FLOP and answer HTTP 402 `escrow_below_miner_minimum` to our 0.1. Only `frbl.ai` (offer minimum ~0) took 0.1.
- Failed calls from the SDK surface only after the refund wait: use the `[miner]` log lines to see the real stage.
- Faucet: 10 FLOP/wallet/24h, refill needs spend, 3 claims per IP per day. Not our problem: each player runs their own
  instance (own VPS/docker) with their own wallet and their own faucet claims. We ship the tool, not the FLOP.
- Public RPC `testnet.flop.network` is slow (~6 s/request) and had a short outage on 12-02.

## Next

- When a cheap miner serves again: `scripts/flop-proof.ts` (real FLOP, cap 2). If it passes, create an agent on the live site.
- Scripts that spend real FLOP: `flop-proof.ts` (full agent), `flop-onecall.ts` (one call, no early cut-off),
  `flop-recover.ts <channel id>` (take back escrow of a stuck channel after its ~20 min limit).
- Admin: the FIRST wallet to sign in on the live site becomes admin (or set `FLOP_ARENA_ADMIN_ADDRESSES` in keys.env,
  redeploy). `FLOP_ARENA_APP_SECRET` (keys.env) opens every player wallet on the VPS: never lose or change it.

## Limits of the design

- Reliability depends on one third-party miner. Higher-escrow miners (3.5 FLOP/call) are live but 35x the cost per call.
- Certificates off: Arc Studio's verifier key is not here; needs a new contract + funded verifier.
- Repo is private, so others cannot self-host until Hiếu makes it public.
- `typecheck`/lint still fail in Arc Studio script `scripts/compass-deploy.ts`; older lint errors in `server/`.
