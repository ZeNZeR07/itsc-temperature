VERDICT: NEEDS_FIXES

# Review t8-mobile-floorplan (Opus) — commit 3e23041
Scope: b82788d..HEAD. All required parts are there: cards sorted left → right (name, value or ~X °C, status, no %), zoom +/−/reset, overlapping labels hidden, separate mouse/touch 3D hints, E2E at 390x844. RBAC is unchanged (a viewer can only open AC cards, and the server still enforces it).

## ขาด
- Pinch zoom on the 2D plan is not supported. The +/− buttons are enough for the task, but see item 1.
- 3D labels are only shortened (AC code / value only), not checked for overlap. On a phone, 4 ACs + 3 sensors can still overlap at some camera angles.

## ต้องแก้
1. `frontend/src/floorplan/Plan2D.jsx:289` — `touchAction: 'pan-x pan-y'` stops the browser's pinch zoom over the plan. On a phone that is the most natural gesture, and it gets blocked. Fix: use `touch-action: manipulation`, or remove it, or add real pinch zoom that updates `zoom`.
2. `Plan2D.jsx:137,206` — in compact mode the AC code inside the box was moved into the label. When the overlap check hides that label, the AC box is left blank and you cannot tell which AC it is. Fix: always draw `ac.code` in the box, and let the hidden label be only the `~X °C` value.
3. `Plan2D.jsx:145` + `labelLayout.js` — labels near the left/right edge of the plan (textAnchor middle) get cut off by the viewBox. Fix: clamp each label box's x into `[w/2, W − w/2]` before checking overlap (with a test).
4. `frontend/src/pages/FloorplanPage.jsx:572` — the cards are below the Legend, but the detail panel opens above them. Tapping a card at the bottom of a phone screen opens the panel off-screen, so it looks like nothing happened. Fix: `scrollIntoView` the panel (or the selected pin) when a card is chosen (test: the scroll call happens).
5. `labelLayout.js:21` — `[...text].length` also counts Thai combining marks (above-line vowels and tone marks), so Thai text gets a box that is too wide and sensor labels are hidden more than needed. Fix: count only base characters (strip `\p{M}`) — add a test for a Thai name.
6. `e2e/tests/floorplan.spec.js:266` — `labelPx >= 8` is a weak check (the target is 11px). Change it to `>= 10`. At `:245`, remove the `ทั้งหมด` alternative from the regex, since it matches nothing related (it lets anything pass).
7. `frontend/src/floorplan/Plan3D.jsx:213` — a compact sensor label shows only a value (e.g. `24.0 °C`) with no way to tell which sensor it is. Fix: show a short name or number (e.g. the first 6 characters of the name) or a number that matches its card.

## Opus แก้แล้ว
- Nothing. No check fails and the feature works (no fix commit).

Checks: lint ✓ · test ✓ (frontend 437/437, backend 336/336 on re-run — the first run had 2 backend timeouts from machine load in pdf/storage, which t8 does not touch) · build ✓ · E2E 25/25 ✓
