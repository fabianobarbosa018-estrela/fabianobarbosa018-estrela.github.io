-- PONTO v11: banco de horas (livro de lançamentos, só para o administrador).
-- Tipos: 'credito' (horas a mais que entram no banco), 'compensacao' (horas do banco usadas para folga),
--        'pagamento' (horas do banco pagas em dinheiro), 'desconto' (horas devidas descontadas do banco).
-- · O saldo é a soma dos créditos menos as saídas. Lançamento não é apagado: correção é um novo lançamento.
-- · Não altera marcações nem o espelho. Não registra valores em dinheiro: pagamento só registra as horas pagas.

create table if not exists public.esc_ponto_banco (
  id bigint generated always as identity primary key,
  funcionario_id text not null,
  tipo text not null check (tipo in ('credito', 'compensacao', 'pagamento', 'desconto')),
  dia date not null,
  minutos integer not null check (minutos > 0 and minutos <= 60 * 744),
  motivo text not null check (length(btrim(motivo)) >= 10),
  lancado_por text not null,
  lancado_em timestamptz not null default now()
);
create index if not exists esc_ponto_banco_fid on public.esc_ponto_banco (funcionario_id, dia);
alter table public.esc_ponto_banco enable row level security;
revoke all on public.esc_ponto_banco from anon, authenticated;

-- Dia do lançamento: até 5 anos para trás e nunca no futuro (horário de Recife).
create or replace function public.ponto_lancar_banco(p_token text, p_funcionario text, p_tipo text, p_dia text, p_minutos integer, p_motivo text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; d date; v_id bigint; nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_tipo is null or p_tipo not in ('credito', 'compensacao', 'pagamento', 'desconto') then
    return jsonb_build_object('ok', false, 'erro', 'TIPO_INVALIDO');
  end if;
  begin d := p_dia::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
  if d > (now() at time zone 'America/Recife')::date or d < (now() at time zone 'America/Recife')::date - 1826 then
    return jsonb_build_object('ok', false, 'erro', 'DIA_FORA_DO_PRAZO');
  end if;
  if p_minutos is null or p_minutos <= 0 or p_minutos > 60 * 744 then
    return jsonb_build_object('ok', false, 'erro', 'MINUTOS_INVALIDOS');
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 10 then return jsonb_build_object('ok', false, 'erro', 'MOTIVO_CURTO'); end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    return jsonb_build_object('ok', false, 'erro', 'FUNCIONARIO_INVALIDO');
  end if;
  select dados->>'nome' into nome from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado;
  insert into esc_ponto_banco (funcionario_id, tipo, dia, minutos, motivo, lancado_por)
    values (p_funcionario, p_tipo, d, p_minutos, btrim(p_motivo), ses.o_nome) returning id into v_id;
  perform ponto__auditar(ses.o_nome, 'banco_lancado', p_funcionario,
    jsonb_build_object('lancamento', v_id, 'tipo', p_tipo, 'dia', d, 'minutos', p_minutos, 'motivo', p_motivo));
  return jsonb_build_object('ok', true, 'lancamento', v_id, 'nome', nome);
end $f$;

-- Lista os lançamentos de um funcionário e o saldo (créditos menos saídas), em minutos.
create or replace function public.ponto_listar_banco(p_token text, p_funcionario text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb; saldo bigint; cred bigint; sai bigint; tot jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(sum(minutos) filter (where tipo = 'credito'), 0),
         coalesce(sum(minutos) filter (where tipo <> 'credito'), 0)
    into cred, sai
    from esc_ponto_banco where funcionario_id = p_funcionario;
  saldo := cred - sai;
  select jsonb_build_object(
           'credito', coalesce(sum(minutos) filter (where tipo = 'credito'), 0),
           'compensacao', coalesce(sum(minutos) filter (where tipo = 'compensacao'), 0),
           'pagamento', coalesce(sum(minutos) filter (where tipo = 'pagamento'), 0),
           'desconto', coalesce(sum(minutos) filter (where tipo = 'desconto'), 0))
    into tot from esc_ponto_banco where funcionario_id = p_funcionario;
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'tipo', b.tipo, 'dia', to_char(b.dia, 'YYYY-MM-DD'),
           'minutos', b.minutos, 'motivo', b.motivo, 'lancado_por', b.lancado_por,
           'lancado_em', to_char(b.lancado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI')) order by b.dia desc, b.id desc), '[]'::jsonb)
    into v from esc_ponto_banco b where b.funcionario_id = p_funcionario;
  return jsonb_build_object('saldo_minutos', saldo, 'credito_minutos', cred, 'saida_minutos', sai, 'totais', tot, 'lancamentos', v);
end $f$;

grant execute on function public.ponto_lancar_banco(text, text, text, text, integer, text) to anon, authenticated;
grant execute on function public.ponto_listar_banco(text, text) to anon, authenticated;
