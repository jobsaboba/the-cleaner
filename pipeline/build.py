#!/usr/bin/env python3
"""The Cleaner — daily clean picks from The Holy Grail.

Rule, mined over the 2026 Grail season:
  * 8+ live runners
  * Grail rank 1
  * a true non-handicap (Sporting Life's own has_handicap flag)
  * not a novice or conditions race
  * a price is available
  * win only, 0.5% of the rolling bank

Reads the Grail's published day files and racecard cache. Writes one compact
JSON payload for the static PWA: every day, every qualifier, the result and
the full rolling-bank ledger. Re-run after each Grail publish/settle.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HOME = Path.home()
PROJECT = Path(__file__).resolve().parents[1]
GRAIL_DIR = Path(os.environ.get(
    "GRAIL_DIR", HOME / "projects" / "holy-grail" / "data"))
CACHE_DIR = Path(os.environ.get("GRAIL_CACHE", HOME / "holy-grail" / "cache"))
OUT_PATH = PROJECT / "data" / "cleaner.json"
FLAG_CACHE = PROJECT / ".cache" / "race_flags.json"

START_BANK = 10.00
STAKE_PCT = 0.005
MIN_STAKE = 0.01
MIN_RUNNERS = 8
TOP_RANK = 1
LONDON = ZoneInfo("Europe/London")

NOVICE_RE = re.compile(r"\bnovice", re.I)
CONDITIONS_RE = re.compile(r"\bconditions\b", re.I)
HANDICAP_RE = re.compile(r"\bhandicap\b|h'cap|\bhcap\b", re.I)


def today() -> str:
    return datetime.now(LONDON).strftime("%Y-%m-%d")


def stamp() -> str:
    return datetime.now(LONDON).isoformat(timespec="seconds")


def strip_accents(text: str) -> str:
    return (unicodedata.normalize("NFKD", text or "")
            .encode("ascii", "ignore").decode("ascii"))


def norm(text: str) -> str:
    text = strip_accents(text or "").lower().replace("&", " and ")
    text = re.sub(r"\([^)]*\)", " ", text)
    text = re.sub(r"[^a-z0-9 ]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def course_key(meeting: str) -> str:
    return norm(re.sub(r"\s*\((?:AW|AWT)\)\s*$", "", meeting or "", flags=re.I))


def time_key(value: str) -> str:
    match = re.match(r"\s*(\d{1,2}):(\d{2})", str(value or ""))
    if not match:
        return str(value or "").strip()
    return f"{int(match.group(1)):02d}:{match.group(2)}"


def race_key(date: str, meeting: str, time: str) -> str:
    return f"{date}|{course_key(meeting)}|{time_key(time)}"


def frac_to_dec(odds: str | None) -> float | None:
    if not odds:
        return None
    text = str(odds).strip().lower().replace(" ", "")
    if text in {"sp", "-", "", "n/a", "evs"}:
        return 2.0 if text == "evs" else None
    match = re.fullmatch(r"(\d+)/(\d+)", text)
    if match:
        a, b = int(match.group(1)), int(match.group(2))
        return round(1 + a / b, 4) if b else None
    try:
        return float(text)
    except ValueError:
        return None


def has_handicap_from_name(name: str | None) -> bool:
    return bool(HANDICAP_RE.search(name or ""))


def parse_flag_file(path: Path) -> tuple[str, bool] | None:
    """Pull date/course/time + has_handicap from one cached SL racecard."""
    try:
        html = path.read_text(encoding="utf-8", errors="ignore")
        match = re.search(
            r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>',
            html, re.S,
        )
        if not match:
            return None
        data = json.loads(match.group(1))
        race = (data.get("props", {}).get("pageProps", {}).get("race") or {})
        summary = race.get("race_summary") or {}
        date, course, time = summary.get("date"), summary.get("course_name"), summary.get("time")
        flag = summary.get("has_handicap")
        if not date or not course or not time or flag is None:
            return None
        return race_key(str(date), str(course), str(time)), bool(flag)
    except Exception:
        return None


def load_race_flags(rebuild: bool = False) -> dict[str, bool]:
    """Build a date|course|time -> has_handicap index from the racecard cache.

    The cache is incremental: unchanged files are reused, so only fresh
    racecards need parsing on the next morning run.
    """
    cache: dict = {"version": 1, "files": {}}
    if FLAG_CACHE.exists() and not rebuild:
        try:
            cache = json.loads(FLAG_CACHE.read_text(encoding="utf-8"))
        except Exception:
            cache = {"version": 1, "files": {}}
    files: dict = cache.setdefault("files", {})
    flags: dict[str, bool] = {}
    parsed = reused = skipped = 0

    for path in sorted(CACHE_DIR.glob("gr-rc-*.html")):
        try:
            stat = path.stat()
        except OSError:
            continue
        rec = files.get(path.name)
        if (not rebuild and rec
                and rec.get("mtime_ns") == stat.st_mtime_ns
                and rec.get("size") == stat.st_size):
            key, flag = rec.get("key"), rec.get("hcp")
            reused += 1
        else:
            hit = parse_flag_file(path)
            if not hit:
                skipped += 1
                continue
            key, flag = hit
            files[path.name] = {
                "mtime_ns": stat.st_mtime_ns,
                "size": stat.st_size,
                "key": key,
                "hcp": flag,
            }
            parsed += 1
        if key:
            flags[key] = bool(flag)

    FLAG_CACHE.parent.mkdir(parents=True, exist_ok=True)
    FLAG_CACHE.write_text(
        json.dumps(cache, sort_keys=True) + "\n", encoding="utf-8")
    print(f"race flags: {len(flags)} races · {reused} cached · "
          f"{parsed} parsed · {skipped} unreadable")
    return flags


def load_days() -> list[dict]:
    days = []
    for path in sorted(GRAIL_DIR.glob("????-??-??.json")):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", path.stem):
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"  ! {path.name}: {exc}", file=sys.stderr)
            continue
        days.append({"date": path.stem, "payload": payload})
    return days


def day_scan() -> dict:
    return {
        "races": 0,
        "live8": 0,
        "rank1": 0,
        "nonhcp": 0,
        "clean": 0,
        "no_price": 0,
        "missing_flag": 0,
    }


def build_day(date: str, payload: dict, flags: dict[str, bool]) -> dict:
    """Turn a Grail day payload into The Cleaner's pick list."""
    picks: list[dict] = []
    scan = day_scan()

    races = payload.get("races") or []
    for race in sorted(races, key=lambda r: (time_key(r.get("time")), r.get("meeting") or "")):
        scan["races"] += 1
        runners = [r for r in (race.get("runners") or []) if r.get("res") != "NR"]
        if len(runners) < MIN_RUNNERS:
            continue
        scan["live8"] += 1

        ranked = sorted(runners, key=lambda r: int(r.get("rank") or 999))
        if not ranked or int(ranked[0].get("rank") or 999) != TOP_RANK:
            continue
        pick = ranked[0]
        scan["rank1"] += 1

        key = race_key(date, race.get("meeting") or "", race.get("time") or "")
        flag = flags.get(key)
        if flag is None:
            flag = has_handicap_from_name(race.get("name"))
            scan["missing_flag"] += 1
        if flag:
            continue
        scan["nonhcp"] += 1

        name = race.get("name") or ""
        if NOVICE_RE.search(name) or CONDITIONS_RE.search(name):
            continue
        scan["clean"] += 1

        dec = frac_to_dec(pick.get("odds"))
        if dec is None:
            scan["no_price"] += 1
            continue

        second = ranked[1] if len(ranked) > 1 else {}
        total = pick.get("total")
        second_total = second.get("total")
        gap = (round(float(total) - float(second_total), 2)
               if total is not None and second_total is not None else None)

        res = pick.get("res")
        if res == "NR":
            status = "void"
        elif res in {"WIN", "PLACE", "LOSE"}:
            status = "won" if res == "WIN" else "lost"
        else:
            status = "pending"

        fav = pick.get("fav")
        picks.append({
            "time": time_key(race.get("time")),
            "meeting": race.get("meeting") or "",
            "race": name,
            "class": race.get("class") or "",
            "distance": race.get("distance") or "",
            "horse": pick.get("horse") or "",
            "odds": pick.get("odds") or "",
            "dec": dec,
            "score": round(float(total), 1) if total is not None else None,
            "gap": gap,
            "stars": int(pick["stars"]) if pick.get("stars") is not None else None,
            "jockey": pick.get("jockey") or "",
            "trainer": pick.get("trainer") or "",
            "value": fav != 33,
            "status": status,
            "res": res,
            "pos": pick.get("pos") if pick.get("pos") not in (None, 0) else None,
            "stake": None,
            "profit": None,
            "bank_after": None,
        })

    return {
        "date": date,
        "picks": picks,
        "scan": scan,
        "settled": False,
        "pending": 0,
        "voids": 0,
        "bets": 0,
        "wins": 0,
        "staked": 0.0,
        "returned": 0.0,
        "profit": None,
        "bank_start": None,
        "bank_end": None,
    }


def stake_for(bank: float) -> float:
    return max(MIN_STAKE, round(bank * STAKE_PCT, 2))


def walk_bank(days: list[dict]) -> dict:
    """Stamp the rolling-bank ledger across every day and pick."""
    bank = START_BANK
    peak = START_BANK
    low = START_BANK
    max_dd = 0.0
    losing_run = 0
    max_losing_run = 0
    bets = wins = voids = pending = 0
    staked = returned = 0.0
    flat_staked = flat_profit = 0.0
    settled_picks: list[dict] = []
    equity: list[dict] = []
    months: dict[str, dict] = {}

    for day in days:
        day["bank_start"] = round(bank, 2)
        day_settled_profit = 0.0
        day_staked = 0.0
        day_bets = day_wins = 0

        for pick in sorted(day["picks"], key=lambda p: p["time"]):
            status = pick["status"]
            if status == "pending":
                pick["stake"] = stake_for(bank)
                pending += 1
                continue
            if status == "void":
                pick["stake"] = 0.0
                pick["profit"] = 0.0
                pick["bank_after"] = round(bank, 2)
                voids += 1
                continue

            stake = stake_for(bank)
            if status == "won":
                profit = round(stake * (pick["dec"] - 1), 2)
            else:
                profit = -stake
            bank = round(bank + profit, 2)
            pick["stake"] = stake
            pick["profit"] = profit
            pick["bank_after"] = bank

            bets += 1
            day_bets += 1
            staked += stake
            returned += stake + profit
            day_staked += stake
            day_settled_profit += profit
            flat_staked += 0.05
            flat_profit += 0.05 * (pick["dec"] - 1) if status == "won" else -0.05

            if status == "won":
                wins += 1
                day_wins += 1
                losing_run = 0
            else:
                losing_run += 1
                max_losing_run = max(max_losing_run, losing_run)

            peak = max(peak, bank)
            low = min(low, bank)
            max_dd = min(max_dd, bank / peak - 1 if peak else 0.0)
            settled_picks.append({**pick, "date": day["date"]})

            month = day["date"][:7]
            m = months.setdefault(month, {
                "month": month, "bets": 0, "wins": 0, "staked": 0.0,
                "profit": 0.0,
            })
            m["bets"] += 1
            m["wins"] += 1 if status == "won" else 0
            m["staked"] += stake
            m["profit"] += profit

        day["bets"] = day_bets
        day["wins"] = day_wins
        day["staked"] = round(day_staked, 2)
        day["returned"] = round(day_staked + day_settled_profit, 2)
        day["profit"] = round(day_settled_profit, 2) if day_bets else None
        day["pending"] = sum(1 for p in day["picks"] if p["status"] == "pending")
        day["voids"] = sum(1 for p in day["picks"] if p["status"] == "void")
        day["settled"] = day["pending"] == 0
        day["bank_end"] = round(bank, 2)
        equity.append({"date": day["date"], "bank": round(bank, 2)})

    if equity:
        equity.insert(0, {"date": days[0]["date"], "bank": START_BANK})

    for m in months.values():
        m["staked"] = round(m["staked"], 2)
        m["profit"] = round(m["profit"], 2)
        m["roi"] = round(100 * m["profit"] / m["staked"], 1) if m["staked"] else 0.0
        m["strike"] = round(100 * m["wins"] / m["bets"], 1) if m["bets"] else 0.0

    recent = sorted(
        settled_picks,
        key=lambda p: (p["date"], p["time"]),
        reverse=True,
    )[:12]

    return {
        "version": 1,
        "generated": stamp(),
        "latest": days[-1]["date"] if days else today(),
        "rule": {
            "min_runners": MIN_RUNNERS,
            "rank": TOP_RANK,
            "handicap": False,
            "exclude": ["novice", "conditions"],
            "win_only": True,
            "bank_start": START_BANK,
            "stake_pct": STAKE_PCT,
            "min_stake": MIN_STAKE,
        },
        "season": {
            "first_day": days[0]["date"] if days else None,
            "last_day": days[-1]["date"] if days else None,
            "first_bet": min((p["date"] for p in settled_picks), default=None),
            "last_bet": max((p["date"] for p in settled_picks), default=None),
            "bets": bets,
            "wins": wins,
            "losses": bets - wins,
            "strike": round(100 * wins / bets, 1) if bets else 0.0,
            "staked": round(staked, 2),
            "returned": round(returned, 2),
            "profit": round(bank - START_BANK, 2),
            "roi": round(100 * (bank - START_BANK) / staked, 1) if staked else 0.0,
            "bank_start": START_BANK,
            "bank_end": round(bank, 2),
            "peak": round(peak, 2),
            "low": round(low, 2),
            "max_drawdown_pct": round(100 * max_dd, 1),
            "max_losing_run": max_losing_run,
            "pending": pending,
            "voids": voids,
            "flat_stake": 0.05,
            "flat_staked": round(flat_staked, 2),
            "flat_profit": round(flat_profit, 2),
            "flat_roi": round(100 * flat_profit / flat_staked, 1) if flat_staked else 0.0,
            "months": list(months.values()),
            "recent": recent,
        },
        "days": days,
        "equity": equity,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build The Cleaner app data")
    ap.add_argument("--rebuild-flags", action="store_true",
                    help="re-parse every cached racecard for has_handicap")
    ap.add_argument("--out", default=str(OUT_PATH), help="output JSON path")
    args = ap.parse_args(argv)

    if not GRAIL_DIR.exists():
        print(f"Grail data directory not found: {GRAIL_DIR}", file=sys.stderr)
        return 1
    flags = load_race_flags(rebuild=args.rebuild_flags)
    raw_days = load_days()
    if not raw_days:
        print(f"No Grail day files in {GRAIL_DIR}", file=sys.stderr)
        return 1

    days = [build_day(d["date"], d["payload"], flags) for d in raw_days]
    payload = walk_bank(days)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
                   encoding="utf-8")

    s = payload["season"]
    print(f"cleaner: {s['first_day']} → {s['last_day']} · "
          f"{s['bets']} bets · {s['wins']} wins · {s['strike']:.1f}% strike")
    print(f"  flat 5p: {s['flat_profit']:+.2f} on {s['flat_staked']:.2f} "
          f"({s['flat_roi']:+.1f}% ROI)")
    print(f"  0.5% bank: £{s['bank_start']:.2f} → £{s['bank_end']:.2f} "
          f"({s['profit']:+.2f}) · ROI {s['roi']:+.1f}% · "
          f"peak £{s['peak']:.2f} · low £{s['low']:.2f} · "
          f"max DD {s['max_drawdown_pct']:.1f}%")
    print(f"  latest {payload['latest']} · "
          f"{len(next((d for d in days if d['date'] == payload['latest']), {}).get('picks', []))} picks")
    print(f"  wrote {out} ({out.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
