-- ONE ACCOUNT CAN HAVE A BIGGER STORAGE LIMIT (9 Dec 2026, Roman: "I want to be
-- able to raise its limits from 500 higher if I want — for a particular account").
-- NULL = no limit of its own: the account has the general one, as before.
-- A number = megabytes. The account gets this OR the general limit, whichever is
-- HIGHER — so raising everybody later never lowers an account raised by hand,
-- and this column can never make an account smaller than the others.
ALTER TABLE users ADD COLUMN storage_limit_mb INTEGER;
