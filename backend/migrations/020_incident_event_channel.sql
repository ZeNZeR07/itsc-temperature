-- 020_incident_event_channel: how a "แจ้งช่าง" was sent — 'telegram' (queued for the chat) or 'none' (Telegram not set up, staff must call).
-- NULL for every other event and for events written before this column existed. Shown in the incident timeline.
ALTER TABLE incident_events ADD COLUMN channel TEXT;
