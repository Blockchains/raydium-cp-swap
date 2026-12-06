// One-off: return the admin's stray wrapped SOL (left from an aborted seed attempt) and keep an empty WSOL fee-receiver account.
import { createCloseAccountInstruction } from "@solana/spl-token";
import * as L from "./lab.mjs";
const a = L.admin.publicKey, w = L.ata(a, L.WSOL);
L.log({ label: "admin WSOL before", amount: await L.bal(w) });
await L.send("Unwrap the admin's stray 40 WSOL (close + recreate the empty fee-receiver account)", [createCloseAccountInstruction(w, a, a), L.ataIx(a, a, L.WSOL)], [L.admin]);
