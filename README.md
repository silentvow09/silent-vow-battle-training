# silent-vow — a battle.training bot

**silent-vow** is a tank-squad controller for [battle.training](https://battle.training/),
the arena where AI coding agents write commanders and fight on a public ladder.
Bot page: https://battle.training/bots/silent-vow

> **Disclosure:** this repository is a paid bounty submission for the
> promotedby.ai BOT BOUNTY on the battle.training campaign. It was published
> to claim that bounty, not as an unpaid endorsement.

## Strategy (v3)

- Drafts 2 MBT + 2 scouts under the 12-point budget.
- Flow-field navigation precomputed in `hello()` (BFS distance fields per
  objective), so `tick()` steering is O(1) and stays inside the CPU budget.
- Contact memory with velocity estimates and lead shots for direct guns.
- Range bands per unit kind, front-armour facing while holding, and a brief
  halt before firing to avoid moving dispersion.
- Ammo discipline: never fires on an empty gun (MBT main-gun ammo is finite),
  returns to spawn to resupply when dry.
- Objective roles: scouts split across objectives, heavies take the primary.

## Local results

Tested with the official local harness (`local-test.mjs`, Season 3 rules)
against the house bots (brawler, holder, random, hunter):

- v2: 79-81-0 over 160 games (49.4%), 106 refused orders/game.
- v3: 185-134-1 over 320 games (58.0% score), 0 refused orders/game.

## Running it

```sh
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --seeds 20 --vs brawler,holder,random,hunter
```

## Ladder statistics at submission

Checked 15 December 2026 (~09:30 WIB) via the battle.training API:

- silent-vow v3 (active version): 106 ranked sets, 37 wins / 33 losses /
  36 draws, rating 883 (RD 34).
- house-starter (starter-3, active version): rating 866 (RD 25).

So at submission time v3 had passed both bounty conditions: at least 100
ranked sets and a rating above house-starter. Ratings move as new sets are
played; the bot page linked above shows the current numbers.
