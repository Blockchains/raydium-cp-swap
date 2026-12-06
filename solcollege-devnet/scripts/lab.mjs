// Shared helpers for the Sol.College Devnet Raydium CPMM lab. Never prints keys or the RPC URL.
import fs from "node:fs";
import os from "node:os";
import anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, ComputeBudgetProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction,
  TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT, getAccount } from "@solana/spl-token";

export const IDL = JSON.parse(fs.readFileSync(new URL("../idl.json", import.meta.url)));
export const PROGRAM = new PublicKey(IDL.address);
export const SCUSDC = new PublicKey("8i2keWjdoHm1ZHzSqkrSXUHxRW1nxmhQZEitnmBAz5hb"); // Sol.College practice quote token (shared with the Orca lab)
export const WSOL = NATIVE_MINT;
export const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export { TOKEN_PROGRAM_ID, LAMPORTS_PER_SOL };

const cfg = fs.readFileSync(os.homedir() + "/.config/solana/cli/config.yml", "utf8");
const RPC_URL = process.env.RPC_URL || cfg.match(/json_rpc_url:\s*"?([^"\n]+)"?/)[1];
export const conn = new Connection(RPC_URL, "confirmed");
const loadKp = (p) => Keypair.fromSecretKey(new Uint8Array(JSON.parse(fs.readFileSync(p))));
export const admin = loadKp(os.homedir() + "/.config/solana/id.json");
const KEYDIR = process.env.KEYDIR || os.homedir() + "/.config/solcollege-cpmm";
export function keyFile(name) {
  const p = `${KEYDIR}/${name}.json`;
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  return loadKp(p);
}
export const program = (kp) => new anchor.Program(IDL, new anchor.AnchorProvider(conn, new anchor.Wallet(kp), { commitment: "confirmed" }));

const STATE = new URL("./state.json", import.meta.url);
export const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE)) : {};
export const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + "\n");
fs.mkdirSync(new URL("./logs/", import.meta.url), { recursive: true });
const LOG = new URL(`./logs/raydium-cpmm-${new Date().toISOString().slice(0, 10)}.jsonl`, import.meta.url);
const J = (k, v) => (typeof v === "bigint" ? String(v) : v?.constructor?.name === "BN" ? v.toString() : v);
export const log = (o) => { const r = { t: new Date().toISOString(), ...o }; fs.appendFileSync(LOG, JSON.stringify(r, J) + "\n"); console.log(JSON.stringify(r, J)); };

const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM)[0];
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
export const ammConfigPda = (index) => pda([Buffer.from("amm_config"), u16(index)]);
export const AUTHORITY = pda([Buffer.from("vault_and_lp_mint_auth_seed")]);
export const order = (a, b) => (Buffer.compare(a.toBuffer(), b.toBuffer()) < 0 ? [a, b] : [b, a]);
export const poolPda = (cfgKey, m0, m1) => pda([Buffer.from("pool"), cfgKey.toBuffer(), m0.toBuffer(), m1.toBuffer()]);
export const lpMintPda = (pool) => pda([Buffer.from("pool_lp_mint"), pool.toBuffer()]);
export const vaultPda = (pool, mint) => pda([Buffer.from("pool_vault"), pool.toBuffer(), mint.toBuffer()]);
export const observationPda = (pool) => pda([Buffer.from("observation"), pool.toBuffer()]);
export const ata = (owner, mint) => getAssociatedTokenAddressSync(mint, owner, true);

export async function send(label, ixs, signers, extra = {}) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs);
  for (let attempt = 0; ; attempt++) {
    try {
      const sig = await anchor.web3.sendAndConfirmTransaction(conn, tx, signers, { commitment: "confirmed" });
      log({ label, ok: true, sig, ...extra }); return sig;
    } catch (e) {
      if (attempt < 2 && /blockhash|expired|timed out|429|fetch failed|TLS/i.test(String(e))) continue;
      log({ label, ok: false, err: String(e).slice(0, 400), logs: (e.logs || []).slice(-4) }); throw e;
    }
  }
}
// Negative case: skip preflight so the rejection lands on-chain with its error and signature.
export async function sendExpectFail(label, ixs, signers) {
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }), ...ixs);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash; tx.feePayer = signers[0].publicKey; tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed").catch(() => {});
  let t; for (let i = 0; i < 20 && !t; i++) { t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }); if (!t) await new Promise((r) => setTimeout(r, 1500)); }
  const logs = (t?.meta?.logMessages || []).filter((l) => /Error|failed|AnchorError/.test(l)).slice(0, 2);
  const rejected = !!t?.meta?.err;
  log({ label, ok: rejected, expected_failure: true, sig, err: t?.meta?.err, logs });
  if (!rejected) throw new Error("expected rejection did not happen: " + label);
  return sig;
}
export const wrapIxs = (owner, lamports) => [
  createAssociatedTokenAccountIdempotentInstruction(owner, ata(owner, WSOL), owner, WSOL),
  SystemProgram.transfer({ fromPubkey: owner, toPubkey: ata(owner, WSOL), lamports }), createSyncNativeInstruction(ata(owner, WSOL)),
];
export const ataIx = (payer, owner, mint) => createAssociatedTokenAccountIdempotentInstruction(payer, ata(owner, mint), owner, mint);
export const bal = async (acc) => { try { return (await getAccount(conn, acc)).amount; } catch { return 0n; } };

// Live pool reserves = vault balances minus the fees that belong to protocol/fund/creator.
export async function reserves(prog, pool) {
  const p = await prog.account.poolState.fetch(pool);
  const v0 = await bal(p.token0Vault), v1 = await bal(p.token1Vault);
  const r0 = v0 - BigInt(p.protocolFeesToken0.add(p.fundFeesToken0).add(p.creatorFeesToken0).toString());
  const r1 = v1 - BigInt(p.protocolFeesToken1.add(p.fundFeesToken1).add(p.creatorFeesToken1).toString());
  return { p, r0, r1, lpSupply: BigInt(p.lpSupply.toString()) };
}
// Constant-product quote with the trade fee taken from the input (rate per 1,000,000).
export function quoteIn(amountIn, rIn, rOut, feeRate) {
  const fee = (amountIn * feeRate + 999_999n) / 1_000_000n;
  const net = amountIn - fee;
  return (net * rOut) / (rIn + net);
}
export function quoteOut(amountOut, rIn, rOut, feeRate) {
  const net = (amountOut * rIn + (rOut - amountOut) - 1n) / (rOut - amountOut); // ceil
  return (net * 1_000_000n + (1_000_000n - feeRate) - 1n) / (1_000_000n - feeRate);
}
