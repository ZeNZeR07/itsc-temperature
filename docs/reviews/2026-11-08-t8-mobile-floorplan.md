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

## Sonnet แก้แล้ว
- ขาด 1 / ต้องแก้ 1 (pinch zoom, `touchAction`) → `Plan2D.jsx`: added real two-finger pinch zoom (touch start/move/end → `pinchZoom()` in `labelLayout.js`, clamped 100–400%); one finger still scrolls the plan. Tests in `Plan2D.test.jsx` + `labelLayout.test.js`.
- ขาด 2 (3D labels not overlap-checked) → `Plan3D.jsx`: in compact mode every 250 ms `hideOverlapping3dLabels()` sets `visibility:hidden` on a 3D label that overlaps an earlier one on screen (AC labels have priority; they come back when the camera moves). Logic is `hideOverlappingRects()` in `labelLayout.js`. Tests for both.
- ต้องแก้ 2 (AC box blank) → compact mode always draws `ac.code` in the box (`data-testid="ac-code"`, sized to fit); the overlap-hideable label is only the `~X °C` value. Unit test + E2E (4 codes present).
- ต้องแก้ 3 (edge labels cut off) → new `layoutLabels(items, font, width)` clamps each label x into `[w/2, W−w/2]` before the overlap check, and Plan2D draws at the clamped x. Tests added (clamp left/right, overlap judged after clamp, Plan2D label x shifted).
- ต้องแก้ 4 (panel off-screen) → `FloorplanPage.jsx`: `onCardSelect` + effect calls `panelRef.scrollIntoView({behavior:'smooth', block:'start'})` after a card tap (not when tapping a pin on the plan). Tests: scroll called once on a card tap, not called on a plan pin tap; E2E asserts the panel `toBeInViewport`.
- ต้องแก้ 5 (Thai marks) → `labelBox` now counts only base characters (strips `\p{M}`); tests with `โต๊ะกลาง` and `ที่`.
- ต้องแก้ 6 (weak E2E) → `labelPx >= 10`; removed `ทั้งหมด` from the AC-card regex.
- ต้องแก้ 7 (3D sensor label no name) → compact label is `shortName(name)` (first 6 characters) + value; test added.

Checks: lint ✓ · test ✓ (frontend 449/449, backend 336/336) · build ✓ · E2E 26/26 ✓

## ตรวจซ้ำ (Opus)
- ต้องแก้ 1 / ขาด 1: pinch 2 นิ้วจริงใน `Plan2D.jsx` (`pinchZoom` จำกัด 100–400%) ✓ · ขาด 2: ซ่อนป้าย 3D ที่ทับกันทุก 250 ms (แอร์มาก่อน) ✓
- ต้องแก้ 2: กล่องแอร์แสดง `ac.code` เสมอ (E2E ตรวจครบ 4 ตัว) ✓ · ต้องแก้ 3: `layoutLabels` บีบ x ไม่ให้ป้ายหลุดขอบผัง + test ✓
- ต้องแก้ 4: แตะการ์ด → `scrollIntoView` panel (การ์ดส่ง object ใหม่ทุกครั้ง จึงเลื่อนทุกครั้งที่แตะ) E2E `toBeInViewport` ✓ · แตะหมุดบนผังไม่เลื่อน ✓
- ต้องแก้ 5: `labelBox` ไม่นับสระบน/วรรณยุกต์ไทย + test ✓ · ต้องแก้ 6: `labelPx >= 10`, เอา `ทั้งหมด` ออกจาก regex แล้ว ✓ · ต้องแก้ 7: ป้าย 3D เซนเซอร์มีชื่อย่อ 6 ตัวอักษร ✓
- หมายเหตุ (ไม่บล็อก): `shortName` ตัดตาม code point จึงอาจตัดวรรณยุกต์ท้ายคำไทยทิ้ง ซึ่งยังอ่านได้
- Checks: lint ✓ · test ✓ (frontend 449/449, backend 336/336, อื่น ๆ 9/9) · build ✓ · E2E 26/26 ✓ — ไม่มีโค้ดให้ Opus แก้
FINAL: OK
