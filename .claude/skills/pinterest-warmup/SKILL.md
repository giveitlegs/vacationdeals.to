---
name: pinterest-warmup
description: Post the daily Pinterest warm-up pin(s) for @myvacationdeals, or check what's due. Use when the user says "/pinterest-warmup", "post today's pin(s)", "pinterest warmup", "what pins are due", or when a new-session login reminder shows a Pinterest pin is due. During the ~2-week account warm-up, Blotato blocks automated posting and Pinterest's pin-builder can't be browser-automated, so pins are posted MANUALLY by the owner (lowest ban risk); this skill shows exactly what to post, opens the GIF, and tracks progress toward graduating to full Blotato automation.
---

# Pinterest warm-up poster (@myvacationdeals)

The account is new. **Blotato refuses automated posting until ~2 weeks warmed up (100+ monthly views)**, and Pinterest's pin-builder reliably hangs the automated browser — so during warm-up, pins are posted **manually by the owner** (1/day, ramping to 2 then 3). This skill surfaces the due pin(s) with ready-to-paste copy, opens the GIF, and keeps the ledger. Posting is a public action — only ever post what the owner has approved, and never post on their behalf.

Native Windows python for all commands: `/c/Users/givei/AppData/Local/Programs/Python/Python312/python`

## Steps

1. **Show + open what's due today:**
   ```
   python research/pinterest/warmup_check.py --open
   ```
   The script enforces the cadence ramp (day 1–7 = 1/day, 8–14 = 2/day, then 3/day) and shows only as many as are allowed today minus what's already posted today. It opens the due GIF(s) in the owner's default viewer.

2. **Relay each due pin to the owner** exactly as printed — Board, Title, Description, Link, Alt text — and tell them to post it in Pinterest: **Create → Pin → upload the GIF → paste Title + Description → set the destination Link → choose the Board → add the Alt text → Publish.** (Keep the whole thing unbranded; the copy already is.)

3. **After the owner confirms a pin is live**, record it (the first `--mark` sets the warm-up start date):
   ```
   python research/pinterest/warmup_check.py --mark <pin_id>
   ```
   Then commit `research/pinterest/warmup-queue.json` (standalone commit) so progress persists.

4. If multiple pins are due the same day (day 8+), space them **≥2 hours apart** — surface one, mark it, and have the owner post the next later.

## Extending the queue
The starter queue holds the 3 approved MVP pins. To add more, append rows to `warmup-queue.json` → `queue` from `research/pinterest/pin_plan.json` (Wave-1 destinations first: Orlando, Cancún, Las Vegas; then the all-inclusive / under-$100 theme pins; then Gatlinburg, Myrtle Beach, Branson). For each row: `gif` = `research/pinterest/library/<gif_filename>`, and build `link` from the row's `target_lander_path` + `utm_*` fields. 200-check any lander first.

## Graduation → full Blotato automation
When Pinterest analytics shows **~100 monthly views**, warm-up is complete: the owner reconnects Blotato in its UI (it auto-verifies), then schedule the **entire** 100-pin library automatically — `blotato_create_post` (platform `pinterest`, `accountId` `11820`, `boardId` from `research/pinterest/boards.json`, `scheduledTime` on a ramped calendar). Upload each GIF via `blotato_create_presigned_upload_url` → HTTP PUT the bytes → use the returned `publicUrl` as `mediaUrls`. At that point this manual skill is retired.
