// Sol.College Devnet app for Raydium CPMM (raydium-cp-swap). Every instruction is built from the program's own IDL with Anchor.
import { Buffer } from "buffer";
(globalThis as any).Buffer = Buffer;
import "./style.css";
import { AnchorProvider, Program, BN } from "@coral-xyz/anchor";
import { Connection, PublicKey, Transaction, SystemProgram, ComputeBudgetProgram, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction, createCloseAccountInstruction, NATIVE_MINT, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { getWallets } from "@wallet-standard/app";
import idl from "./idl.json";
import deployment from "./deployment.json";

const RPC = "https://api.devnet.solana.com";
const CHAIN = "solana:devnet";
const conn = new Connection(RPC, "confirmed");
const PROGRAM = new PublicKey(idl.address);
const POOL = new PublicKey(deployment.pool), CONFIG = new PublicKey(deployment.ammConfig), AUTH = new PublicKey(deployment.authority);
const M0 = new PublicKey(deployment.token0Mint), M1 = new PublicKey(deployment.token1Mint);
const V0 = new PublicKey(deployment.token0Vault), V1 = new PublicKey(deployment.token1Vault), OBS = new PublicKey(deployment.observation), LP = new PublicKey(deployment.lpMint);
const WSOL = NATIVE_MINT, SOL0 = M0.equals(WSOL), USDC = SOL0 ? M1 : M0;
const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"), MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const EXPLORER = (k: string, t = "address") => `https://explorer.solana.com/${t}/${k}?cluster=devnet`;
const $ = (id: string) => document.getElementById(id)!;
const tid = (t: string) => document.querySelector(`[data-testid="${t}"]`) as HTMLElement;
const short = (s: string) => s.slice(0, 4) + "…" + s.slice(-4);

const readOnly = { publicKey: PublicKey.default, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
const program = new Program(idl as any, new AnchorProvider(conn, readOnly as any, { commitment: "confirmed" }));
const ata = (o: PublicKey, m: PublicKey) => getAssociatedTokenAddressSync(m, o, true);

let me: PublicKey | null = null, wallet: any = null, account: any = null;
let pool: { r0: bigint; r1: bigint; lpSupply: bigint; fee: bigint } | null = null;
let bal = { sol: 0n, usdc: 0n, lp: 0n };
let dirSolIn = true, busy = false;

// ---------- reading chain state ----------
const tokenBal = async (a: PublicKey) => { try { return BigInt((await conn.getTokenAccountBalance(a)).value.amount); } catch { return 0n; } };
async function loadPool() {
  const p: any = await (program.account as any).poolState.fetch(POOL);
  const cfg: any = await (program.account as any).ammConfig.fetch(CONFIG);
  const [v0, v1] = await Promise.all([tokenBal(V0), tokenBal(V1)]);
  const f = (a: any, b: any, c: any) => BigInt(a.add(b).add(c).toString());
  pool = { r0: v0 - f(p.protocolFeesToken0, p.fundFeesToken0, p.creatorFeesToken0), r1: v1 - f(p.protocolFeesToken1, p.fundFeesToken1, p.creatorFeesToken1),
    lpSupply: BigInt(p.lpSupply.toString()), fee: BigInt(cfg.tradeFeeRate.toString()) };
  const [rs, ru] = sides(true);
  tid("price").textContent = `${fmt((ru * 1_000_000_000n * 1000n) / (rs * 1_000_000n), 3)} scUSDC per SOL`;
  tid("reserve-sol").textContent = fmt(rs, 9) + " SOL";
  tid("reserve-usdc").textContent = fmt(ru, 6) + " scUSDC";
  tid("lp-supply").textContent = fmt(pool.lpSupply, 9);
  tid("fee").textContent = `${Number(pool.fee) / 10_000}%`;
}
async function loadWallet() {
  if (!me) return;
  const [sol, usdc, lp] = await Promise.all([conn.getBalance(me).then(BigInt), tokenBal(ata(me, USDC)), tokenBal(ata(me, LP))]);
  bal = { sol, usdc, lp };
  tid("wallet").textContent = me.toBase58();
  tid("bal-sol").textContent = fmt(sol, 9); tid("bal-usdc").textContent = fmt(usdc, 6);
  tid("lp-bal").textContent = fmt(lp, 9);
  if (pool && pool.lpSupply > 0n) {
    tid("lp-share").textContent = `${fmt((lp * 100_000_000n) / pool.lpSupply, 6)}%`;
    const [rs, ru] = sides(true);
    tid("lp-worth").textContent = lp > 0n ? `${fmt((lp * rs) / pool.lpSupply, 9)} SOL + ${fmt((lp * ru) / pool.lpSupply, 6)} scUSDC` : "–";
  }
}
const refresh = async () => { await loadPool(); await loadWallet(); quote(); lpQuote(); };

// ---------- math (matches programs/cp-swap/src/curve) ----------
function sides(solFirst: boolean): [bigint, bigint] { const s = SOL0 ? pool!.r0 : pool!.r1, u = SOL0 ? pool!.r1 : pool!.r0; return solFirst ? [s, u] : [u, s]; }
function quoteIn(amountIn: bigint, rIn: bigint, rOut: bigint, fee: bigint) { const net = amountIn - (amountIn * fee + 999_999n) / 1_000_000n; return (net * rOut) / (rIn + net); }
function fmt(v: bigint, dec: number) { const neg = v < 0n; if (neg) v = -v; const s = v.toString().padStart(dec + 1, "0"); const i = s.slice(0, s.length - dec), d = s.slice(s.length - dec).replace(/0+$/, ""); return (neg ? "-" : "") + i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (d ? "." + d : ""); }
function parse(str: string, dec: number): bigint | null {
  const t = str.trim(); if (!/^\d*\.?\d*$/.test(t) || t === "" || t === ".") return null;
  const [i, d = ""] = t.split("."); if (d.length > dec) return null;
  return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((d + "0".repeat(dec)).slice(0, dec) || "0");
}

// ---------- UI: quotes ----------
function quote() {
  const el = $("quote"), raw = ($("swap-amt") as HTMLInputElement).value;
  if (!pool || !raw) { el.textContent = "Enter an amount to see the quote."; return null; }
  const amt = parse(raw, dirSolIn ? 9 : 6);
  if (!amt) { el.textContent = "Enter an amount greater than 0."; return null; }
  const [rIn, rOut] = sides(dirSolIn), out = quoteIn(amt, rIn, rOut, pool.fee), min = (out * 99n) / 100n;
  el.textContent = `You receive about ${fmt(out, dirSolIn ? 6 : 9)} ${dirSolIn ? "scUSDC" : "SOL"} (at least ${fmt(min, dirSolIn ? 6 : 9)}). Fee ${fmt((amt * pool.fee + 999_999n) / 1_000_000n, dirSolIn ? 9 : 6)} ${dirSolIn ? "SOL" : "scUSDC"}.`;
  return { amt, min };
}
function lpQuote() {
  const el = $("lp-quote"), raw = ($("lp-amt") as HTMLInputElement).value;
  if (!pool || !raw) { el.textContent = "Enter an amount to see the matching scUSDC."; return null; }
  const sol = parse(raw, 9); if (!sol) { el.textContent = "Enter an amount greater than 0."; return null; }
  const [rs, ru] = sides(true), lp = (sol * pool.lpSupply) / rs;
  if (lp === 0n) { el.textContent = "Amount too small to mint LP."; return null; }
  const needS = (lp * rs + pool.lpSupply - 1n) / pool.lpSupply, needU = (lp * ru + pool.lpSupply - 1n) / pool.lpSupply;
  el.textContent = `Mints ${fmt(lp, 9)} LP for ${fmt(needS, 9)} SOL + ${fmt(needU, 6)} scUSDC (up to 1% more if the price moves).`;
  return { lp, maxS: (needS * 101n) / 100n + 1n, maxU: (needU * 101n) / 100n + 1n };
}

// ---------- sending ----------
function status(html: string, cls = "") { const s = $("status"); s.className = "break small " + cls; s.innerHTML = html; }
async function sendIxs(label: string, ixs: TransactionInstruction[]) {
  if (!me || busy) return; busy = true; setBusy(true);
  try {
    status(`${label}: waiting for wallet…`);
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }), ...ixs);
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash; tx.feePayer = me;
    const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    let sig: string;
    const st = wallet.features["solana:signTransaction"];
    if (st) {
      const [{ signedTransaction }] = await st.signTransaction({ account, chain: CHAIN, transaction: bytes });
      sig = await conn.sendRawTransaction(signedTransaction, { skipPreflight: false });
    } else {
      const [{ signature }] = await wallet.features["solana:signAndSendTransaction"].signAndSendTransaction({ account, chain: CHAIN, transaction: bytes });
      sig = (await import("bs58")).default.encode(signature);
    }
    status(`${label}: sent, confirming… <a href="${EXPLORER(sig, "tx")}" target="_blank" rel="noopener">/tx/${short(sig)}</a>`);
    const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (r.value.err) throw new Error("transaction failed on chain: " + JSON.stringify(r.value.err));
    // RPC nodes can lag a slot or two behind the confirmation: re-read until the wallet reflects this transaction.
    const before = JSON.stringify(bal, (_, v) => (typeof v === "bigint" ? String(v) : v));
    for (let i = 0; i < 10; i++) { await refresh(); if (JSON.stringify(bal, (_, v) => (typeof v === "bigint" ? String(v) : v)) !== before) break; await new Promise((r) => setTimeout(r, 1500)); }
    status(`${label} confirmed · <a href="${EXPLORER(sig, "tx")}" target="_blank" rel="noopener">/tx/${sig}</a>`, "ok");
  } catch (e: any) {
    const logs = (e?.logs || []).find((l: string) => /Error Message|Error:/.test(l)) || "";
    status(`${label} failed: ${String(e?.message || e).slice(0, 220)} ${logs}`, "err");
  } finally { busy = false; setBusy(false); }
}
function setBusy(b: boolean) { for (const id of ["swap", "deposit", "withdraw"]) ($(id) as HTMLButtonElement).disabled = b; }
const wrap = (o: PublicKey, lamports: bigint) => [createAssociatedTokenAccountIdempotentInstruction(o, ata(o, WSOL), o, WSOL),
  ...(lamports > 0n ? [SystemProgram.transfer({ fromPubkey: o, toPubkey: ata(o, WSOL), lamports }), createSyncNativeInstruction(ata(o, WSOL))] : [])];
const unwrap = (o: PublicKey) => createCloseAccountInstruction(ata(o, WSOL), o, o); // returns any wrapped SOL to the wallet
const ataIx = (o: PublicKey, m: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(o, ata(o, m), o, m);
const lpAccounts = (o: PublicKey) => ({ owner: o, authority: AUTH, poolState: POOL, ownerLpToken: ata(o, LP), token0Account: ata(o, M0), token1Account: ata(o, M1),
  token0Vault: V0, token1Vault: V1, tokenProgram: TOKEN_PROGRAM_ID, tokenProgram2022: TOKEN_2022, vault0Mint: M0, vault1Mint: M1, lpMint: LP });

async function doSwap() {
  if (!me) return; if (!quote()) { status("Enter a swap amount greater than 0.", "err"); return; }
  await refresh(); const q = quote(); if (!q) return;
  if (dirSolIn ? q.amt > bal.sol : q.amt > bal.usdc) { status(`Not enough ${dirSolIn ? "SOL" : "scUSDC"} for that swap.`, "err"); return; }
  const inMint = dirSolIn ? WSOL : USDC, outMint = dirSolIn ? USDC : WSOL;
  const ix = await (program.methods as any).swapBaseInput(new BN(q.amt.toString()), new BN(q.min.toString())).accountsPartial({
    payer: me, authority: AUTH, ammConfig: CONFIG, poolState: POOL, inputTokenAccount: ata(me, inMint), outputTokenAccount: ata(me, outMint),
    inputVault: inMint.equals(M0) ? V0 : V1, outputVault: outMint.equals(M0) ? V0 : V1, inputTokenProgram: TOKEN_PROGRAM_ID, outputTokenProgram: TOKEN_PROGRAM_ID,
    inputTokenMint: inMint, outputTokenMint: outMint, observationState: OBS }).instruction();
  await sendIxs(dirSolIn ? "Swap SOL → scUSDC" : "Swap scUSDC → SOL", [...wrap(me, dirSolIn ? q.amt : 0n), ataIx(me, USDC), ix, unwrap(me)]);
}
async function doDeposit() {
  if (!me) return; if (!lpQuote()) { status("Enter a SOL amount greater than 0.", "err"); return; }
  await refresh(); const q = lpQuote(); if (!q) return;
  if (q.maxU > bal.usdc) { status("Not enough scUSDC for that deposit: swap some SOL to scUSDC first.", "err"); return; }
  if (q.maxS > bal.sol) { status("Not enough SOL for that deposit.", "err"); return; }
  const [max0, max1] = SOL0 ? [q.maxS, q.maxU] : [q.maxU, q.maxS];
  const ix = await (program.methods as any).deposit(new BN(q.lp.toString()), new BN(max0.toString()), new BN(max1.toString())).accountsPartial(lpAccounts(me)).instruction();
  await sendIxs("Add liquidity", [...wrap(me, q.maxS), ataIx(me, USDC), ataIx(me, LP), ix, unwrap(me)]);
}
async function doWithdraw() {
  if (!me || !pool) return; const raw = ($("wd-pct") as HTMLInputElement).value; const pct = parse(raw, 2);
  await refresh(); // withdraw a percent of the LP actually held now
  if (!pct || pct > 10_000n) { status("Enter a percent between 0.01 and 100.", "err"); return; }
  if (bal.lp === 0n) { status("You hold no LP tokens in this pool yet: add liquidity first.", "err"); return; }
  const lp = (bal.lp * pct) / 10_000n; if (lp === 0n) { status("That percent is less than one LP unit.", "err"); return; }
  const min0 = ((lp * pool.r0) / pool.lpSupply * 99n) / 100n, min1 = ((lp * pool.r1) / pool.lpSupply * 99n) / 100n;
  const ix = await (program.methods as any).withdraw(new BN(lp.toString()), new BN(min0.toString()), new BN(min1.toString())).accountsPartial({ ...lpAccounts(me), memoProgram: MEMO }).instruction();
  await sendIxs(`Remove ${fmt(pct, 2)}% liquidity`, [...wrap(me, 0n), ataIx(me, USDC), ix, unwrap(me)]);
}

// ---------- wallet (Wallet Standard: Phantom, Solflare, Backpack…) ----------
const { get, on } = getWallets();
const solWallets = () => get().filter((w: any) => w.chains.some((c: string) => c.startsWith("solana:")) && w.features["standard:connect"] && (w.features["solana:signTransaction"] || w.features["solana:signAndSendTransaction"]));
function showList() {
  const list = $("wallet-list"); list.innerHTML = ""; list.hidden = false;
  const ws = solWallets();
  if (!ws.length) { list.innerHTML = '<p class="small">No Solana wallet found. Install Phantom or Solflare, switch it to Devnet, then reload.</p>'; return; }
  for (const w of ws) { const b = document.createElement("button"); b.innerHTML = `<img alt="" src="${w.icon}"> ${w.name}`; b.onclick = () => connect(w); list.appendChild(b); }
}
async function connect(w: any) {
  const { accounts } = await w.features["standard:connect"].connect();
  if (!accounts?.length) return;
  wallet = w; account = accounts[0]; me = new PublicKey(account.address);
  $("connect-area").hidden = true; $("account").hidden = false;
  for (const id of ["swap-card", "lp-card", "pos-card"]) $(id).hidden = false;
  status(`Connected ${w.name} ${short(me.toBase58())} on Devnet.`); await refresh();
}
on("register", () => { if (!$("wallet-list").hidden) showList(); });

$("connect").onclick = showList;
$("dir-sol").onclick = () => { dirSolIn = true; $("dir-sol").classList.add("on"); $("dir-usdc").classList.remove("on"); $("swap-unit").textContent = "You pay (SOL)"; ($("swap-amt") as HTMLInputElement).placeholder = "e.g. 0.05"; quote(); };
$("dir-usdc").onclick = () => { dirSolIn = false; $("dir-usdc").classList.add("on"); $("dir-sol").classList.remove("on"); $("swap-unit").textContent = "You pay (scUSDC)"; ($("swap-amt") as HTMLInputElement).placeholder = "e.g. 2"; quote(); };
$("swap-amt").oninput = quote; $("lp-amt").oninput = lpQuote;
$("swap").onclick = doSwap; $("deposit").onclick = doDeposit; $("withdraw").onclick = doWithdraw;
const pl = $("prog-link") as HTMLAnchorElement; pl.href = EXPLORER(PROGRAM.toBase58()); pl.textContent = short(PROGRAM.toBase58());
const po = $("pool-link") as HTMLAnchorElement; po.href = EXPLORER(POOL.toBase58()); po.textContent = short(POOL.toBase58());
loadPool().catch((e) => status("Could not read the pool: " + e.message, "err"));
setInterval(() => { if (!busy) refresh().catch(() => {}); }, 20000);
