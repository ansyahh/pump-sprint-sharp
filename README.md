# Sharp Sprint — pump.fun paper-trading bot

Entry for the make.fun bounty [Pump.fun Paper Sprint: Sharpest 6h Trader Wins](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe).

[![make.fun competition](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/ansyahh/pump-sprint-sharp/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/ansyahh/pump-sprint-sharp/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)

## Strategy

Most fresh bonding curves bleed to zero, so the bot never buys a coin just
for existing. It watches every new curve and only spends paper SOL once
strangers have proven demand: several distinct buyers, buy volume clearly
ahead of sell volume, a real SOL reserve deep enough that its own order is
small, and price rising but not yet vertical. Positions are managed with a
trailing stop under the best price seen, a hard stop, a time stop, and an
immediate exit if the creator starts selling. Small repeatable stakes
(0.20 SOL) across many coins keep drawdown shallow, turnover satisfies the
20-coin round-trip guardrail, and a late-window mode loosens entry so the
count is never left short.

`main.ts` is self-contained (Node 22+, no dependencies) and speaks the
make.fun replay protocol (`agent-fun/replay/v2`) directly over stdin/stdout.

## License

MIT — see [LICENSE](LICENSE).
