# The Cleaner

The Grail's No.1 in non-handicaps. A clean daily sheet, one win bet per
qualifier, **0.5% of the rolling bank** — no ladder, no each-way, no Position
Payout.

Static PWA. No backend. It reads one `data/cleaner.json` file, so it can work
offline once loaded over HTTPS (or localhost).

## The rule

For every Holy Grail race day:

1. **8+ live runners** — after non-runners.
2. **Grail rank 1** — the top horse on the published Grail sheet.
3. **True non-handicap** — Sporting Life's own `has_handicap` race flag, not a
   guess from the race name.
4. **No novice or conditions races.**
5. **Win only** — back the horse to win. 0.5% of the bank at the time of the
   bet, rounded to the penny.
6. **No bet if the price is missing.**

The `VALUE` badge is not a separate filter. It means the Grail No.1 is **not**
the betting-forecast favourite.

## Backtest to 3 December 2026

| | |
|---|---:|
| Bets | 228 |
| Wins | 92 |
| Strike | 40.4% |
| Flat 5p P/L | **+£8.55** |
| Flat 5p ROI | **+75.0%** |
| 0.5% bank | **£10.00 → £22.13** |
| Max drawdown | **−16.3%** |
| Longest losing run | 15 |
| Bank low | £9.95 |

The Jan–Oct part of the Grail archive is a selected sample of about one
meeting a day; Nov–Dec is the broad all-meetings sample. The edge survives in
both, but the broad sample is only around 32 days. Treat this as a paper trade
until it has a longer forward record.

## Commands

```bash
cd ~/projects/the-cleaner

# rebuild the app data from the Grail files (after each Grail publish/settle)
python3 pipeline/build.py

# preview locally (stop the background service first if it is running)
systemctl --user stop the-cleaner
./run.sh                 # http://127.0.0.1:8091/
HOST=0.0.0.0 ./run.sh    # one-off LAN server
```

## On the phone

A small systemd user service serves the app on the home network and starts at
boot:

```text
http://192.168.0.112:8091/     # current LAN address
http://dave-Lick.local:8091/   # mDNS fallback
```

```bash
systemctl --user status the-cleaner
systemctl --user restart the-cleaner
journalctl --user -u the-cleaner -n 50
```

Open the URL on a phone connected to the same Wi-Fi, then use **Share → Add to
Home Screen** on iOS or **menu → Add to Home screen** on Android.

That is a home-screen shortcut over HTTP. The full installable PWA, including
offline caching, needs HTTPS. For access away from home, put it behind
Tailscale Serve or a static host; neither is configured yet.

`pipeline/build.py` reads:

- `~/projects/holy-grail/data/YYYY-MM-DD.json` — Grail sheets and results
- `~/holy-grail/cache/gr-rc-*.html` — cached racecards for the true handicap flag

Override with `GRAIL_DIR=... GRAIL_CACHE=... python3 pipeline/build.py`.

The race-flag index is cached in `.cache/race_flags.json`; unchanged racecards
are not re-parsed. Use `--rebuild-flags` to force a full refresh.

## Daily rebuild

Installed in the user crontab:

```cron
12 5 * * *  /home/dave/.local/bin/cleaner-morning.sh
17,47 13-23 * * * /home/dave/.local/bin/cleaner-results.sh
```

`cleaner-morning.sh` waits up to 15 minutes for the Grail's 05:00 sheet, then
rebuilds. `cleaner-results.sh` rebuilds after the afternoon result passes, so
the local app shows settled picks without waiting until tomorrow. Both write a
single log: `~/racing-scripts/cache/cleaner.log`.

They only write local files. Nothing is committed or pushed.

## Files

| File | What it is |
|---|---|
| `index.html` | App shell |
| `styles.css` | The whole look |
| `app.js` | Daily sheet, date navigation, season view, chart |
| `sw.js` | Offline shell + always-fresh `data/cleaner.json` |
| `manifest.webmanifest` | Install metadata |
| `icons/` | PWA icons |
| `pipeline/build.py` | Grail → Cleaner data builder |
| `data/cleaner.json` | Every day, pick, result, stake and bank point |

Nothing is published or committed automatically from this app.
