-- PONTO v13: opção "Justificar" de um dia (como no iFractal): justificativa, horas justificadas (parcial, opcional) e observação.
-- · Só o administrador lança. Não apaga nada. Não altera marcações nem o cálculo do banco ou do VT ainda.
-- · Usa a mesma tabela das licenças de dias (esc_ponto_dias), com quantidade = 1.

alter table public.esc_ponto_dias add column if not exists minutos_justificados integer check (minutos_justificados is null or (minutos_justificados > 0 and minutos_justificados <= 60 * 24));
alter table public.esc_ponto_dias add column if not exists observacao text check (observacao is null or length(observacao) <= 500);

create or replace function public.ponto_lancar_justificativa(p_token text, p_funcionario text, p_tipo text, p_dia text, p_minutos integer, p_observacao text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; d date; v_id bigint; nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if not ponto_tipo_dias_valido(p_tipo) then return jsonb_build_object('ok', false, 'erro', 'TIPO_INVALIDO'); end if;
  begin d := p_dia::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
  if d < (now() at time zone 'America/Recife')::date - 1826 or d > (now() at time zone 'America/Recife')::date + 366 then
    return jsonb_build_object('ok', false, 'erro', 'DIA_FORA_DO_PRAZO');
  end if;
  if p_minutos is not null and (p_minutos <= 0 or p_minutos > 60 * 24) then
    return jsonb_build_object('ok', false, 'erro', 'MINUTOS_INVALIDOS');
  end if;
  if length(coalesce(p_observacao, '')) > 500 then return jsonb_build_object('ok', false, 'erro', 'OBSERVACAO_LONGA'); end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    return jsonb_build_object('ok', false, 'erro', 'FUNCIONARIO_INVALIDO');
  end if;
  select dados->>'nome' into nome from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado;
  insert into esc_ponto_dias (funcionario_id, tipo, dia_ini, dia_fim, quantidade, lancado_por, minutos_justificados, observacao)
    values (p_funcionario, p_tipo, d, d, 1, ses.o_nome, p_minutos, nullif(btrim(coalesce(p_observacao, '')), ''))
    returning id into v_id;
  perform ponto__auditar(ses.o_nome, 'justificativa_dia_lancada', p_funcionario,
    jsonb_build_object('lancamento', v_id, 'tipo', p_tipo, 'dia', d, 'minutos', p_minutos));
  return jsonb_build_object('ok', true, 'lancamento', v_id, 'nome', nome);
end $f$;

create or replace function public.ponto_listar_dias(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'f', x.funcionario_id, 'tipo', x.tipo,
           'ini', to_char(x.dia_ini, 'YYYY-MM-DD'), 'fim', to_char(x.dia_fim, 'YYYY-MM-DD'), 'quantidade', x.quantidade,
           'minutos', x.minutos_justificados, 'observacao', x.observacao,
           'lancado_por', x.lancado_por, 'lancado_em', to_char(x.lancado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI')) order by x.dia_ini desc, x.id desc), '[]'::jsonb)
    into v from esc_ponto_dias x;
  return v;
end $f$;

grant execute on function public.ponto_lancar_justificativa(text, text, text, text, integer, text) to anon, authenticated;
