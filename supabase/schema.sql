-- Supabase (Postgres) schema for 一度空间·科创小镇 standalone.
-- One row holds the whole app store as JSON; the app seeds boards/members on first use.
-- Run this once in Supabase SQL Editor. No secrets in this file.
create table if not exists app_data (
  id int primary key,
  payload jsonb not null
);
