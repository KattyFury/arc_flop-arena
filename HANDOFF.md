# HANDOFF: arc_flop-arena

Updated 2026-12-02.

## State

- Live: https://103-90-224-64.sslip.io (VPS `/opt/flop-arena`, compose: app + caddy). Redeploy: `node deploy/deploy.mjs`.
  Other containers on the VPS (trading-bot, val-price-bot) are untouched.
- Built: per-player FLOP wallets (faucet auto-refill, manual top-up, pause/resume, backup/import), paid direct sessions,
  practice mode, daily cap + pacing, free miner check, production server, Docker/self-host.
- Passed offline: `test:math`, `forge test` 49/49, `test:e2e` (mock miner, production server), `scripts/miner-check-test.ts`.
- **No successful real model call yet.** Both timed out at 420 s (12-02), no retry:
  - `flop.ultimateprod.com`: never acknowledged (channel stayed PendingAck). Miner stopped settling ~19h earlier.
  - `miner07.95-216-35-23.sslip.io` (test approved 12-02): acknowledged on chain (Open), then no reply. Not known
    whether the miner or our client stalled: 11-30 successes used Node + SDK 0.13.1, this app uses Bun + SDK 0.14.0.
- Escrow of both channels refunded 12-02: wallet 5.690 → 5.573 FLOP, so the two failures cost 0.117 net (fees).
  Fixed in code: channel ids are saved before opening and refunded automatically; miner requests are logged.
- **Cost per question: not measured.** Kibble 11-30: ~0.1085 FLOP per successful call.
- Live site still points at the old miner; the miner check blocks paying it, so agents wait.
- Admin: the FIRST wallet to sign in on the live site becomes admin. Or set `FLOP_ARENA_ADMIN_ADDRESSES` in keys.env, redeploy.
- `FLOP_ARENA_APP_SECRET` (keys.env) opens every player wallet on the VPS. Do not lose or change it.

## Waiting for Hiếu

- One more paid diagnostic call on miner07 (same limits). The `[miner]` log lines show where it stops. Run
  `scripts/flop-proof.ts` with `FLOP_MINER=5CJYbp8DC2MBFX1FWNR9x3GnJGDeQ1Jx9Ej4jgT2dj9pCeZp` and
  `FLOP_MINER_ENDPOINT=https://miner07.95-216-35-23.sslip.io`. If it fails, run `scripts/flop-recover.ts <channel id>`
  (the proof script exits before the app's automatic refund).
- Other candidates: miner09/02/08 on the same host (`https://flopmesh.com/api/session-offers`). Their offers ask
  3.5 FLOP; we use a 0.1 force-open.

## Limits of the design

- Faucet: 10 FLOP/wallet/24h, refill needs spend, **3 claims per IP per day** → one VPS cannot auto-fill many players.
- Public RPC `testnet.flop.network` is slow (~6 s/request) and had a short outage on 12-02.
- Certificates off: Arc Studio's verifier key is not here; needs a new contract + funded verifier.
- Repo is private, so others cannot self-host until Hiếu makes it public.
- `typecheck`/lint still fail in Arc Studio script `scripts/compass-deploy.ts`; older lint errors in `server/`.
