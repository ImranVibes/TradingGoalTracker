# Verified Gold Backtest Stats & Live Config (Source of Truth)

Last verified: 2026-12-22 directly from `test_3000_blind_oos.mjs` (`1m` exact intra-bar SL/TP resolution, `1,564,146` real XAUUSD 1m bars, `2021-01-04` to `2025-10-01`).

## Starting Balance
- **`$200`** starting balance in `test_3000_blind_oos.mjs`.

## Exact Verified Results (`$200` start)
| Portfolio | 5yr Net | 5yr PF | 5yr Max DD | Min Balance | Blind OOS (21mo) Net | Blind PF | Blind Max DD |
|---|---:|---:|---:|---:|---:|---:|---:|
| Live v11 (`MO=1`, `0.01` fixed) | `+$1,983` | `1.12` | `$206` | `$82` | `+$1,558` | `1.21` | `$171` |
| v11 + FISH11 (`MO=2`, `0.01` fixed) | `+$2,994` | `1.10` | `$460` | `$74` | `+$2,504` | `1.19` | `$325` |
| v11 + FISH11 (`MO=1`, `+0.01 / $500`) | `+$11,805` | `1.17` | `$4,048` | `$29` | `+$4,537` | `1.19` | `$1,476` |
| v11 + FISH11 (`MO=1`, `+0.01 / $400`) | `+$19,953` | `1.16` | `$8,153` | `$29` | `+$7,619` | `1.17` | `$3,292` |

## Important Warning
- With **`$200` start**, minimum balance dipped to **`$82` (`MO=1`, fixed)**, **`$74` (`MO=2`, fixed)**, and **`$29` (`+0.01 / $400`)** before recovering.
- With **`+0.01 / $400`**, a **`$5,000` Axi Demo** balance trades **`0.12` lots** (`Math.floor(5000 / 400) * 0.01`).

## Live Config Applied (`STRATEGY_SET_VERSION = 15`)
- `autoEquityLotScalingEnabled`: `true`
- `autoLotStepUsd`: `400` (`+0.01` lot per `$400` equity; scales up AND down, floor `0.01`, cap `autoLotMaxLots = 0.50`)
- Enabled timeframes: `6m`, `9m` (`ROUND_NUMBER_SWEEP`), `11m` (`FISHER_M11_11M`), `12m` (`ELITE_ALGO_13_INTRADAY`)
- `maxOpenPositions`: `1`
- `intradayMaxSlUsd`: `8.0` (hard `$8.00/oz` SL cap vs live price)
- `cooldownMinutes`: `3`
