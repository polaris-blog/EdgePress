-- EdgePress QuickJS plugin runtime
-- Plugins are JavaScript source strings executed inside a QuickJS WASM sandbox.
ALTER TABLE plugins ADD COLUMN source_code TEXT NOT NULL DEFAULT '';
UPDATE plugins SET entry = 'quickjs' WHERE entry <> 'quickjs';
