-- PONTO v8: solicitações do funcionário além da correção de batida.
-- Tipos: 'atraso' (justificar atraso), 'falta' (justificar falta), 'atestado' (período com atestado, sem anexo).
-- · Não altera marcações. Aprovar só registra a decisão; quem tratar o dia no espelho é o administrador.
-- · Mesmo PIN, mesmo limite de tentativas e mesma auditoria da correção. Idempotente.

create table if not exists public.esc_ponto_justificativas (
  id bigint generated always as identity primary key,
  funcionario_id text not null,
  tipo text not null check (tipo in ('atraso', 'falta', 'atestado')),
  dia date not null,
  dia_fim date,
  justificativa text not null check (length(btrim(justificativa)) >= 10),
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'recusada')),
  solicitado_em timestamptz not null default now(),
  decidido_em timestamptz,
  decidido_por text,
  motivo_decisao text,
  check (dia_fim is null or dia_fim >= dia)
);
alter table public.esc_ponto_justificativas enable row level security;
revoke all on public.esc_ponto_justificativas from anon, authenticated;

create or replace function public.ponto_solicitar_justificativa(p_pin text, p_tipo text, p_dia text, p_dia_fim text, p_justificativa text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; d date; df date; v_id bigint;
begin
  if p_tipo is null or p_tipo not in ('atraso', 'falta', 'atestado') then return jsonb_build_object('ok', false, 'erro', 'TIPO_INVALIDO'); end if;
  if length(btrim(coalesce(p_justificativa, ''))) < 10 then return jsonb_build_object('ok', false, 'erro', 'JUSTIFICATIVA_CURTA'); end if;
  begin d := p_dia::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
  df := null;
  if nullif(btrim(coalesce(p_dia_fim, '')), '') is not null then
    begin df := p_dia_fim::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
    if df < d or df - d > 30 then return jsonb_build_object('ok', false, 'erro', 'PERIODO_INVALIDO'); end if;
  end if;
  if d > (now() at time zone 'America/Recife')::date or d < (now() at time zone 'America/Recife')::date - 30 then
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
  if exists (select 1 from esc_ponto_justificativas j where j.funcionario_id = fid and j.tipo = p_tipo and j.dia = d and j.status = 'pendente') then
    return jsonb_build_object('ok', false, 'erro', 'JA_PENDENTE');
  end if;
  select dados->>'nome' into nome from esc_docs where colecao = 'funcionarios' and id = fid and not apagado;
  insert into esc_ponto_justificativas (funcionario_id, tipo, dia, dia_fim, justificativa)
    values (fid, p_tipo, d, df, btrim(p_justificativa)) returning id into v_id;
  perform ponto__auditar(nome, 'justificativa_solicitada', fid, jsonb_build_object('pedido', v_id, 'tipo', p_tipo, 'dia', d, 'dia_fim', df));
  return jsonb_build_object('ok', true, 'pedido', v_id, 'nome', nome);
end $f$;

create or replace function public.ponto_listar_justificativas(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'f', j.funcionario_id,
           'nome', (select d.dados->>'nome' from esc_docs d where d.colecao = 'funcionarios' and d.id = j.funcionario_id),
           'tipo', j.tipo, 'dia', to_char(j.dia, 'YYYY-MM-DD'), 'dia_fim', to_char(j.dia_fim, 'YYYY-MM-DD'),
           'justificativa', j.justificativa, 'status', j.status,
           'solicitado_em', to_char(j.solicitado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI'),
           'decidido_por', j.decidido_por, 'motivo', j.motivo_decisao) order by j.id desc), '[]'::jsonb)
    into v from esc_ponto_justificativas j;
  return v;
end $f$;

create or replace function public.ponto_decidir_justificativa(p_token text, p_id bigint, p_aprovar boolean, p_motivo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; j record; nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select * into j from esc_ponto_justificativas where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'NAO_ENCONTRADO'); end if;
  if j.status <> 'pendente' then return jsonb_build_object('ok', false, 'erro', 'JA_DECIDIDO'); end if;
  update esc_ponto_justificativas set status = case when p_aprovar then 'aprovada' else 'recusada' end,
    decidido_em = now(), decidido_por = ses.o_nome, motivo_decisao = nullif(btrim(coalesce(p_motivo, '')), '')
  where id = p_id;
  perform ponto__auditar(ses.o_nome, case when p_aprovar then 'justificativa_aprovada' else 'justificativa_recusada' end,
    j.funcionario_id, jsonb_build_object('pedido', j.id, 'tipo', j.tipo, 'dia', j.dia, 'motivo', p_motivo));
  return jsonb_build_object('ok', true);
end $f$;

grant execute on function public.ponto_solicitar_justificativa(text, text, text, text, text) to anon, authenticated;
grant execute on function public.ponto_listar_justificativas(text) to anon, authenticated;
grant execute on function public.ponto_decidir_justificativa(text, bigint, boolean, text) to anon, authenticated;
