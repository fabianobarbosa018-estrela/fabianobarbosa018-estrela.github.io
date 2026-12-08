-- PONTO v3 (Fases 2 e 3): numeração NSR, marcações imutáveis, auditoria, pedidos de correção com aprovação.
-- · Batidas originais nunca são alteradas nem apagadas (trigger). Correção aprovada vira NOVA marcação, ligada ao pedido.
-- · Toda decisão do administrador (PIN, correção) fica na auditoria, que também é imutável.
-- · Marcações antigas recebem NSR na ordem em que foram feitas.
-- Idempotente: pode rodar de novo.

-- 1) NSR (número sequencial de registro) e origem da marcação
create sequence if not exists public.esc_ponto_nsr_seq;
alter table public.esc_ponto_marcacoes add column if not exists nsr bigint;
alter table public.esc_ponto_marcacoes add column if not exists origem text not null default 'batida';
alter table public.esc_ponto_marcacoes add column if not exists ref_correcao bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'esc_ponto_marc_origem_ck') then
    alter table public.esc_ponto_marcacoes add constraint esc_ponto_marc_origem_ck check (origem in ('batida', 'correcao'));
  end if;
end $$;
update public.esc_ponto_marcacoes m set nsr = s.rn
  from (select id, row_number() over (order by registrado_em, id) as rn from public.esc_ponto_marcacoes) s
  where m.id = s.id and m.nsr is null;
select setval('public.esc_ponto_nsr_seq', greatest((select coalesce(max(nsr), 0) from public.esc_ponto_marcacoes), 1), true);
alter table public.esc_ponto_marcacoes alter column nsr set default nextval('public.esc_ponto_nsr_seq');

-- 2) Imutabilidade: nenhuma marcação pode ser alterada ou apagada
create or replace function public.ponto__imutavel()
returns trigger language plpgsql as $f$
begin
  raise exception 'REGISTRO_IMUTAVEL' using errcode = 'P0001';
end $f$;
drop trigger if exists esc_ponto_marc_imut on public.esc_ponto_marcacoes;
create trigger esc_ponto_marc_imut before update or delete on public.esc_ponto_marcacoes
  for each row execute function public.ponto__imutavel();

-- 3) Auditoria (imutável) e pedidos de correção
create table if not exists public.esc_ponto_auditoria (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  ator text,
  acao text not null,
  alvo text,
  detalhe jsonb
);
drop trigger if exists esc_ponto_aud_imut on public.esc_ponto_auditoria;
create trigger esc_ponto_aud_imut before update or delete on public.esc_ponto_auditoria
  for each row execute function public.ponto__imutavel();

create table if not exists public.esc_ponto_correcoes (
  id bigint generated always as identity primary key,
  funcionario_id text not null,
  dia date not null,
  rotulo text not null,
  hora time not null,
  justificativa text not null check (length(btrim(justificativa)) >= 10),
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'recusada')),
  solicitado_em timestamptz not null default now(),
  decidido_em timestamptz,
  decidido_por text,
  motivo_decisao text,
  marcacao_id bigint
);

alter table public.esc_ponto_auditoria enable row level security;
alter table public.esc_ponto_correcoes enable row level security;
revoke all on public.esc_ponto_auditoria, public.esc_ponto_correcoes from anon, authenticated;

create or replace function public.ponto__auditar(p_ator text, p_acao text, p_alvo text, p_detalhe jsonb)
returns void language sql security definer set search_path to 'public' as $f$
  insert into esc_ponto_auditoria (ator, acao, alvo, detalhe) values (p_ator, p_acao, p_alvo, p_detalhe);
$f$;
revoke all on function public.ponto__auditar(text, text, text, jsonb) from public, anon, authenticated;

-- 4) Administrador define PIN: agora também fica na auditoria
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
  perform ponto__auditar(ses.o_nome, 'pin_definido', p_funcionario, jsonb_build_object('quando', now()));
end $f$;

-- 5) Batida: devolve também o NSR
create or replace function public.ponto_registrar(p_pin text, p_rotulo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; tipo text; reg timestamptz; ja timestamptz; n bigint;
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
    where m.funcionario_id = fid and m.rotulo = p_rotulo and m.origem = 'batida' and m.dia = (now() at time zone 'America/Recife')::date
      and m.registrado_em > now() - interval '2 minutes'
    order by m.registrado_em desc limit 1;
  if ja is not null then
    return jsonb_build_object('ok', false, 'erro', 'DUPLICADO', 'nome', nome, 'rotulo', p_rotulo,
      'hora', to_char(ja at time zone 'America/Recife', 'HH24:MI'));
  end if;
  insert into esc_ponto_marcacoes (funcionario_id, tipo, rotulo) values (fid, tipo, p_rotulo)
    returning registrado_em, nsr into reg, n;
  return jsonb_build_object('ok', true, 'tipo', tipo, 'rotulo', p_rotulo, 'nome', nome, 'nsr', n,
    'hora', to_char(reg at time zone 'America/Recife', 'HH24:MI'),
    'data', to_char(reg at time zone 'America/Recife', 'DD/MM/YYYY'));
end $f$;

-- 6) Pedido de correção feito pelo próprio funcionário (com o PIN dele). Não altera nada ainda.
create or replace function public.ponto_solicitar_correcao(p_pin text, p_dia text, p_rotulo text, p_hora text, p_justificativa text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; d date; v_id bigint;
begin
  if ponto__tipo_do_rotulo(p_rotulo) is null then return jsonb_build_object('ok', false, 'erro', 'ROTULO_INVALIDO'); end if;
  if p_hora !~ '^[0-2][0-9]:[0-5][0-9]$' then return jsonb_build_object('ok', false, 'erro', 'HORA_INVALIDA'); end if;
  if length(btrim(coalesce(p_justificativa, ''))) < 10 then return jsonb_build_object('ok', false, 'erro', 'JUSTIFICATIVA_CURTA'); end if;
  begin d := p_dia::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
  if d > (now() at time zone 'America/Recife')::date or d < (now() at time zone 'America/Recife')::date - 7 then
    return jsonb_build_object('ok', false, 'erro', 'DIA_FORA_DO_PRAZO');
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO'); end if;
  if ponto__bloqueado_geral() then return jsonb_build_object('ok', false, 'erro', 'MUITAS_TENTATIVAS'); end if;
  ids := ponto__achar(p_pin);
  if coalesce(array_length(ids, 1), 0) = 0 then
    insert into esc_ponto_tentativas (ok) values (false);
    return jsonb_build_object('ok', false, 'erro', 'PIN_INVALIDO');
  end if;
  if array_length(ids, 1) > 1 then return jsonb_build_object('ok', false, 'erro', 'PIN_EM_USO'); end if;
  fid := ids[1];
  insert into esc_ponto_tentativas (ok) values (true);
  if exists (select 1 from esc_ponto_correcoes c where c.funcionario_id = fid and c.dia = d and c.rotulo = p_rotulo and c.status = 'pendente') then
    return jsonb_build_object('ok', false, 'erro', 'JA_PENDENTE');
  end if;
  select dados->>'nome' into nome from esc_docs where colecao = 'funcionarios' and id = fid and not apagado;
  insert into esc_ponto_correcoes (funcionario_id, dia, rotulo, hora, justificativa)
    values (fid, d, p_rotulo, p_hora::time, btrim(p_justificativa)) returning id into v_id;
  perform ponto__auditar(nome, 'correcao_solicitada', fid, jsonb_build_object('pedido', v_id, 'dia', d, 'rotulo', p_rotulo, 'hora', p_hora));
  return jsonb_build_object('ok', true, 'pedido', v_id, 'nome', nome);
end $f$;

-- 7) Administrador: lista de pedidos de correção
create or replace function public.ponto_listar_correcoes(p_token text, p_status text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'funcionario', c.funcionario_id,
           'nome', (select d.dados->>'nome' from esc_docs d where d.colecao = 'funcionarios' and d.id = c.funcionario_id),
           'dia', to_char(c.dia, 'YYYY-MM-DD'), 'rotulo', c.rotulo, 'hora', to_char(c.hora, 'HH24:MI'),
           'justificativa', c.justificativa, 'status', c.status, 'motivo', c.motivo_decisao,
           'decidido_por', c.decidido_por, 'solicitado_em', to_char(c.solicitado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI'))
           order by c.status = 'pendente' desc, c.solicitado_em desc), '[]'::jsonb) into v
  from esc_ponto_correcoes c
  where p_status is null or c.status = p_status;
  return v;
end $f$;

-- 8) Administrador aprova ou recusa. Aprovar cria uma NOVA marcação (origem 'correcao'); a original fica como está.
create or replace function public.ponto_decidir_correcao(p_token text, p_id bigint, p_aprovar boolean, p_motivo text)
returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare ses record; c record; mid bigint;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select * into c from esc_ponto_correcoes where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'NAO_ENCONTRADO'); end if;
  if c.status <> 'pendente' then return jsonb_build_object('ok', false, 'erro', 'JA_DECIDIDO'); end if;
  if p_aprovar then
    insert into esc_ponto_marcacoes (funcionario_id, tipo, rotulo, registrado_em, dia, origem, ref_correcao)
    values (c.funcionario_id, ponto__tipo_do_rotulo(c.rotulo), c.rotulo,
            (c.dia + c.hora) at time zone 'America/Recife', c.dia, 'correcao', c.id)
    returning id into mid;
  end if;
  update esc_ponto_correcoes set status = case when p_aprovar then 'aprovada' else 'recusada' end,
    decidido_em = now(), decidido_por = ses.o_nome, motivo_decisao = nullif(btrim(coalesce(p_motivo, '')), ''),
    marcacao_id = mid
  where id = p_id;
  perform ponto__auditar(ses.o_nome, case when p_aprovar then 'correcao_aprovada' else 'correcao_recusada' end,
    c.funcionario_id, jsonb_build_object('pedido', c.id, 'marcacao', mid, 'motivo', p_motivo));
  return jsonb_build_object('ok', true);
end $f$;

-- 9) Administrador: auditoria
create or replace function public.ponto_auditoria_listar(p_token text, p_limite int default 200)
returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(x order by x.quando desc), '[]'::jsonb) into v from (
    select to_char(a.quando at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI') as quando, a.ator, a.acao,
           coalesce((select d.dados->>'nome' from esc_docs d where d.colecao = 'funcionarios' and d.id = a.alvo), a.alvo) as alvo
    from esc_ponto_auditoria a order by a.quando desc limit greatest(1, least(p_limite, 500))) x;
  return v;
end $f$;

revoke all on function public.ponto_listar_correcoes(text, text) from public, anon;
revoke all on function public.ponto_decidir_correcao(text, bigint, boolean, text) from public, anon;
revoke all on function public.ponto_auditoria_listar(text, int) from public, anon;
grant execute on function public.ponto_solicitar_correcao(text, text, text, text, text) to anon, authenticated;
grant execute on function public.ponto_listar_correcoes(text, text) to anon, authenticated;
grant execute on function public.ponto_decidir_correcao(text, bigint, boolean, text) to anon, authenticated;
grant execute on function public.ponto_auditoria_listar(text, int) to anon, authenticated;

-- 10) Administrador: marcações do mês com NSR e origem (batida ou correção)
create or replace function public.ponto_marcacoes_mes(p_token text, p_mes text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('f', m.funcionario_id, 'dia', to_char(m.dia, 'YYYY-MM-DD'),
           'tipo', m.tipo, 'r', m.rotulo, 'n', m.nsr, 'o', m.origem,
           'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI'))
           order by m.funcionario_id, m.dia, m.registrado_em, m.id), '[]'::jsonb) into v
  from esc_ponto_marcacoes m where to_char(m.dia, 'YYYY-MM') = p_mes;
  return v;
end $f$;
