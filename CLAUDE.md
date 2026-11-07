# กฎการทำงาน — ITSC Temperature Monitoring

> **ทุกแชท/ทุก agent ต้องอ่านไฟล์นี้ก่อนเริ่มงานเสมอ** (Claude Code โหลดไฟล์นี้อัตโนมัติ; แชทบน claude.ai อ่านจาก Project doc `WORKING_RULES.md` ซึ่งเป็นสำเนาเดียวกัน)
> อัปเดตไฟล์นี้ทุกครั้งที่เจอบทเรียนใหม่ แล้ว commit + อัปเดต Project doc ให้ตรงกัน

## 1. ก่อนเริ่มงานทุกครั้ง (checklist)
1. อ่านไฟล์นี้ → `docs/superpowers/specs/2026-11-03-itsc-temperature-monitoring-design.md` (spec) → plan ล่าสุดใน `docs/superpowers/plans/` → รายงานรอบล่าสุด `docs/*-round.md`, `docs/reviews/`
2. ดูสถานะ: `git -C G:\ITSC\wt\base log --oneline -15`, `git status`, `claude agents --json --all`, `G:\ITSC\_runs\bg-status.txt`
3. เช็คว่าเครื่องเพิ่งรีบูตหรือไม่ (ถ้ารีบูต ทุก process และ background session หายหมด → ดูข้อ 7)
4. สรุปให้ผู้ใช้สั้น ๆ ว่างานค้างอะไร ก่อนลงมือ

## 2. บทบาท (แยกให้ชัด เพื่อประหยัด token และเร็ว)
| บทบาท | ทำอะไร | ห้ามทำ |
|---|---|---|
| **แชทหลัก (fixer/implementer)** | วางแผน, เขียน/แก้โค้ดตามรายงาน review และ persona, merge branch งาน, รายงานผู้ใช้ | ไม่ review โค้ดตัวเองซ้ำยาว ๆ |
| **แชท review** (background session แยก) | อ่าน diff เทียบ spec + กฎนี้ แล้วเขียนรายงาน `docs/reviews/YYYY-MM-DD-<topic>.md` (severity, file:line, ปัญหา, วิธีแก้) | **ไม่แก้โค้ด ไม่ commit โค้ด** (commit เฉพาะไฟล์รายงาน) |
| **persona testers** (Haiku) | ลองใช้เว็บจริงตามบทบาท เขียน `G:\ITSC\_runs\personas\<role>.md` | ไม่แก้โค้ด, ไม่ลบข้อมูล |
| **summary** (Sonnet) | รวมรายงาน persona เป็น `SUMMARY.md` | ไม่แก้โค้ด |

**รอบงานแบบ list (ตั้งแต่ 2026-11-08 ตามที่ผู้ใช้สั่ง):** ทำทีละงาน → **Sonnet** (implementer) ทำงาน + เทส + commit → **Opus** (reviewer) review สั้น กระชับ ชัดเจน ลง `docs/reviews/YYYY-MM-DD-<task>.md` บันทึกสิ่งที่ขาด/ต้องแก้ให้ Sonnet กลับมาแก้ — **ถ้าส่วนไหนใช้งานไม่ได้จริง (เทสพัง, ฟีเจอร์ไม่ทำงาน) Opus แก้เองทันที** → Sonnet แก้ตามรายงาน → Opus ตรวจซ้ำรอบสุดท้าย (แก้เองได้ถ้ายังไม่ทำงาน) → งานถัดไป

ลำดับรอบงาน (เดิม): แชทหลักแก้ → แชท review รายงาน → แชทหลักแก้ตามรายงาน → (เมื่อ UI เปลี่ยนมาก) persona → แชทหลักแก้ → review รอบสุดท้าย → **ผู้ใช้อนุมัติ** ก่อน merge เข้า `main`

## 3. โครงสร้างและพอร์ต
- Repo: `G:\ITSC\itsc-temperature` (worktree หลัก อยู่ branch `m0-foundation` — **ห้ามทำงานในนี้**)
- Branch ที่พัฒนาอยู่: `m1-m4` ใน **`G:\ITSC\wt\base`** (dev server ของผู้ใช้รันจากที่นี่ → ทุก commit ต้องไม่ทำให้เว็บพัง)
- Agent แต่ละตัว = worktree ของตัวเองใน `G:\ITSC\wt\<name>` (1 agent ต่อ 1 worktree เท่านั้น)
- ชุดทดลองสำหรับ persona: `G:\ITSC\wt\preview` (branch `preview-now`, DB สำเนาใน `.pv\data`)
- ไฟล์งานชั่วคราว/log/prompt/ภาพ: `G:\ITSC\_runs\` (ไม่อยู่ใน repo)
- พอร์ต: dev **3001/5173**, MQTT broker **1883**, preview **3101/5273**, E2E **3999**, unit test **port 0 เท่านั้น**
- บัญชีทดสอบ: ดูใน `G:\ITSC\_runs\` (ห้ามใส่รหัสผ่านใน repo)

## 4. คำสั่งที่ใช้บ่อย (รันจาก root ของ worktree)
- `npm run lint` (no-undef / jsx-no-undef — จับ import ที่ลืม ซึ่ง vitest และ vite build จับไม่ได้) · `npm test` (ทุก workspace) · `npm run build -w frontend` · `npx playwright test -c e2e/playwright.config.js` — ต้องผ่านทั้ง 4 ก่อน commit
- `npm run dev:all` (broker + api + web + simulator) · `npm run create-admin -w backend -- --username <u>`
- เปิด dev/preview หลังรีบูต: `G:\ITSC\_runs\run-devall.cmd`, `G:\ITSC\_runs\run-preview.cmd` (ผ่าน cmd)

## 5. กฎของโค้ด (สรุปจาก spec + plan Global Constraints)
- TDD ทุก behaviour change (เขียน test ให้ fail ก่อน → implement → ผ่าน) ห้ามลด/ลบ test เพื่อให้ผ่าน
- ข้อความบน UI เป็นภาษาไทย · ห้าม hardcode 18/26 (อ่านจาก settings) · RBAC บังคับที่ server · ทุก endpoint ที่แก้ข้อมูลเขียน audit log · ตรวจ input ด้วย zod · ห้าม `dangerouslySetInnerHTML`
- **แอร์ไม่มีเซนเซอร์**: อุณหภูมิของแอร์แสดงเป็นค่าประมาณ `~24.2 °C` เท่านั้น **ห้ามแสดง % ความมั่นใจ** (ใช้ภายในได้) ถ้าข้อมูลไม่พอแสดง `~ ข้อมูลไม่พอ`
- `readings_raw` ต้องมีช่วงเวลา/LIMIT · เปลี่ยน schema ผ่าน `backend/migrations/NNN_*.sql` · เวลาธุรกิจ = Asia/Bangkok
- แก้ผังห้องเป็นฉบับร่าง: ห้ามเขียน server ก่อนกด "บันทึก"
- commit เล็ก ๆ ข้อความชัด · **ห้าม push** · **ห้าม merge เข้า `main` โดยไม่ได้รับอนุมัติจากผู้ใช้**

## 6. การสั่ง agent บน Windows (บทเรียนที่เจอจริง)
1. **ห้ามส่ง prompt ยาวเป็น argument ผ่าน PowerShell 5.1** (มันไม่ escape `"` → prompt เพี้ยน) ให้เขียน prompt ลงไฟล์ใน `_runs\` แล้วสั่งสั้น ๆ ว่า *"Read your complete assignment from the UTF-8 file <path> and execute all of it"* และเรียกผ่าน Node `spawnSync`/cmd
2. `--allowedTools` / `--disallowedTools` รับหลายค่า → **ต้องมี flag อื่นคั่น (เช่น `--effort high`) ก่อน prompt** ไม่งั้น prompt ถูกกลืนเป็น deny rule (เคยทำให้ agent ถูกห้ามใช้ Read)
3. ใช้ `claude --bg --name "ITSC <role> (<Model>)" --model <m> --permission-mode auto --add-dir G:\ITSC\_runs ...` เพื่อให้ประวัติขึ้นใน `claude agents`
4. โฟลเดอร์ต้อง trust ก่อน (`cd <dir>; claude` → Yes) ไม่งั้น `--bg` ใช้ไม่ได้
5. `--bg --resume <id>` ไม่รับ prompt (session จะ idle) → ส่งงานด้วย SendMessage หรือ `claude -p --resume <sessionId> "..."`
6. สถานะ: `claude agents --json --all` → `state` = working / done / blocked (blocked + `waitingFor` = รอคนกดอนุมัติ หรือรอ prompt) **blocked ≠ เสร็จ**
7. PowerShell 5.1: `ConvertFrom-Json` คืน array เป็นก้อนเดียว ต้อง assign ตัวแปรก่อนแล้ว `foreach`; `"$port:"` พัง ให้ใช้ `"${port}:"`; `"\n"` ไม่ใช่ขึ้นบรรทัด (ใช้ `` `n ``); backtick ใน string คู่เป็น escape
8. orchestrator ที่ใช้งานได้: `G:\ITSC\_runs\orchestrate2.mjs` (Node, เปิดผ่าน cmd, รู้จัก usage limit)

## 7. โควตาและการรีบูต
- บัญชีมี **โควตา 5 ชั่วโมง**: agent จะหยุดพร้อมข้อความ `You've hit your 5-hour limit · resets H:MMam` → **ไม่ใช่งานเสร็จ** ต้องรอรีเซ็ตแล้วสั่งทำต่อ
- ประหยัดโควตา: รอบงานแบบ list = Sonnet ทำ / Opus review (ดู §2) · นอกนั้น Opus เฉพาะงานโค้ดซับซ้อน · Sonnet สำหรับ review/สรุป · Haiku สำหรับ persona/ทดลองใช้ · ไม่รัน Opus หลายตัวพร้อมกันถ้าไม่จำเป็น
- **เครื่องรีบูต/sleep = ทุกอย่างหาย** (dev server, orchestrator, background session) → เปิด `run-devall.cmd`, `run-preview.cmd`, orchestrator ใหม่ และเช็คงานที่ค้างจาก git log
- นัดเตือนจากแชทบนคลาวด์อาจมาช้าหลายชั่วโมง → ให้ orchestrator บนเครื่องเป็นตัวหลัก

## 8. การรายงานผู้ใช้
- ภาษาไทย สั้น ตรง บอกสิ่งที่ **ตรวจจริงแล้ว** พร้อมหลักฐาน (จำนวน test ที่ผ่าน, ภาพหน้าจอ) และสิ่งที่ยังไม่ได้ตรวจ
- ถ้าพลาดหรือเครื่องมือพัง ให้บอกตรง ๆ ว่าเกิดอะไร แก้อย่างไร
