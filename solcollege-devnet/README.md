# Sol.College Devnet lab: Raydium CPMM

Sol.College's own deployment of this program on **Solana Devnet**, used by the lesson at https://sol.college/explore/raydium-cpmm/ and the app at https://sol.college/dapps/raydium-cpmm/.

## What changed from upstream

One off-by-default Cargo feature, `solcollege-devnet` (`programs/cp-swap/Cargo.toml`). With it, `lib.rs` and three admin modules use this deployment's program id and make the lab deployer the admin and every fee owner. The create-pool fee receiver becomes the deployer's WSOL account. Without the feature the program is byte-for-byte upstream logic with upstream ids.

Devnet now rejects new SBPF v0, v1 and v2 programs (SIMD-0500), so the program is built for SBPF v3:

```
cd programs/cp-swap && cargo-build-sbf --features solcollege-devnet --arch v3   # Agave 4.1.0 toolchain
```

## Deployment (Devnet)

| | Address |
|---|---|
| Program | `2R1viURd3pk5BHihBEZHBZr6RncBmXQ7EzKLbunne6rj` |
| AMM config (index 0, 0.25% fee) | `9d4n1sQCwHh2cTxnx9B5W3WTc4gw9Pms1rB6UekuDsW8` |
| SOL/scUSDC pool | `7kWGbVw9rgJf7CFJw1Sg6hALtV8M8wQQ9HvTLwMpFcLv` |
| LP mint | `6cs7jMvMbjbCEpSzXXGA39k9APCuQowMo6vsSb6vsG78` |
| Vault 0 / vault 1 | `AXLLuHKHeXNcGrBweHXVhtJp46LHazXay9oDxq7zf7u3` / `BuMkd4KsyTgsmmE7eXTPYwgkiX6WgChYb68rmWvrUYEb` |
| Observation | `Cijr3eUfHCC9hmdzo3hw8vkkuWr26kqwU1thLdHVbrZz` |
| Vault and LP authority (PDA) | `DjgGFec4Pj28B9HvXXxSKW5DPj8mdwvoW4s64DEcvYSg` |
| scUSDC (practice quote token, shared with the Sol.College Orca lab) | `8i2keWjdoHm1ZHzSqkrSXUHxRW1nxmhQZEitnmBAz5hb` |

The pool was seeded with 40 Devnet SOL and 6,000 scUSDC (150 scUSDC per SOL).

## Scripts (`scripts/`)

`npm install`, then `node bootstrap.mjs all`. It creates the config and pool if they are missing, then runs the proof flow: a practice identity swaps both ways (`swap_base_input`, `swap_base_output`), deposits, withdraws half, three rejections land on chain (slippage, non-admin config, over-withdraw), and the admin collects protocol fees. Each step appends a line to `scripts/logs/`. `state.json` holds public addresses only. Keys stay in `~/.config/solcollege-cpmm/` and the Solana CLI keypair, and they are never printed.

## App (`app/`)

Vite with plain TypeScript. Wallet Standard covers Phantom, Solflare and Backpack. Every instruction is built from `idl.json` with `@coral-xyz/anchor` 0.32.1 and `@solana/web3.js` 1.98.4. It can swap both ways with a 1% slippage floor, add liquidity at the pool ratio, and remove any percent of your LP. SOL is wrapped and unwrapped inside the same transaction. `npm install && npm run build` writes `dist/` for `/dapps/raydium-cpmm/`.
