-- PONTO v7: fechamento mensal por competência.
-- · Fechar um mês (só meses já encerrados) impede a aprovação de novas correções naquele mês.
-- · Reabrir exige justificativa (mín. 10 letras). Toda ação entra na auditoria.
-- · Nenhuma marcação é alterada por fechar ou reabrir. Idempotente.

create table if not exists public.esc_ponto_fechamentos (
  mes text primary key check (mes ~ '^[0-9]{4}-[0-9]{2}$'),
  fechado boolean not null default true,
  fechado_em timestamptz,
  fechado_por text,
  reaberto_em timestamptz,
  reaberto_por text,
  justificativa text
);
alter table public.esc_ponto_fechamentos enable row level security;
revoke all on public.esc_ponto_fechamentos from anon, authenticated;

create or replace function public.ponto__mes_fechado(p_mes text)
returns boolean language sql stable security definer set search_path to 'public' as $f$
  select coalesce((select fechado from esc_ponto_fechamentos where mes = p_mes), false);
$f$;
revoke all on function public.ponto__mes_fechado(text) from public, anon, authenticated;

create or replace function public.ponto_listar_fechamentos(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('mes', x.mes, 'fechado', x.fechado,
           'fechado_em', to_char(x.fechado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI'),
           'fechado_por', x.fechado_por,
           'reaberto_em', to_char(x.reaberto_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI'),
           'reaberto_por', x.reaberto_por, 'justificativa', x.justificativa) order by x.mes desc), '[]'::jsonb)
    into v from esc_ponto_fechamentos x;
  return v;
end $f$;

create or replace function public.ponto_fechar_mes(p_token text, p_mes text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  if p_mes >= to_char(now() at time zone 'America/Recife', 'YYYY-MM') then raise exception 'MES_EM_ANDAMENTO' using errcode = 'P0001'; end if;
  if ponto__mes_fechado(p_mes) then raise exception 'MES_JA_FECHADO' using errcode = 'P0001'; end if;
  insert into esc_ponto_fechamentos (mes, fechado, fechado_em, fechado_por)
  values (p_mes, true, now(), ses.o_nome)
  on conflict (mes) do update set fechado = true, fechado_em = now(), fechado_por = ses.o_nome;
  perform ponto__auditar(ses.o_nome, 'mes_fechado', p_mes, jsonb_build_object('mes', p_mes));
end $f$;

create or replace function public.ponto_reabrir_mes(p_token text, p_mes text, p_justificativa text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_just text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  v_just := nullif(btrim(coalesce(p_justificativa, '')), '');
  if v_just is null or length(v_just) < 10 then raise exception 'JUSTIFICATIVA_CURTA' using errcode = 'P0001'; end if;
  if not ponto__mes_fechado(p_mes) then raise exception 'MES_NAO_FECHADO' using errcode = 'P0001'; end if;
  update esc_ponto_fechamentos set fechado = false, reaberto_em = now(), reaberto_por = ses.o_nome, justificativa = v_just
  where mes = p_mes;
  perform ponto__auditar(ses.o_nome, 'mes_reaberto', p_mes, jsonb_build_object('mes', p_mes, 'justificativa', v_just));
end $f$;

-- Decidir correção: agora recusa meses fechados. Resto igual à v3.
create or replace function public.ponto_decidir_correcao(p_token text, p_id bigint, p_aprovar boolean, p_motivo text)
returns jsonb language plpgsql security definer set search_path to 'public' as $f$
declare ses record; c record; mid bigint;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select * into c from esc_ponto_correcoes where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'NAO_ENCONTRADO'); end if;
  if c.status <> 'pendente' then return jsonb_build_object('ok', false, 'erro', 'JA_DECIDIDO'); end if;
  if p_aprovar and ponto__mes_fechado(to_char(c.dia, 'YYYY-MM')) then
    return jsonb_build_object('ok', false, 'erro', 'MES_FECHADO');
  end if;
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

grant execute on function public.ponto_listar_fechamentos(text) to anon, authenticated;
grant execute on function public.ponto_fechar_mes(text, text) to anon, authenticated;
grant execute on function public.ponto_reabrir_mes(text, text, text) to anon, authenticated;
grant execute on function public.ponto_decidir_correcao(text, bigint, boolean, text) to anon, authenticated;
