-- PONTO POR PIN (aba Ponto do sistema de escalas)
-- · PIN de 4 a 6 dígitos, guardado com bcrypt (pgcrypto); bloqueio de 5 min após 5 tentativas erradas.
-- · Horário sempre do servidor (America/Recife), nunca do aparelho. Entrada/saída alternam no dia.
-- · Tabelas sem acesso direto: tudo passa pelas funções abaixo.
-- Idempotente: pode rodar de novo.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.esc_ponto_pins (
  funcionario_id text primary key,
  hash text not null,
  tentativas int not null default 0,
  bloqueado_ate timestamptz,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);

create table if not exists public.esc_ponto_marcacoes (
  id bigint generated always as identity primary key,
  funcionario_id text not null,
  tipo text not null check (tipo in ('entrada', 'saida')),
  registrado_em timestamptz not null default clock_timestamp(),
  dia date not null default ((now() at time zone 'America/Recife')::date)
);
create index if not exists esc_ponto_marc_dia on public.esc_ponto_marcacoes (dia, funcionario_id);

alter table public.esc_ponto_pins enable row level security;
alter table public.esc_ponto_marcacoes enable row level security;
revoke all on public.esc_ponto_pins, public.esc_ponto_marcacoes from anon, authenticated;

-- Administrador define ou redefine o PIN de um funcionário ativo
create or replace function public.ponto_definir_pin(p_token text, p_funcionario text, p_pin text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,6}$' then raise exception 'PIN_INVALIDO' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  insert into esc_ponto_pins (funcionario_id, hash, tentativas, bloqueado_ate, atualizado_em, atualizado_por)
  values (p_funcionario, crypt(p_pin, gen_salt('bf')), 0, null, now(), ses.o_nome)
  on conflict (funcionario_id) do update set hash = excluded.hash, tentativas = 0, bloqueado_ate = null,
    atualizado_em = now(), atualizado_por = excluded.atualizado_por;
end $f$;

-- Lista pública (tela de bater ponto): só id e nome de funcionários ativos que já têm PIN
create or replace function public.ponto_funcionarios()
returns jsonb language sql stable security definer set search_path to 'public', 'extensions' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'nome', d.dados->>'nome') order by d.dados->>'nome'), '[]'::jsonb)
  from esc_docs d
  join esc_ponto_pins p on p.funcionario_id = d.id
  where d.colecao = 'funcionarios' and not d.apagado and coalesce(d.dados->>'ativo', 'true') = 'true';
$f$;

-- Bater ponto. Erros de PIN/bloqueio voltam como resultado (sem exceção), para o contador de tentativas ser gravado.
create or replace function public.ponto_bater(p_funcionario text, p_pin text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare pin record; nome text; ultimo text; tipo text; reg timestamptz;
begin
  select * into pin from esc_ponto_pins where funcionario_id = p_funcionario;
  if not found then return jsonb_build_object('ok', false, 'erro', 'SEM_PIN'); end if;
  if pin.bloqueado_ate is not null and pin.bloqueado_ate > now() then
    return jsonb_build_object('ok', false, 'erro', 'BLOQUEADO', 'ate', to_char(pin.bloqueado_ate at time zone 'America/Recife', 'HH24:MI'));
  end if;
  if crypt(coalesce(p_pin, ''), pin.hash) <> pin.hash then
    update esc_ponto_pins set
      tentativas = case when tentativas + 1 >= 5 then 0 else tentativas + 1 end,
      bloqueado_ate = case when tentativas + 1 >= 5 then now() + interval '5 minutes' else null end
    where funcionario_id = p_funcionario;
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  update esc_ponto_pins set tentativas = 0, bloqueado_ate = null where funcionario_id = p_funcionario;
  select d.dados->>'nome' into nome from esc_docs d where d.colecao = 'funcionarios' and d.id = p_funcionario and not d.apagado;
  select m.tipo into ultimo from esc_ponto_marcacoes m
    where m.funcionario_id = p_funcionario and m.dia = (now() at time zone 'America/Recife')::date
    order by m.registrado_em desc, m.id desc limit 1;
  tipo := case when ultimo = 'entrada' then 'saida' else 'entrada' end;
  insert into esc_ponto_marcacoes (funcionario_id, tipo) values (p_funcionario, tipo) returning registrado_em into reg;
  return jsonb_build_object('ok', true, 'tipo', tipo, 'nome', nome,
    'hora', to_char(reg at time zone 'America/Recife', 'HH24:MI'),
    'data', to_char(reg at time zone 'America/Recife', 'DD/MM/YYYY'));
end $f$;

-- Administrador: marcações de um mês (AAAA-MM)
create or replace function public.ponto_marcacoes_mes(p_token text, p_mes text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('f', m.funcionario_id, 'dia', to_char(m.dia, 'YYYY-MM-DD'),
           'tipo', m.tipo, 'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI'))
           order by m.funcionario_id, m.dia, m.registrado_em), '[]'::jsonb) into v
  from esc_ponto_marcacoes m where to_char(m.dia, 'YYYY-MM') = p_mes;
  return v;
end $f$;

-- Administrador: quem já tem PIN definido
create or replace function public.ponto_pins_status(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(p.funcionario_id), '[]'::jsonb) into v from esc_ponto_pins p;
  return v;
end $f$;

revoke all on function public.ponto_definir_pin(text, text, text) from public;
revoke all on function public.ponto_marcacoes_mes(text, text) from public;
revoke all on function public.ponto_pins_status(text) from public;
grant execute on function public.ponto_definir_pin(text, text, text) to anon, authenticated;
grant execute on function public.ponto_marcacoes_mes(text, text) to anon, authenticated;
grant execute on function public.ponto_pins_status(text) to anon, authenticated;
grant execute on function public.ponto_funcionarios() to anon, authenticated;
grant execute on function public.ponto_bater(text, text) to anon, authenticated;
