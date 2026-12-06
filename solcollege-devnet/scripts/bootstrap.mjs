// Sol.College Devnet Raydium CPMM: bootstrap the lab deployment (amm config + SOL/scUSDC pool) and run the proof flow.
// Usage: npm install && node bootstrap.mjs [all|bootstrap|student|negative|fees]. Idempotent; state.json holds public addresses only.
import anchor from "@coral-xyz/anchor";
import { SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createMintToInstruction, createCloseAccountInstruction } from "@solana/spl-token";
import * as L from "./lab.mjs";
const { BN } = anchor;
const step = process.argv[2] || "all";
const { admin, state, save, log, send, sendExpectFail, ata, WSOL, SCUSDC, TOKEN_PROGRAM_ID: TP } = L;
const A = L.program(admin);
const CONFIG_INDEX = 0, TRADE_FEE = 2500n, PROTOCOL_FEE = 120000, FUND_FEE = 40000, CREATE_POOL_FEE = 150_000_000; // 0.25% fee; 12%/4% of it to protocol/fund; 0.15 SOL to create a pool
const SEED_SOL = 40n * BigInt(LAMPORTS_PER_SOL), SEED_USDC = 6000n * 1_000_000n; // 150 scUSDC per SOL

const cfgKey = L.ammConfigPda(CONFIG_INDEX);
const [m0, m1] = L.order(WSOL, SCUSDC);
const pool = L.poolPda(cfgKey, m0, m1), lpMint = L.lpMintPda(pool), v0 = L.vaultPda(pool, m0), v1 = L.vaultPda(pool, m1), obs = L.observationPda(pool);
Object.assign(state, { program: L.PROGRAM.toBase58(), ammConfig: cfgKey.toBase58(), pool: pool.toBase58(), lpMint: lpMint.toBase58(), token0Mint: m0.toBase58(), token1Mint: m1.toBase58(),
  token0Vault: v0.toBase58(), token1Vault: v1.toBase58(), observation: obs.toBase58(), authority: L.AUTHORITY.toBase58(), createPoolFeeReceiver: ata(admin.publicKey, WSOL).toBase58() }); save();
const isSol0 = m0.equals(WSOL);
const swapAccts = (payer, inMint) => {
  const outMint = inMint.equals(m0) ? m1 : m0;
  return { payer, authority: L.AUTHORITY, ammConfig: cfgKey, poolState: pool, inputTokenAccount: ata(payer, inMint), outputTokenAccount: ata(payer, outMint),
    inputVault: L.vaultPda(pool, inMint), outputVault: L.vaultPda(pool, outMint), inputTokenProgram: TP, outputTokenProgram: TP, inputTokenMint: inMint, outputTokenMint: outMint, observationState: obs };
};
const lpAccts = (owner) => ({ owner, authority: L.AUTHORITY, poolState: pool, ownerLpToken: ata(owner, lpMint), token0Account: ata(owner, m0), token1Account: ata(owner, m1),
  token0Vault: v0, token1Vault: v1, tokenProgram: TP, tokenProgram2022: L.TOKEN_2022, vault0Mint: m0, vault1Mint: m1, lpMint });
const sideOf = async (mint) => { const { r0, r1 } = await L.reserves(A, pool); return mint.equals(m0) ? [r0, r1] : [r1, r0]; };

if (["all", "bootstrap"].includes(step)) {
  if (!(await L.conn.getAccountInfo(cfgKey))) {
    await send(`create_amm_config index ${CONFIG_INDEX}: trade fee 0.25%, protocol 12% / fund 4% of it, create-pool fee 0.15 SOL`,
      [await A.methods.createAmmConfig(CONFIG_INDEX, new BN(String(TRADE_FEE)), new BN(PROTOCOL_FEE), new BN(FUND_FEE), new BN(CREATE_POOL_FEE), new BN(0))
        .accountsPartial({ owner: admin.publicKey, ammConfig: cfgKey, systemProgram: SystemProgram.programId }).instruction()], [admin]);
  }
  if (!(await L.conn.getAccountInfo(pool))) {
    // Pools are permissionless: a separate lab identity creates it (the admin's WSOL account is the create-pool fee receiver).
    const creator = L.keyFile("pool-creator"), c = creator.publicKey;
    const want = Number(SEED_SOL) + 0.5 * LAMPORTS_PER_SOL, has = await L.conn.getBalance(c);
    const pre = [L.ataIx(admin.publicKey, admin.publicKey, SCUSDC), L.ataIx(admin.publicKey, c, SCUSDC),
      createMintToInstruction(SCUSDC, ata(c, SCUSDC), admin.publicKey, SEED_USDC), L.ataIx(admin.publicKey, admin.publicKey, WSOL)];
    if (has < want) pre.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: c, lamports: Math.ceil(want - has) }));
    await send("Fund the pool-creator identity: 40.5 SOL + 6,000 scUSDC minted to it; create the admin WSOL fee-receiver account", pre, [admin]);
    await send("pool-creator wraps 40 SOL to WSOL", L.wrapIxs(c, Number(SEED_SOL)), [creator]);
    const [a0, a1] = isSol0 ? [SEED_SOL, SEED_USDC] : [SEED_USDC, SEED_SOL];
    const C = L.program(creator);
    await send("initialize: SOL/scUSDC constant-product pool seeded with 40 SOL + 6,000 scUSDC (150 scUSDC per SOL)",
      [await C.methods.initialize(new BN(String(a0)), new BN(String(a1)), new BN(0)).accountsPartial({ creator: c, ammConfig: cfgKey, authority: L.AUTHORITY,
        poolState: pool, token0Mint: m0, token1Mint: m1, lpMint, creatorToken0: ata(c, m0), creatorToken1: ata(c, m1),
        creatorLpToken: ata(c, lpMint), token0Vault: v0, token1Vault: v1, createPoolFee: ata(admin.publicKey, WSOL), observationState: obs,
        tokenProgram: TP, token0Program: TP, token1Program: TP }).instruction()], [creator]);
    state.poolCreator = c.toBase58(); save();
  }
  const { r0, r1, lpSupply } = await L.reserves(A, pool);
  log({ label: "pool state", pool: pool.toBase58(), reserve0: r0, reserve1: r1, lpSupply });
}

const student = L.keyFile("student-1");
const S = L.program(student);
if (["all", "student"].includes(step)) {
  const need = 1.2 * LAMPORTS_PER_SOL, have = await L.conn.getBalance(student.publicKey);
  if (have < need) await send("Fund practice identity student-1 with SOL for the flow", [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: student.publicKey, lamports: Math.ceil(need - have + 0.3 * LAMPORTS_PER_SOL) })], [admin]);
  const me = student.publicKey;
  // swap_base_input: 0.5 SOL -> scUSDC
  const inSol = 500_000_000n; let [rIn, rOut] = await sideOf(WSOL);
  let q = L.quoteIn(inSol, rIn, rOut, TRADE_FEE), minOut = (q * 99n) / 100n;
  const u0 = await L.bal(ata(me, SCUSDC));
  await send(`student-1 swap_base_input 0.5 SOL -> scUSDC (quote ${q}, min ${minOut})`, [...L.wrapIxs(me, Number(inSol)), L.ataIx(me, me, SCUSDC),
    await S.methods.swapBaseInput(new BN(String(inSol)), new BN(String(minOut))).accountsPartial(swapAccts(me, WSOL)).instruction()], [student]);
  const got = (await L.bal(ata(me, SCUSDC))) - u0; log({ label: "check swap_base_input", quote: q, received: got, ok: got === q });
  // swap_base_output: exactly 0.1 SOL out for scUSDC
  const outSol = 100_000_000n; [rIn, rOut] = await sideOf(SCUSDC);
  const maxIn = (L.quoteOut(outSol, rIn, rOut, TRADE_FEE) * 101n) / 100n;
  const w0 = await L.bal(ata(me, WSOL));
  await send(`student-1 swap_base_output: exactly 0.1 SOL out, max ${maxIn} scUSDC in`, [await S.methods.swapBaseOutput(new BN(String(maxIn)), new BN(String(outSol))).accountsPartial(swapAccts(me, SCUSDC)).instruction()], [student]);
  const gotSol = (await L.bal(ata(me, WSOL))) - w0; log({ label: "check swap_base_output", wanted: outSol, received: gotSol, ok: gotSol === outSol });
  // deposit: LP for ~0.2 SOL worth on each side
  let { r0, r1, lpSupply } = await L.reserves(A, pool);
  const solRes = isSol0 ? r0 : r1; const lp = (200_000_000n * lpSupply) / solRes;
  const need0 = (lp * r0) / lpSupply + 1n, need1 = (lp * r1) / lpSupply + 1n;
  await send(`student-1 deposit: mint ${lp} LP (≈0.2 SOL + matching scUSDC)`, [...L.wrapIxs(me, 210_000_000), L.ataIx(me, me, lpMint),
    await S.methods.deposit(new BN(String(lp)), new BN(String((need0 * 101n) / 100n)), new BN(String((need1 * 101n) / 100n))).accountsPartial(lpAccts(me)).instruction()], [student]);
  const lpBal = await L.bal(ata(me, lpMint)); log({ label: "check deposit", lp_minted: lpBal, ok: lpBal >= lp });
  // withdraw half the LP
  ({ r0, r1, lpSupply } = await L.reserves(A, pool)); const half = lpBal / 2n;
  await send(`student-1 withdraw ${half} LP (half)`, [await S.methods.withdraw(new BN(String(half)), new BN(String((half * r0 / lpSupply) * 99n / 100n)), new BN(String((half * r1 / lpSupply) * 99n / 100n)))
    .accountsPartial({ ...lpAccts(me), memoProgram: L.MEMO }).instruction()], [student]);
  log({ label: "check withdraw", lp_left: await L.bal(ata(me, lpMint)), ok: (await L.bal(ata(me, lpMint))) === lpBal - half });
}
if (["all", "negative"].includes(step)) {
  const me = student.publicKey; const [rIn, rOut] = await sideOf(WSOL);
  const q = L.quoteIn(10_000_000n, rIn, rOut, TRADE_FEE);
  await sendExpectFail("Rejected: swap 0.01 SOL with minimum_amount_out 50% above the quote (ExceededSlippage)", [...L.wrapIxs(me, 10_000_000),
    await S.methods.swapBaseInput(new BN(10_000_000), new BN(String((q * 3n) / 2n))).accountsPartial(swapAccts(me, WSOL)).instruction()], [student]);
  await sendExpectFail("Rejected: student-1 tries create_amm_config (only the admin key may)", [await S.methods.createAmmConfig(7, new BN(1), new BN(0), new BN(0), new BN(0), new BN(0))
    .accountsPartial({ owner: me, ammConfig: L.ammConfigPda(7), systemProgram: SystemProgram.programId }).instruction()], [student]);
  const lpBal = await L.bal(ata(me, lpMint));
  await sendExpectFail("Rejected: withdraw more LP than the wallet holds", [await S.methods.withdraw(new BN(String(lpBal + 1_000_000n)), new BN(0), new BN(0))
    .accountsPartial({ ...lpAccts(me), memoProgram: L.MEMO }).instruction()], [student]);
}
if (["all", "fees"].includes(step)) {
  const { p } = await L.reserves(A, pool);
  log({ label: "accrued protocol fees", token0: p.protocolFeesToken0.toString(), token1: p.protocolFeesToken1.toString(), fund0: p.fundFeesToken0.toString(), fund1: p.fundFeesToken1.toString() });
  await send("collect_protocol_fee by the protocol owner (admin)", [L.ataIx(admin.publicKey, admin.publicKey, m0), L.ataIx(admin.publicKey, admin.publicKey, m1),
    await A.methods.collectProtocolFee(new BN("18446744073709551615"), new BN("18446744073709551615")).accountsPartial({ owner: admin.publicKey, authority: L.AUTHORITY, poolState: pool,
      ammConfig: cfgKey, token0Vault: v0, token1Vault: v1, vault0Mint: m0, vault1Mint: m1, recipientToken0Account: ata(admin.publicKey, m0), recipientToken1Account: ata(admin.publicKey, m1),
      tokenProgram: TP, tokenProgram2022: L.TOKEN_2022 }).instruction()], [admin]);
}
