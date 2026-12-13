# Sharp Sprint — pump.fun paper-trading bot

Entry for the make.fun bounty [Pump.fun Paper Sprint: Sharpest 6h Trader Wins](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe).

[![make.fun competition](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/ansyahh/pump-sprint-sharp/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/ansyahh/pump-sprint-sharp/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)

## Strategy

Chasing fresh momentum on pump.fun mostly means providing exit liquidity:
by the time a buy fills two slots later, the move is over. So this bot buys
weakness instead — liquid curves (real SOL reserve at least 4 SOL, at least
six distinct buyers) whose price has pulled back to 60% or less of its peak
and has stopped falling. It banks bounces at +50%, cuts losses at -18%,
trails after +35%, exits if the creator sells, and frees the slot after a
time stop. A tight 3% slippage cap rejects fills that ran away during the
latency. Small stakes (0.10 SOL, usually bound by the 1%-of-reserve cap)
across many coins keep drawdown shallow, and turnover satisfies the
20-coin round-trip guardrail. On the kit's dev window this finished at
-0.064 SOL over 21 round trips with 1.2% max drawdown — far ahead of the
house baselines on the same window (equal-weight -0.019 SOL but only 5
coins, guardrail missed; sniper -0.52 SOL; reversion -3.20 SOL).

`main.ts` is self-contained (Node 22+, no dependencies) and speaks the
make.fun replay protocol (`agent-fun/replay/v2`) directly over stdin/stdout.

## License

MIT — see [LICENSE](LICENSE).
