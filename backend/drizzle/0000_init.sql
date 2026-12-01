CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email varchar(320) NOT NULL UNIQUE, password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop_id varchar(40) NOT NULL, item_id varchar(40) NOT NULL UNIQUE, name varchar(255));
CREATE TABLE reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id), rating_id varchar(40) NOT NULL, rating_star integer NOT NULL, comment varchar(5000) NOT NULL, author_username varchar(255) NOT NULL, ctime timestamptz NOT NULL, has_media boolean NOT NULL, like_count integer NOT NULL, variation varchar(255));
CREATE UNIQUE INDEX reviews_rating_id_uq ON reviews(rating_id);
CREATE INDEX reviews_product_ctime_idx ON reviews(product_id, ctime, id);
CREATE TABLE analyses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES products(id), owner_id uuid NOT NULL REFERENCES users(id), status varchar(20) NOT NULL DEFAULT 'queued', result jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE idempotency_keys (key varchar(255) NOT NULL, owner_id uuid NOT NULL REFERENCES users(id), fingerprint varchar(64) NOT NULL, status integer NOT NULL, body jsonb NOT NULL, location text, expires_at timestamptz NOT NULL, CONSTRAINT idempotency_owner_key_uq UNIQUE(owner_id, key));
