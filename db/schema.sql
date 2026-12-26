BEGIN;
CREATE TABLE IF NOT EXISTS users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name varchar(120) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shops (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name varchar(120) NOT NULL,
  address varchar(240) NOT NULL DEFAULT '',
  alert_days int NOT NULL DEFAULT 7 CHECK (alert_days BETWEEN 1 AND 90),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shop_members (
  shop_id bigint NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','staff')),
  PRIMARY KEY (shop_id,user_id)
);
CREATE INDEX IF NOT EXISTS shop_members_user_idx ON shop_members(user_id);
CREATE TABLE IF NOT EXISTS lots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id bigint NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL,
  barcode varchar(80) NOT NULL DEFAULT '',
  batch_no varchar(80) NOT NULL DEFAULT '',
  category varchar(80) NOT NULL DEFAULT 'Autres',
  quantity int NOT NULL CHECK (quantity >= 0 AND quantity <= 1000000),
  expires_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lots_shop_exp_idx ON lots(shop_id,expires_on);
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_id bigint NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  email_enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY(user_id,shop_id)
);
CREATE TABLE IF NOT EXISTS notification_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_id bigint NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  notification_date date NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','sent','failed')),
  sent_at timestamptz,
  error text,
  UNIQUE(user_id,shop_id,notification_date)
);
COMMIT;
