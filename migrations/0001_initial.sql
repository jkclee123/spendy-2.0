CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  google_sub TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  image TEXT,
  lang TEXT NOT NULL DEFAULT 'system' CHECK (lang IN ('system', 'en', 'zh-HK')),
  created_at INTEGER NOT NULL,
  timezone_offset_minutes INTEGER CHECK (timezone_offset_minutes BETWEEN -720 AND 840)
) STRICT;

CREATE UNIQUE INDEX users_normalized_email ON users(lower(trim(email)));

CREATE TABLE allowed_emails (
  normalized_email TEXT PRIMARY KEY NOT NULL
) STRICT;

CREATE TABLE user_categories (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  emoji TEXT NOT NULL,
  en_name TEXT,
  zh_name TEXT,
  created_at INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income'))
) STRICT;

CREATE INDEX categories_user_created_id ON user_categories(user_id, created_at, id);
CREATE INDEX categories_user_active_created_id
  ON user_categories(user_id, is_active DESC, created_at, id);

CREATE TABLE transactions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT,
  category_id TEXT REFERENCES user_categories(id) ON DELETE SET NULL,
  -- Store positive, canonical decimals without SQLite's numeric coercion.
  amount TEXT NOT NULL CHECK (
    amount <> '' AND amount <> '0'
    AND amount NOT GLOB '*[^0-9.]*'
    AND amount NOT GLOB '*.*.*'
    AND amount NOT GLOB '.*'
    AND (amount NOT GLOB '0*' OR amount GLOB '0.*')
    AND (amount NOT GLOB '*.*' OR (amount NOT GLOB '*.' AND amount NOT GLOB '*0'))
  ),
  type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  created_at INTEGER NOT NULL CHECK (created_at BETWEEN -8640000000000000 AND 8640000000000000)
) STRICT;

CREATE INDEX transactions_user_created_id ON transactions(user_id, created_at DESC, id DESC);
CREATE INDEX transactions_user_type_created_id
  ON transactions(user_id, type, created_at DESC, id DESC);
CREATE INDEX transactions_category ON transactions(category_id);
CREATE INDEX transactions_user_category_created_id
  ON transactions(user_id, category_id, created_at DESC, id DESC);

CREATE TABLE transaction_revisions (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL
) STRICT;

CREATE TRIGGER transaction_valid_category_insert
BEFORE INSERT ON transactions
WHEN NEW.category_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM user_categories
  WHERE id = NEW.category_id AND user_id = NEW.user_id AND type = NEW.type
)
BEGIN
  SELECT RAISE(ABORT, 'Category must belong to the transaction user and match its type');
END;

CREATE TRIGGER transaction_valid_category_update
BEFORE UPDATE OF category_id, user_id, type ON transactions
BEGIN
  SELECT RAISE(ABORT, 'Transaction owner is immutable') WHERE NEW.user_id <> OLD.user_id;
  SELECT RAISE(ABORT, 'Category must belong to the transaction user and match its type')
  WHERE NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM user_categories
    WHERE id = NEW.category_id AND user_id = NEW.user_id AND type = NEW.type
  );
END;

CREATE TRIGGER category_detach_incompatible_transactions
AFTER UPDATE OF type, user_id ON user_categories
WHEN NEW.type <> OLD.type OR NEW.user_id <> OLD.user_id
BEGIN
  UPDATE transactions SET category_id = NULL
  WHERE category_id = NEW.id AND (type <> NEW.type OR user_id <> NEW.user_id);
END;

CREATE TRIGGER transaction_revision_insert AFTER INSERT ON transactions
BEGIN
  INSERT INTO transaction_revisions (user_id, revision) VALUES (NEW.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER transaction_revision_update AFTER UPDATE ON transactions
BEGIN
  INSERT INTO transaction_revisions (user_id, revision) VALUES (NEW.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER transaction_revision_delete AFTER DELETE ON transactions
BEGIN
  INSERT INTO transaction_revisions (user_id, revision)
  SELECT OLD.user_id, 1 WHERE EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER category_revision_insert AFTER INSERT ON user_categories
BEGIN
  INSERT INTO transaction_revisions (user_id, revision) VALUES (NEW.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER category_revision_update AFTER UPDATE ON user_categories
BEGIN
  INSERT INTO transaction_revisions (user_id, revision) VALUES (NEW.user_id, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
  INSERT INTO transaction_revisions (user_id, revision)
  SELECT OLD.user_id, 1 WHERE OLD.user_id <> NEW.user_id
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER category_revision_delete AFTER DELETE ON user_categories
BEGIN
  INSERT INTO transaction_revisions (user_id, revision)
  SELECT OLD.user_id, 1 WHERE EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER account_revision_update AFTER UPDATE OF lang, timezone_offset_minutes ON users
WHEN NEW.lang IS NOT OLD.lang OR NEW.timezone_offset_minutes IS NOT OLD.timezone_offset_minutes
BEGIN
  INSERT INTO transaction_revisions (user_id, revision) VALUES (NEW.id, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1;
END;
