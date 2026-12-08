-- PONTO v2 (Fase 1): identificação só pelo PIN, batidas com rótulo, anti-duplicidade e limite global.
-- · PIN novo: 8 dígitos, único entre funcionários. PINs antigos (4 a 6) continuam válidos até serem redefinidos.
-- · Marcações antigas não são alteradas. A coluna 'rotulo' fica nula nelas.
-- · Horário sempre do servidor (America/Recife). Tabelas sem acesso direto.
-- Idempotente: pode rodar de novo.

alter table public.esc_ponto_marcacoes add column if not exists rotulo text;

create table if not exists public.esc_ponto_tentativas (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  ok boolean not null
);
alter table public.esc_ponto_tentativas enable row level security;
revoke all on public.esc_ponto_tentativas from anon, authenticated;

-- Rótulos aceitos e o tipo de cada um (entrada ou saída)
create or replace function public.ponto__tipo_do_rotulo(p_rotulo text)
returns text language sql immutable as $f$
  select case
    when p_rotulo in ('entrada', 'cafe_volta', 'almoco_volta') then 'entrada'
    when p_rotulo in ('cafe_saida', 'almoco_saida', 'expediente_saida') then 'saida'
    else null end;
$f$;

-- Funcionários ativos cujo PIN confere (normalmente um; mais de um = PIN repetido)
create or replace function public.ponto__achar(p_pin text)
returns text[] language sql stable security definer set search_path to 'public', 'extensions' as $f$
  select coalesce(array_agg(p.funcionario_id), '{}'::text[])
  from esc_ponto_pins p
  join esc_docs d on d.colecao = 'funcionarios' and d.id = p.funcionario_id and not d.apagado
    and coalesce(d.dados->>'ativo', 'true') = 'true'
  where crypt(p_pin, p.hash) = p.hash;
$f$;

-- Limite global: 20 erros em 5 minutos bloqueiam a identificação para todos
create or replace function public.ponto__bloqueado_geral()
returns boolean language sql stable security definer set search_path to 'public' as $f$
  select count(*) >= 20 from esc_ponto_tentativas where ok = false and quando > now() - interval '5 minutes';
$f$;

revoke all on function public.ponto__achar(text) from public, anon, authenticated;
revoke all on function public.ponto__bloqueado_geral() from public, anon, authenticated;

-- Administrador define ou redefine o PIN: 8 dígitos, sem repetir o de outro funcionário
create or replace function public.ponto_definir_pin(p_token text, p_funcionario text, p_pin text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{8}$' then raise exception 'PIN_INVALIDO_DEF' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  if exists (select 1 from esc_ponto_pins p where p.funcionario_id <> p_funcionario and crypt(p_pin, p.hash) = p.hash) then
    raise exception 'PIN_EM_USO' using errcode = 'P0001';
  end if;
  insert into esc_ponto_pins (funcionario_id, hash, tentativas, bloqueado_ate, atualizado_em, atualizado_por)
  values (p_funcionario, crypt(p_pin, gen_salt('bf')), 0, null, now(), ses.o_nome)
  on conflict (funcionario_id) do update set hash = excluded.hash, tentativas = 0, bloqueado_ate = null,
    atualizado_em = now(), atualizado_por = excluded.atualizado_por;
end $f$;

-- Tela de bater ponto: identifica o funcionário pelo PIN e devolve as batidas de hoje (não registra nada)
create or replace function public.ponto_identificar(p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; marcas jsonb;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    insert into esc_ponto_tentativas (ok) values (false);
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  if ponto__bloqueado_geral() then return jsonb_build_object('ok', false, 'erro', 'MUITAS_TENTATIVAS'); end if;
  ids := ponto__achar(p_pin);
  if coalesce(array_length(ids, 1), 0) = 0 then
    insert into esc_ponto_tentativas (ok) values (false);
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  if array_length(ids, 1) > 1 then return jsonb_build_object('ok', false, 'erro', 'PIN_EM_USO'); end if;
  fid := ids[1];
  insert into esc_ponto_tentativas (ok) values (true);
  select d.dados->>'nome' into nome from esc_docs d where d.colecao = 'funcionarios' and d.id = fid and not d.apagado;
  select coalesce(jsonb_agg(jsonb_build_object('r', m.rotulo, 'tipo', m.tipo,
           'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI')) order by m.registrado_em, m.id), '[]'::jsonb)
    into marcas
  from esc_ponto_marcacoes m
  where m.funcionario_id = fid and m.dia = (now() at time zone 'America/Recife')::date;
  return jsonb_build_object('ok', true, 'funcionario', fid, 'nome', nome, 'marcas', marcas,
    'data', to_char(now() at time zone 'America/Recife', 'DD/MM/YYYY'),
    'hora', to_char(now() at time zone 'America/Recife', 'HH24:MI'));
end $f$;

-- Registra uma batida com o rótulo escolhido. Repetição da mesma batida em até 2 minutos é recusada.
create or replace function public.ponto_registrar(p_pin text, p_rotulo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; tipo text; reg timestamptz; ja timestamptz;
begin
  tipo := ponto__tipo_do_rotulo(p_rotulo);
  if tipo is null then return jsonb_build_object('ok', false, 'erro', 'ROTULO_INVALIDO'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    insert into esc_ponto_tentativas (ok) values (false);
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  if ponto__bloqueado_geral() then return jsonb_build_object('ok', false, 'erro', 'MUITAS_TENTATIVAS'); end if;
  ids := ponto__achar(p_pin);
  if coalesce(array_length(ids, 1), 0) = 0 then
    insert into esc_ponto_tentativas (ok) values (false);
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  if array_length(ids, 1) > 1 then return jsonb_build_object('ok', false, 'erro', 'PIN_EM_USO'); end if;
  fid := ids[1];
  insert into esc_ponto_tentativas (ok) values (true);
  select d.dados->>'nome' into nome from esc_docs d where d.colecao = 'funcionarios' and d.id = fid and not d.apagado;
  select m.registrado_em into ja from esc_ponto_marcacoes m
    where m.funcionario_id = fid and m.rotulo = p_rotulo and m.dia = (now() at time zone 'America/Recife')::date
      and m.registrado_em > now() - interval '2 minutes'
    order by m.registrado_em desc limit 1;
  if ja is not null then
    return jsonb_build_object('ok', false, 'erro', 'DUPLICADO', 'nome', nome, 'rotulo', p_rotulo,
      'hora', to_char(ja at time zone 'America/Recife', 'HH24:MI'));
  end if;
  insert into esc_ponto_marcacoes (funcionario_id, tipo, rotulo) values (fid, tipo, p_rotulo) returning registrado_em into reg;
  return jsonb_build_object('ok', true, 'tipo', tipo, 'rotulo', p_rotulo, 'nome', nome,
    'hora', to_char(reg at time zone 'America/Recife', 'HH24:MI'),
    'data', to_char(reg at time zone 'America/Recife', 'DD/MM/YYYY'));
end $f$;

-- Administrador: marcações de um mês, agora com o rótulo quando existir
create or replace function public.ponto_marcacoes_mes(p_token text, p_mes text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('f', m.funcionario_id, 'dia', to_char(m.dia, 'YYYY-MM-DD'),
           'tipo', m.tipo, 'r', m.rotulo, 'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI'))
           order by m.funcionario_id, m.dia, m.registrado_em), '[]'::jsonb) into v
  from esc_ponto_marcacoes m where to_char(m.dia, 'YYYY-MM') = p_mes;
  return v;
end $f$;

grant execute on function public.ponto_identificar(text) to anon, authenticated;
grant execute on function public.ponto_registrar(text, text) to anon, authenticated;
