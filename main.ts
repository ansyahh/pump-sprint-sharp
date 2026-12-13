// Sharp Sprint — a pump.fun paper-trading bot for the make.fun replay harness.
//
// Idea, in one paragraph: most fresh bonding curves bleed to zero, so this bot
// never buys a coin just for existing. It watches every new curve, keeps a
// short memory of its trades, and only spends paper SOL once strangers have
// already proven demand: several distinct buyers, buy volume clearly ahead
// of sell volume, real SOL reserve deep enough that our own order is small,
// and price rising but not yet vertical. Positions are then managed, not
// held on hope: a trailing stop under the best price seen, a hard stop, a
// time stop, and an immediate exit if the creator starts selling. Small,
// repeatable stakes across many coins keep drawdown shallow while the
// guardrail (round trips on at least 20 coins) is met by turnover, and a
// late-window mode loosens entry so the count is never left short.

import { createInterface } from 'node:readline';

// ------------------------------------------------------------------ tuning
const SOL = 1_000_000_000n;
const STAKE = SOL / 10n; // 0.10 SOL target; the 1%-of-reserve cap usually binds first // 0.15 SOL target; the 1%-of-reserve cap usually binds first // 0.25 SOL target; the 1%-of-reserve cap usually binds first // 0.10 SOL target; the 1%-of-reserve cap usually binds first
const MIN_STAKE = SOL / 50n; // 0.02 SOL: below this a round trip is pointless
const MAX_SLIPPAGE_BPS = 300; // latency is 2 slots; curves move fast
const ENTRY_MIN_RESERVE = 4n * SOL; // real SOL reserve before we join
const ENTRY_MIN_BUY_VOL = 3n * SOL;
const ENTRY_MIN_BUYS = 12;
const ENTRY_MIN_BUYERS = 6;
const ENTRY_MIN_BUY_SHARE = 0.5; // buy volume / total volume
const ENTRY_MIN_MULT = 0.9; // price vs creation price
const ENTRY_MAX_MULT = 3.5; // above this we are chasing the top
const ENTRY_MIN_AGE_SLOTS = 0;
const ENTRY_MAX_AGE_SLOTS = 12000; // ~40 minutes: stale curves rarely revive
const MOMENTUM_SLOTS = 250;
const ENTRY_MAX_PEAK_FRAC = 0.6; // only buy after a real pullback from the peak // look-back for the recent-rise check
const MOMENTUM_MIN_RISE = 1.0;
const STOP_LOSS = 0.82; // exit at -32% from entry price
const TRAIL_ARM = 1.35; // trailing stop arms after +45%
const TRAIL_GIVEBACK = 0.85; // then exit 28% under the peak
const TAKE_PROFIT = 1.5; // bank a near-triple outright
const MAX_HOLD_SLOTS = 3000; // ~60 minutes, then free the slot
const LATE_SLOT = 42000; // after this, prioritise the 20-coin guardrail
const TARGET_COINS = 24;

// ------------------------------------------------------------------ types
type Order =
  | { side: 'buy'; client_id: string; mint: string; quote_lamports: string; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; mint: string; token_amount: string; max_slippage_bps: number };

interface Curve {
  mint: string;
  creator: string;
  createdSlot: number;
  complete: boolean;
  virtualQuote: bigint;
  virtualToken: bigint;
  realQuote: bigint;
  firstPrice: number;
  peakPrice: number;
  buys: number;
  sells: number;
  buyVol: bigint;
  sellVol: bigint;
  buyers: Set<string>;
  creatorSold: boolean;
  history: { slot: number; price: number }[];
  decided: boolean; // bought once or passed for good
}

interface Holding {
  mint: string;
  tokens: bigint;
  cost: bigint;
  entryPrice: number;
  peakPrice: number;
  boughtSlot: number;
  sellSent: boolean;
}

// ------------------------------------------------------------------ state
let maxOpen = 5;
let maxOrders = 16;
let maxOrderBps = 100n;
let txFee = 105_000n;
let cash = 10n * SOL;
let firstSlot = -1;
let orderSeq = 0;
const curves = new Map<string, Curve>();
const holdings = new Map<string, Holding>();
const pendingBuys = new Map<string, string>(); // client_id -> mint
const pendingSells = new Set<string>(); // mints with a sell in flight
const roundTripped = new Set<string>();

function priceOf(c: Curve): number {
  if (c.virtualToken === 0n) return 0;
  return Number(c.virtualQuote) / Number(c.virtualToken);
}

function freshCurve(mint: string, creator: string, slot: number, vq: bigint, vt: bigint): Curve {
  const c: Curve = {
    mint, creator, createdSlot: slot, complete: false,
    virtualQuote: vq, virtualToken: vt, realQuote: 0n,
    firstPrice: 0, peakPrice: 0, buys: 0, sells: 0,
    buyVol: 0n, sellVol: 0n, buyers: new Set(), creatorSold: false,
    history: [], decided: false,
  };
  c.firstPrice = priceOf(c);
  c.peakPrice = c.firstPrice;
  curves.set(mint, c);
  return c;
}

function notePrice(c: Curve, slot: number): void {
  const p = priceOf(c);
  if (p > c.peakPrice) c.peakPrice = p;
  const last = c.history[c.history.length - 1];
  if (!last || slot - last.slot >= 20) {
    c.history.push({ slot, price: p });
    while (c.history.length > 0 && slot - c.history[0].slot > MOMENTUM_SLOTS * 2) c.history.shift();
  }
  const h = holdings.get(c.mint);
  if (h && p > h.peakPrice) h.peakPrice = p;
}

function recentRise(c: Curve, slot: number): number {
  const now = priceOf(c);
  let old = 0;
  for (const s of c.history) {
    if (s.slot <= slot - MOMENTUM_SLOTS) old = s.price;
    else break;
  }
  if (old === 0) old = c.history[0]?.price ?? 0;
  return old > 0 ? now / old : 1;
}

// ------------------------------------------------------------------ events
function onEvent(e: any, slot: number): void {
  if (e.event === 'CreateEvent') {
    if (!curves.has(e.mint)) {
      freshCurve(e.mint, e.creator ?? '', slot, BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
    }
    return;
  }
  if (e.event === 'CompleteEvent') {
    const c = curves.get(e.mint);
    if (c) c.complete = true;
    return;
  }
  if (e.event !== 'TradeEvent') return;
  let c = curves.get(e.mint);
  if (!c) {
    c = freshCurve(e.mint, e.creator ?? '', slot, BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
  }
  c.virtualQuote = BigInt(e.virtual_quote_reserves);
  c.virtualToken = BigInt(e.virtual_token_reserves);
  c.realQuote = BigInt(e.real_quote_reserves);
  const amount = BigInt(e.quote_amount ?? e.sol_amount ?? '0');
  if (e.is_buy) {
    c.buys += 1;
    c.buyVol += amount;
    if (e.user) c.buyers.add(e.user);
  } else {
    c.sells += 1;
    c.sellVol += amount;
    if (e.user && c.creator && e.user === c.creator) c.creatorSold = true;
  }
  notePrice(c, slot);
}

function onFill(f: any, slot: number): void {
  if (f.side === 'buy') {
    const mint = pendingBuys.get(f.client_id);
    pendingBuys.delete(f.client_id);
    if (f.status === 'filled' && mint) {
      const c = curves.get(mint);
      holdings.set(mint, {
        mint,
        tokens: BigInt(f.token_amount),
        cost: BigInt(f.quote_lamports),
        entryPrice: c ? priceOf(c) : 0,
        peakPrice: c ? priceOf(c) : 0,
        boughtSlot: slot,
        sellSent: false,
      });
    }
    return;
  }
  pendingSells.delete(f.mint);
  if (f.status === 'filled') {
    roundTripped.add(f.mint);
    holdings.delete(f.mint);
  } else {
    const h = holdings.get(f.mint);
    if (h) h.sellSent = false;
  }
}

// ------------------------------------------------------------------ logic
function shouldExit(h: Holding, slot: number): boolean {
  const c = curves.get(h.mint);
  if (!c || c.complete) return false; // harness closes completed curves itself
  if (c.creatorSold) return true;
  const p = priceOf(c);
  if (h.entryPrice <= 0 || p <= 0) return slot - h.boughtSlot > MAX_HOLD_SLOTS;
  const mult = p / h.entryPrice;
  if (mult >= TAKE_PROFIT) return true;
  if (mult <= STOP_LOSS) return true;
  if (h.peakPrice / h.entryPrice >= TRAIL_ARM && p <= h.peakPrice * TRAIL_GIVEBACK) return true;
  if (slot - h.boughtSlot > MAX_HOLD_SLOTS) return true;
  return false;
}

function entryScore(c: Curve, slot: number, late: boolean): number {
  // Returns -1 for "do not buy", else a rank score (higher is better).
  if (c.complete || c.decided || holdings.has(c.mint)) return -1;
  const age = slot - c.createdSlot;
  if (age < ENTRY_MIN_AGE_SLOTS || age > ENTRY_MAX_AGE_SLOTS) return -1;
  if (c.creatorSold) return -1;
  const minReserve = late ? ENTRY_MIN_RESERVE / 2n : ENTRY_MIN_RESERVE;
  if (c.realQuote < minReserve) return -1;
  if (c.buyVol < (late ? ENTRY_MIN_BUY_VOL / 2n : ENTRY_MIN_BUY_VOL)) return -1;
  if (c.buys < (late ? 5 : ENTRY_MIN_BUYS)) return -1;
  if (c.buyers.size < (late ? 3 : ENTRY_MIN_BUYERS)) return -1;
  const total = c.buyVol + c.sellVol;
  const share = total > 0n ? Number(c.buyVol) / Number(total) : 0;
  if (share < (late ? 0.55 : ENTRY_MIN_BUY_SHARE)) return -1;
  const p = priceOf(c);
  if (c.firstPrice <= 0 || p <= 0) return -1;
  const mult = p / c.firstPrice;
  if (mult < ENTRY_MIN_MULT || mult > ENTRY_MAX_MULT) return -1;
  if (p > c.peakPrice * ENTRY_MAX_PEAK_FRAC) return -1;
  const rise = recentRise(c, slot);
  if (rise < (late ? 1.0 : MOMENTUM_MIN_RISE)) return -1;
  // Prefer deep reserves, broad buying, and a rising tape; penalise vertical.
  return Number(c.realQuote / SOL) * share * rise / Math.max(1, mult - 0.6);
}

function decide(slot: number): Order[] {
  const orders: Order[] = [];
  // Exits first: they free slots and bank whatever the tape gave us.
  for (const h of holdings.values()) {
    if (orders.length >= maxOrders) break;
    if (h.sellSent || pendingSells.has(h.mint)) continue;
    if (!shouldExit(h, slot)) continue;
    h.sellSent = true;
    pendingSells.add(h.mint);
    orders.push({
      side: 'sell', client_id: `o${++orderSeq}`, mint: h.mint,
      token_amount: h.tokens.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS,
    });
  }
  // Entries: fill free slots with the best-scoring fresh curves.
  const committed = new Set<string>([...holdings.keys(), ...pendingBuys.values()]);
  let slots = maxOpen - committed.size;
  if (slots <= 0) return orders;
  const elapsed = firstSlot >= 0 ? slot - firstSlot : 0;
  const counted = roundTripped.size + committed.size;
  const late = elapsed > LATE_SLOT && counted < TARGET_COINS;
  const ranked: { c: Curve; score: number }[] = [];
  for (const c of curves.values()) {
    const score = entryScore(c, slot, late);
    if (score >= 0) ranked.push({ c, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  for (const { c } of ranked) {
    if (slots <= 0 || orders.length >= maxOrders) break;
    const cap = (c.realQuote * maxOrderBps) / 10_000n;
    let stake = cap < STAKE ? cap : STAKE;
    if (stake < MIN_STAKE) continue;
    const pendingSpend = [...pendingBuys.keys()].length; // fees for in-flight buys
    const budget = cash - txFee * BigInt(pendingSpend + 2);
    if (budget < MIN_STAKE) break;
    if (stake > budget) stake = budget;
    c.decided = true;
    const id = `o${++orderSeq}`;
    pendingBuys.set(id, c.mint);
    orders.push({
      side: 'buy', client_id: id, mint: c.mint,
      quote_lamports: stake.toString(), max_slippage_bps: MAX_SLIPPAGE_BPS,
    });
    cash -= stake + txFee;
    slots -= 1;
  }
  return orders;
}

// ------------------------------------------------------------------ wire
const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    maxOpen = msg.caps.max_open_positions;
    maxOrders = msg.caps.max_orders_per_batch;
    maxOrderBps = BigInt(msg.caps.max_order_bps_of_real_reserve);
    txFee = BigInt(msg.fees.base_fee_lamports) + BigInt(msg.fees.priority_fee_lamports);
    cash = BigInt(msg.capital.lamports);
    continue;
  }
  if (msg.type === 'done') break;
  if (msg.type !== 'batch') continue;
  if (firstSlot < 0) firstSlot = msg.slot;
  for (const f of msg.fills ?? []) onFill(f, msg.slot);
  // Account is ground truth for cash and token balances.
  cash = BigInt(msg.account.cash_lamports);
  for (const pos of msg.account.positions ?? []) {
    const h = holdings.get(pos.mint);
    if (h) {
      h.tokens = BigInt(pos.token_amount);
      h.cost = BigInt(pos.cost_lamports);
    }
  }
  for (const e of msg.events ?? []) onEvent(e, msg.slot);
  for (const m of msg.marks ?? []) {
    const c = curves.get(m.mint);
    if (!c) continue;
    c.virtualQuote = BigInt(m.virtual_quote_reserves);
    c.virtualToken = BigInt(m.virtual_token_reserves);
    c.realQuote = BigInt(m.real_quote_reserves);
    notePrice(c, msg.slot);
  }
  const orders = decide(msg.slot);
  process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
}
