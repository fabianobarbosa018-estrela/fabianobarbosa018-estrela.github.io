-- Cofre de mentira SÓ para o banco local de teste (em produção existe o vault real do Supabase).
create schema if not exists vault;
create table if not exists vault.secrets (id uuid default gen_random_uuid() primary key, name text unique, secret text, description text);
create or replace view vault.decrypted_secrets as select id, name, secret as decrypted_secret, description from vault.secrets;
create or replace function vault.create_secret(new_secret text, new_name text, new_description text) returns uuid language sql as $f$
  insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id;
$f$;
