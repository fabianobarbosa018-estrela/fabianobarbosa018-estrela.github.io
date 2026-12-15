-- PONTO v9: conferência do ponto no vale-transporte.
-- · Data de início (chave 'vt_inicio') é definida explicitamente pelo administrador. Sem ela, o VT não usa o ponto.
--   Não existe início automático: uma batida isolada de um funcionário não pode zerar o VT dos outros.
-- · ponto_vt_mes só lê (não altera nada): devolve inicio, marc (batidas por dia) e just (justificativas aprovadas).
-- · Atestado aprovado tem prioridade sobre falta justificada.

create table if not exists public.esc_ponto_config (
  chave text primary key,
  valor text,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
alter table public.esc_ponto_config enable row level security;
revoke all on public.esc_ponto_config from anon, authenticated;

create or replace function public.ponto_definir_vt_inicio(p_token text, p_data text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_d date;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if nullif(btrim(coalesce(p_data, '')), '') is null then
    delete from esc_ponto_config where chave = 'vt_inicio';
    perform ponto__auditar(ses.o_nome, 'vt_inicio_removido', null, '{}'::jsonb);
    return;
  end if;
  begin v_d := p_data::date; exception when others then raise exception 'DIA_INVALIDO' using errcode = 'P0001'; end;
  insert into esc_ponto_config (chave, valor, atualizado_em, atualizado_por) values ('vt_inicio', v_d::text, now(), ses.o_nome)
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = ses.o_nome;
  perform ponto__auditar(ses.o_nome, 'vt_inicio_definido', null, jsonb_build_object('inicio', v_d));
end $f$;

create or replace function public.ponto_vt_mes(p_token text, p_mes text)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'extensions' as $f$
declare ses record; ini date; ms date; me date; v_marc jsonb; v_just jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  ms := (p_mes || '-01')::date;
  me := (ms + interval '1 month' - interval '1 day')::date;
  select nullif(valor, '')::date into ini from esc_ponto_config where chave = 'vt_inicio';

  select coalesce(jsonb_object_agg(x.fid, x.dias), '{}'::jsonb) into v_marc from (
    select funcionario_id as fid, jsonb_object_agg(to_char(dia, 'YYYY-MM-DD'), n) as dias
    from (select funcionario_id, dia, count(*) as n from esc_ponto_marcacoes
          where dia between ms and me group by funcionario_id, dia) m
    group by funcionario_id) x;

  select coalesce(jsonb_object_agg(x.fid, x.dias), '{}'::jsonb) into v_just from (
    select fid, jsonb_object_agg(to_char(dd, 'YYYY-MM-DD'), tp) as dias from (
      select j.funcionario_id as fid, g.dd::date as dd,
             case when bool_or(j.tipo = 'atestado') over (partition by j.funcionario_id, g.dd) then 'atestado' else 'falta' end as tp
      from esc_ponto_justificativas j
      cross join lateral generate_series(greatest(j.dia, ms), least(coalesce(j.dia_fim, j.dia), me), interval '1 day') as g(dd)
      where j.status = 'aprovada' and j.tipo in ('atestado', 'falta')
        and j.dia <= me and coalesce(j.dia_fim, j.dia) >= ms
    ) d group by fid) x;

  return jsonb_build_object('inicio', to_char(ini, 'YYYY-MM-DD'), 'marc', v_marc, 'just', v_just);
end $f$;

grant execute on function public.ponto_vt_mes(text, text) to anon, authenticated;
grant execute on function public.ponto_definir_vt_inicio(text, text) to anon, authenticated;
