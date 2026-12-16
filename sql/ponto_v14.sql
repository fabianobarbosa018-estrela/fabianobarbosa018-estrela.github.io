-- PONTO v14: jornada com dois intervalos (ex.: almoço 1 h e café 20 min). A carga = saída − entrada − intervalo 1 − intervalo 2.
-- · Mantém a função antiga (ponto_salvar_jornada) funcionando. Não altera marcações. Idempotente.

alter table public.esc_ponto_jornadas add column if not exists intervalo2_min int not null default 0
  check (intervalo2_min >= 0 and intervalo2_min <= 240);

create or replace function public.ponto_listar_jornadas(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('f', j.funcionario_id, 'entrada', j.entrada, 'saida', j.saida,
           'intervalo', j.intervalo_min, 'intervalo2', j.intervalo2_min, 'carga', j.carga_min, 'por', j.atualizado_por) order by j.funcionario_id), '[]'::jsonb)
    into v from esc_ponto_jornadas j;
  return v;
end $f$;

create or replace function public.ponto_salvar_jornada_v2(p_token text, p_funcionario text, p_entrada text, p_saida text, p_intervalo1 int, p_intervalo2 int)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_carga int; v_ent int; v_sai int;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_entrada is null or p_entrada !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'HORARIO_INVALIDO' using errcode = 'P0001'; end if;
  if p_saida is null or p_saida !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'HORARIO_INVALIDO' using errcode = 'P0001'; end if;
  if p_intervalo1 is null or p_intervalo1 < 0 or p_intervalo1 > 240 then raise exception 'INTERVALO_INVALIDO' using errcode = 'P0001'; end if;
  if p_intervalo2 is null or p_intervalo2 < 0 or p_intervalo2 > 240 then raise exception 'INTERVALO_INVALIDO' using errcode = 'P0001'; end if;
  v_ent := split_part(p_entrada, ':', 1)::int * 60 + split_part(p_entrada, ':', 2)::int;
  v_sai := split_part(p_saida, ':', 1)::int * 60 + split_part(p_saida, ':', 2)::int;
  v_carga := v_sai - v_ent - p_intervalo1 - p_intervalo2;
  if v_carga < 60 or v_carga > 720 then raise exception 'JORNADA_INVALIDA' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  insert into esc_ponto_jornadas (funcionario_id, entrada, saida, intervalo_min, intervalo2_min, carga_min, atualizado_em, atualizado_por)
  values (p_funcionario, p_entrada, p_saida, p_intervalo1, p_intervalo2, v_carga, now(), ses.o_nome)
  on conflict (funcionario_id) do update set entrada = excluded.entrada, saida = excluded.saida,
    intervalo_min = excluded.intervalo_min, intervalo2_min = excluded.intervalo2_min, carga_min = excluded.carga_min,
    atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por;
  perform ponto__auditar(ses.o_nome, 'jornada_salva', p_funcionario,
    jsonb_build_object('entrada', p_entrada, 'saida', p_saida, 'intervalo', p_intervalo1, 'intervalo2', p_intervalo2, 'carga', v_carga));
end $f$;

grant execute on function public.ponto_salvar_jornada_v2(text, text, text, text, int, int) to anon, authenticated;
