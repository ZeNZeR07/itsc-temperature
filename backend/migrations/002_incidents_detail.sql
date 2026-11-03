ALTER TABLE incidents ADD COLUMN detail TEXT;

CREATE UNIQUE INDEX uq_incidents_active ON incidents(type, target_kind, target_id)
  WHERE state IN ('open','technician_requested');

CREATE TABLE rule_state (
  rule_key TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  state TEXT NOT NULL,
  PRIMARY KEY(rule_key, target_kind, target_id)
);
