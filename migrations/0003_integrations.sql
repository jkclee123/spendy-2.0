CREATE TABLE api_tokens (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_ciphertext TEXT NOT NULL
) STRICT;

CREATE TABLE shortcut_rate_limits (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count BETWEEN 1 AND 61)
) STRICT;

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY NOT NULL CHECK (length(endpoint) BETWEEN 1 AND 2048),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL CHECK (length(p256dh) = 87 AND p256dh NOT GLOB '*[^A-Za-z0-9_-]*'),
  auth_key TEXT NOT NULL CHECK (length(auth_key) = 22 AND auth_key NOT GLOB '*[^A-Za-z0-9_-]*'),
  device_language TEXT NOT NULL CHECK (device_language IN ('en', 'zh-HK'))
) STRICT;

CREATE INDEX push_subscriptions_user_id_endpoint ON push_subscriptions(user_id, endpoint);
