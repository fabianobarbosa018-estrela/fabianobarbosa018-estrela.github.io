-- PONTO v10: conferência do vale-transporte só para funcionários escolhidos (teste).
-- · 'vt_piloto' guarda os ids que entram na conferência. Vazio/ausente = todos (depois do início).
-- · ponto_vt_mes passa a devolver 'piloto' (lista de ids ou null).
-- · Não altera marcações, justificativas nem o vale pago.

create or replace function public.ponto_definir_vt_piloto(p_token text, p_ids text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_ids text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  v_ids := nullif(btrim(coalesce(p_ids, '')), '');
  if v_ids is null then
    delete from esc_ponto_config where chave = 'vt_piloto';
    perform ponto__auditar(ses.o_nome, 'vt_piloto_removido', null, '{}'::jsonb);
    return;
  end if;
  insert into esc_ponto_config (chave, valor, atualizado_em, atualizado_por) values ('vt_piloto', v_ids, now(), ses.o_nome)
  on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = ses.o_nome;
  perform ponto__auditar(ses.o_nome, 'vt_piloto_definido', null, jsonb_build_object('ids', v_ids));
end $f$;

create or replace function public.ponto_vt_mes(p_token text, p_mes text)
returns jsonb language plpgsql stable security definer set search_path to 'public', 'extensions' as $f$
declare ses record; ini date; ms date; me date; v_marc jsonb; v_just jsonb; v_piloto jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  ms := (p_mes || '-01')::date;
  me := (ms + interval '1 month' - interval '1 day')::date;
  select nullif(valor, '')::date into ini from esc_ponto_config where chave = 'vt_inicio';
  select (select jsonb_agg(btrim(x)) from unnest(string_to_array(valor, ',')) x where btrim(x) <> '')
    into v_piloto from esc_ponto_config where chave = 'vt_piloto';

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

  return jsonb_build_object('inicio', to_char(ini, 'YYYY-MM-DD'), 'marc', v_marc, 'just', v_just, 'piloto', v_piloto);
end $f$;

grant execute on function public.ponto_definir_vt_piloto(text, text) to anon, authenticated;
grant execute on function public.ponto_vt_mes(text, text) to anon, authenticated;
