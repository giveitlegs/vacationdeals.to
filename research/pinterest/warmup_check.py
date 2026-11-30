#!/usr/bin/env python3
"""Pinterest warm-up helper for @myvacationdeals.

Reads warmup-queue.json (next to this file) and reports which pin(s) are due to
post today under the manual warm-up cadence ramp. Also opens the due GIF(s) and
records posts.

Usage:
  python warmup_check.py            # full status + the pin(s) due today (copy/link/board)
  python warmup_check.py --open     # same, and open the due GIF(s) in the default viewer
  python warmup_check.py --brief    # one line (for the login hook): what's due, or quiet
  python warmup_check.py --mark <pin_id>   # record that <pin_id> was posted (sets start date on first post)

No third-party deps. Safe to run every session.
"""
import json, os, sys, subprocess
from datetime import datetime, date
try:
    from zoneinfo import ZoneInfo
except Exception:
    ZoneInfo = None

try:  # Windows consoles default to cp1252; our output has em-dashes/arrows/emoji
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
QUEUE = os.path.join(HERE, "warmup-queue.json")


def load():
    with open(QUEUE, "r", encoding="utf-8") as f:
        return json.load(f)


def save(data):
    with open(QUEUE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")


def today_local(cfg):
    tz = cfg.get("timezone") or "America/New_York"
    now = datetime.now(ZoneInfo(tz)) if ZoneInfo else datetime.now()
    return now.date()


def per_day_for(day_num, ramp):
    for step in ramp:
        if day_num <= step.get("through_day", 999):
            return step.get("per_day", 1)
    return ramp[-1].get("per_day", 1) if ramp else 1


def posted_ids(data):
    return {p["pin_id"] for p in data.get("posted", [])}


def compute(data):
    cfg = data["config"]
    today = today_local(cfg)
    started = cfg.get("started")
    if started:
        start_date = date.fromisoformat(started)
        day_num = (today - start_date).days + 1
    else:
        day_num = 1
    allowed = per_day_for(day_num, cfg.get("cadence_ramp", []))
    posted_today = sum(1 for p in data.get("posted", []) if p.get("posted_at", "")[:10] == today.isoformat())
    remaining_today = max(0, allowed - posted_today)
    done = posted_ids(data)
    pending = [q for q in data.get("queue", []) if q["pin_id"] not in done]
    due = pending[:remaining_today]
    return {
        "today": today.isoformat(), "day_num": day_num, "allowed": allowed,
        "posted_today": posted_today, "remaining_today": remaining_today,
        "due": due, "pending_total": len(pending),
        "posted_total": len(data.get("posted", [])), "started": started,
    }


def print_pin(q, n=None):
    tag = f"  [{n}] " if n else "  "
    print(f"{tag}{q['board']}")
    print(f"      GIF:   {os.path.join(REPO, q['gif'])}")
    print(f"      Title: {q['title']}")
    print(f"      Desc:  {q['description']}")
    print(f"      Alt:   {q['alt_text']}")
    print(f"      Link:  {q['link']}")
    print()


def open_gifs(due):
    for q in due:
        path = os.path.join(REPO, q["gif"])
        if os.path.exists(path):
            try:
                os.startfile(path)  # Windows
            except AttributeError:
                subprocess.Popen(["xdg-open", path])
            except Exception as e:
                print(f"  (could not open {path}: {e})")


def mark(data, pin_id):
    cfg = data["config"]
    today = today_local(cfg)
    if not cfg.get("started"):
        cfg["started"] = today.isoformat()
    if pin_id in posted_ids(data):
        print(f"{pin_id} already marked posted.")
        return
    if not any(q["pin_id"] == pin_id for q in data.get("queue", [])):
        print(f"WARNING: {pin_id} not found in queue; recording anyway.")
    data.setdefault("posted", []).append(
        {"pin_id": pin_id, "posted_at": datetime.now().astimezone().isoformat(timespec="seconds")}
    )
    save(data)
    print(f"Marked posted: {pin_id} (warm-up started {cfg['started']}).")


def main():
    args = sys.argv[1:]
    data = load()

    if args and args[0] == "--mark":
        if len(args) < 2:
            print("usage: warmup_check.py --mark <pin_id>"); sys.exit(2)
        mark(data, args[1]); return

    s = compute(data)

    if args and args[0] == "--brief":
        if s["due"]:
            boards = ", ".join(q["board"].split(" &")[0].split(" (")[0] for q in s["due"])
            print(f"📌 Pinterest warm-up: {len(s['due'])} pin due today ({boards}). Run /pinterest-warmup to post.")
        return

    print(f"=== Pinterest warm-up — @{data['config']['account']} ===")
    if not s["started"]:
        print("Status: NOT STARTED yet (day 1). The first --mark sets the start date.")
    else:
        print(f"Warm-up day {s['day_num']} (started {s['started']}). Cadence today: {s['allowed']} pin/day.")
    print(f"Posted so far: {s['posted_total']} | posted today: {s['posted_today']} | queue remaining: {s['pending_total']}")
    print()
    if s["due"]:
        print(f"▶ DUE TODAY — post {len(s['due'])} pin(s) manually in Pinterest (Create → Pin), then run `--mark <pin_id>`:")
        print()
        for i, q in enumerate(s["due"], 1):
            print(f"  pin_id: {q['pin_id']}")
            print_pin(q)
    else:
        if s["pending_total"] == 0:
            print("🎉 Queue empty — all warm-up pins posted. Time to extend the queue or reconnect Blotato.")
        else:
            print(f"✅ Nothing due right now (today's {s['allowed']} already posted). Next pin tomorrow.")
    if "--open" in args and s["due"]:
        open_gifs(s["due"])
        print("(Opened the due GIF(s) in your default viewer.)")


if __name__ == "__main__":
    main()
