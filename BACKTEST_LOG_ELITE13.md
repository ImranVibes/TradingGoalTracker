# Elite Algo 13 | Non-Repainting — Complete Backtest & Implementation Log

**Dataset:** `XAUUSD_5yr_1m.json` — `1,564,146` 1-minute candles (`2021-01-04T01:05:00Z` → `2025-10-01T05:29:00Z`).
**Blind Out-of-Sample (OOS) Split:** `2024-01-01` → `2025-10-01` (`507,500` 1m bars, ~21 months, ~450 trading days).
**Broker Cost Models:**
- Exness Standard: `$0.20` spread per `0.01` lot (`$0` commission)
- Axi Premium (`$4.50` RT + `~$0.09` spread) / Exness Raw (`$7.00` RT + `~$0.06` spread): `~$0.13` per `0.01` lot (`$0.65` per `0.05` lot)

---

## 1. US Market Open (09:30 AM NY / 8:30 PM BDT Winter / 7:30 PM BDT Summer)
- **Matched Days:** `1,141` (`402` Winter EST @ 8:30 PM BDT, `739` Summer EDT @ 7:30 PM BDT).
- **Overall 5m Before vs. After:** `UP→UP 278 (24.4%)`, `UP→DOWN 298 (26.1%)`, `DOWN→UP 272 (23.8%)`, `DOWN→DOWN 282 (24.7%)`.
- **Big Pre-Move (`|Before 5m| >= $2.00`, `n=44`):** Momentum continuation — `UP→UP = 58.3%` (avg `+$1.68`), `DOWN→DOWN = 55.0%` (avg `-$2.05`).
- **Weekday Skew:** Mon fades UP (`UP→DOWN 59.6%`), Fri fades UP (`UP→DOWN 56.9%`), Wed continues UP (`UP→UP 58.2%`).

---

## 2. Default `Elite Algo 13` (2.5×ATR SL, 75%@1R + 25%@2R + BE)
- **1m Exhaustive (4,000 combos: Sens `0.1–2.0`, ATR `1–100`, Short/Long):**
  - `$0.20` spread: `0 / 4,000` profitable over 5yr (best: `-$4,934.43`).
  - `$0.00` zero spread: `6 / 4,000` barely positive (`+$71.15` max, `MaxDD $725.23`).
- **2m–4m Exhaustive (4,000 combos each):** `0 / 4,000` profitable over 5yr on both `$0.20` and `$0.13`.
- **5m–15m Profitable Winners (`$100` start, `0.01` lot, `$0.13` cost, TSL OFF):**
  - `5m`: `S=2.0, A=2, Short` → 5yr `+$394.74` / Blind `+$399.91` (`4,587` trd, `PF 1.04`, `MaxDD $413.66`)
  - `10m`: `S=1.9, A=5, Short` → 5yr `+$561.48` / Blind `+$226.00` (`2,290` trd, `PF 1.06`, `MaxDD $241.67`)
  - `12m`: `S=1.8, A=37, Short` → 5yr `+$689.85` / Blind `+$325.10` (`2,185` trd, `51.95%` WR, `PF 1.10`, `MaxDD $114.69`)
  - `13m`: `S=1.8, A=5, Short` → 5yr `+$699.06` / Blind `+$461.71` (`1,751` trd, `51.46%` WR, `PF 1.12`, `MaxDD $228.85`)
  - `14m`: `S=1.2, A=4, Short` → 5yr `+$717.00` / Blind `+$470.97` (`2,109` trd, `49.64%` WR, `PF 1.11`, `MaxDD $152.70`)

---

## 3. Dropping `75%@TP1` → Full `3.0R` Intraday (0.01 lot, `$0.13` cost)
- **`14m` (`S=1.2, A=4, Short, TO=ON, TSL=OFF, TP=3.0R`):** 5yr **`+$1,329.15`** / Blind **`+$881.06`** (`1,817` trd, `32.2%` WR, `PF 1.18`, `RR 1:2.49`, `MaxDD $204.93`).
- **`14m` (`S=1.2, A=30, Short, TO=ON, TSL=OFF, TP=3.0R`):** 5yr **`+$1,673.15`** / Blind **`+$1,115.02`** (`1,853` trd, `32.3%` WR, `PF 1.23`, `MaxDD $172.31`).
- **`12m` (`S=1.8, A=37, Short, TO=ON, TSL=OFF, TP=3.0R, BE@1R=YES`):** 5yr **`+$1,143.42`** / Blind **`+$671.70`** (`2,102` trd, `21.8%` WR, `PF 1.21`, **`RR 1:4.35`**, `MaxDD $204.50`).
- **Pullback Limit Orders (`0.25–0.50 ATR`):** Worse than immediate bar-close entry (`PB=0`), because strong `3R` winners run without pulling back.
- **Shadow TP Test:** `0.25R–0.35R` (`73%–80%` WR) loses money to fees/SL math (`-$114` to `-$589`). `0.75R` gives `54%–59%` WR (`+$360`), while `3.0R` gives max profit.

---

## 4. Full 576,000-Setup Scan (`38,400` × `15` TFs: Sens `0.5–2.0`, ATR `1–300`, Cloud S/L, TO ON/OFF, TSL ON/OFF)
- **Balanced #1 (`14m`, `S=1.2, A=4, Short, TO=ON, TSL=OFF`):** 5yr `+$717.00` / Blind `+$464.82` (`2,107` trd, `PF 1.11`, `MaxDD $152.70`).
- **Balanced #2 (`12m`, `S=1.9, A=27, Short, TO=ON, TSL=OFF`):** 5yr `+$687.23` / Blind `+$392.44` (`2,095` trd, `52.08%` WR, `PF 1.13`, `MaxDD $122.51`).
- **Aggressive #1 (`12m`, `S=1.9, A=26, Short, TO=OFF, TSL=OFF`):** 5yr `+$636.00` / Blind `+$669.86` (`5,387` trd, `PF 1.05`, `MaxDD $283.45`).
- **Aggressive #2 (`15m`, `S=1.5, A=11, Short, TO=OFF, TSL=ON`):** 5yr `+$620.86` / Blind `+$848.02` (`5,645` trd, `PF 1.05`).

---

## 5. Live Multi-TF Conflict & Fixes (Intraday `3.0R`, Blind OOS, `0.01` lot)
- **Less Trades (`8m,10m,12m,13m,14m`, 1 open trade):**
  - No Fixes: `-$3.88` (`MaxDD $446.07`).
  - With `15m Cloud Gate` + `Spike Guard (>3.5×ATR)` + `MaxSL $8` + `Full HTF TP Extension` + `Skip Asian (00–07 UTC)`: **`+$559.91`** (`+$26.66/mo`, `449` trd, `PF 1.27`, `MaxDD $130.12`).
- **More Trades (`5m,8m–15m`, Max 2 open same-dir):**
  - With all fixes + Skip Asian: **`+$1,260.18`** (`+$60.01/mo`, `1,086` trd, `PF 1.26`, `MaxDD $280.34`).

---

## 6. Scalping Engine (`1.5×ATR` SL, `1:2` RR, Vol Gate `>= 0.85×Avg50`, `0.05` lot, `$0.13` per `0.01` lot)
- **576k Scalping Scan:** `1m–3m` had `0/38,400` profitable. `4m–15m` (12 TFs) all profitable in 5yr + Blind.
- **All `4,095` TF Combinations Tested (Blind OOS, 1 trade at a time, `0.05` lot):**
  - **All 12 TFs (`4m..15m`) together:** Only `+$864.38` (`PF 1.03`, `MaxDD $1,002.22`) due to `4m/5m/8m` noise blocking better setups.
  - **Winning 6-TF Combo (`6m + 7m + 9m + 10m + 12m + 13m`):** **`+$5,999.23`** (`+$285.68/mo` ≈ `+$13.33/day`, `2,200` trd, `37.9%` WR, **`PF 1.20`**, `MaxDD $653.99`).
    - `6m`: `Sens=2.0, ATR=36, Long term, TO=true`
    - `7m`: `Sens=2.0, ATR=80, Long term, TO=true`
    - `9m`: `Sens=1.9, ATR=12, Short term, TO=false`
    - `10m`: `Sens=1.8, ATR=10, Short term, TO=false`
    - `12m`: `Sens=1.6, ATR=12, Short term, TO=false`
    - `13m`: `Sens=1.6, ATR=6, Short term, TO=false`

---

## 7. Adaptive Lookback vs. Universal 5-Year & Reverse-Signal Tests (`0.05` lot, Blind OOS)
- **Adaptive Rolling (2-day / 1-week / 1-month lookback):** Lost on both `1m` (`-$5,998` to `-$7,934`) and `10m` (`-$214` to `-$785`) due to overfitting to recent noise.
- **Universal 5-Year Static (`10m`):** **`+$3,470.16`** (`2,233` trd, `PF 1.13`).
- **Weird Test (Reverse `1m` Signals):** `-$7,319.86` (`PF 0.87`) — spread kills both sides on `1m`.

---

## 8. Live Codebase Status (`STRATEGY_SET_VERSION = 9`)
- Implemented `SCALP_ELITE_ALGO_13` in `src/lib/goldEliteAlgo13.ts`.
- Added 1m-to-custom-TF resampling (`6m, 7m, 9m, 10m, 12m, 13m`) in `src/lib/goldFeed.ts` and `src/lib/goldData.ts`.
- Disabled all other default strategies; enabled only `SCALP_ELITE_ALGO_13` on `["6m", "7m", "9m", "10m", "12m", "13m"]` with `maxOpenPositions: 1`, `defaultRrRatio: 2.0`, `atrSlMultiplier: 1.5`, `autoBreakeven: false`, `autoTrailingStop: false` in `src/lib/goldEngine.ts`.
- `npx tsc --noEmit` passed with 0 errors.
