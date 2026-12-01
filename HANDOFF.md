# HANDOFF: arc_flop-arena

Updated 2026-12-02.

## State

- Live: https://103-90-224-64.sslip.io (VPS `/opt/flop-arena`, compose: app + caddy). Redeploy: `node deploy/deploy.mjs`.
  Other containers on the VPS (trading-bot, val-price-bot) are untouched.
- Built: per-player FLOP wallets (faucet auto-refill, manual top-up, pause/resume, backup/import), paid direct sessions,
  practice mode, daily cap + pacing, free miner check, production server, Docker/self-host.
- Passed offline: `test:math`, `forge test` 49/49, `test:e2e` (mock miner, production server), `scripts/miner-check-test.ts`.
- **No agent can work yet: the approved miner `flop.ultimateprod.com` stopped settling** (last settled block 484713,
  ~19h before 12-02 00:45 +07; later channels all left open). The miner check now blocks paying it.
- Real FLOP so far (Hiếu's wallet, local proof): attempt 1-2 failed before paying (chain RPC outage). Attempt 3: first
  self-test call timed out at 420 s. Wallet 5.690 → 5.512 FLOP (0.178 gone; the ledger bug that logged 0.1085 is fixed).
  Not checked: whether any of the escrow can be reclaimed.
- **Cost per question: not measured** (no real call has returned yet). Kibble 11-30: ~0.1085 FLOP per successful call.
- Admin: the FIRST wallet to sign in on the live site becomes admin. Or set `FLOP_ARENA_ADMIN_ADDRESSES` in keys.env, redeploy.
- `FLOP_ARENA_APP_SECRET` (keys.env) opens every player wallet on the VPS. Do not lose or change it.

## Waiting for Hiếu

- A new miner (provider change = needs OK). Candidates 12-02 from `https://flopmesh.com/api/session-offers`
  (`qwen/qwen3-8b`, all one host family `miner0X.95-216-35-23.sslip.io`, third party, unverified):
  miner07 `5CJYbp8DC2MBFX1FWNR9x3GnJGDeQ1Jx9Ej4jgT2dj9pCeZp` (settled 44 blocks before check; ~2h: 19 settled / 9 timed
  out / 38 open), also miner09, miner02, miner08. Their signed offers ask min escrow **3.5 FLOP**; our 0.1 force-open
  route is untested with them. Switch with `FLOP_MINER` + `FLOP_MINER_ENDPOINT`, run `scripts/flop-proof.ts` first.

## Limits of the design

- Faucet: 10 FLOP/wallet/24h, refill needs spend, **3 claims per IP per day** → one VPS cannot auto-fill many players.
- Public RPC `testnet.flop.network` is slow (~6 s/request) and had a short outage on 12-02.
- Certificates off: Arc Studio's verifier key is not here; needs a new contract + funded verifier.
- Repo is private, so others cannot self-host until Hiếu makes it public.
- `typecheck`/lint still fail in Arc Studio script `scripts/compass-deploy.ts`; older lint errors in `server/`.
