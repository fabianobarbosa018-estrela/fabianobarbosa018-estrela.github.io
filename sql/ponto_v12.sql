-- PONTO v12: lançar licenças de dias (como no iFractal): justificativa + data início + quantidade de dias.
-- · Só o administrador lança. Não apaga nada. Não altera marcações nem o cálculo do banco ou do VT ainda.
-- · O tipo vem da lista de justificativas do iFractal (validada aqui e no front).

create table if not exists public.esc_ponto_dias (
  id bigint generated always as identity primary key,
  funcionario_id text not null,
  tipo text not null,
  dia_ini date not null,
  dia_fim date not null,
  quantidade integer not null check (quantidade between 1 and 366),
  lancado_por text not null,
  lancado_em timestamptz not null default now(),
  check (dia_fim = dia_ini + (quantidade - 1))
);
create index if not exists esc_ponto_dias_fid on public.esc_ponto_dias (funcionario_id, dia_ini);
alter table public.esc_ponto_dias enable row level security;
revoke all on public.esc_ponto_dias from anon, authenticated;

create or replace function public.ponto_tipo_dias_valido(p text) returns boolean
language sql immutable as $$ select p = any (array[
  'ACIDENTE DE TRABALHO','AFASTAMENTO CURSO','AFASTAMENTO DO PAIS','ATESTADO MEDICO','AUXILIO ACIDENTE','AUXILIO DOENCA',
  'CASAMENTO','COMPENSADO','DEMITIDO','DOACAO DE SANGUE','FALECIMENTO PESSOA FAMILIA','FERIAS','FOLGA FERIADO',
  'LICENCA DOENCA FAMILIA','LICENCA MATERNIDADE','LICENCA PATERNIDADE','LICENCA PREMIO','LICENCA SEM REMUNERACAO',
  'LICENCA TRATAMENTO DE SAUDE','RECESSO','SUBSTITUICAO','SUSPENSAO']) $$;

create or replace function public.ponto_lancar_dias(p_token text, p_funcionario text, p_tipo text, p_dia_ini text, p_quantidade integer)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; d date; df date; v_id bigint; nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if not ponto_tipo_dias_valido(p_tipo) then return jsonb_build_object('ok', false, 'erro', 'TIPO_INVALIDO'); end if;
  begin d := p_dia_ini::date; exception when others then return jsonb_build_object('ok', false, 'erro', 'DIA_INVALIDO'); end;
  if p_quantidade is null or p_quantidade < 1 or p_quantidade > 366 then
    return jsonb_build_object('ok', false, 'erro', 'QUANTIDADE_INVALIDA');
  end if;
  if d < (now() at time zone 'America/Recife')::date - 1826 or d > (now() at time zone 'America/Recife')::date + 366 then
    return jsonb_build_object('ok', false, 'erro', 'DIA_FORA_DO_PRAZO');
  end if;
  df := d + (p_quantidade - 1);
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    return jsonb_build_object('ok', false, 'erro', 'FUNCIONARIO_INVALIDO');
  end if;
  select dados->>'nome' into nome from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado;
  insert into esc_ponto_dias (funcionario_id, tipo, dia_ini, dia_fim, quantidade, lancado_por)
    values (p_funcionario, p_tipo, d, df, p_quantidade, ses.o_nome) returning id into v_id;
  perform ponto__auditar(ses.o_nome, 'dias_lancados', p_funcionario,
    jsonb_build_object('lancamento', v_id, 'tipo', p_tipo, 'inicio', d, 'fim', df, 'quantidade', p_quantidade));
  return jsonb_build_object('ok', true, 'lancamento', v_id, 'nome', nome, 'dia_fim', to_char(df, 'YYYY-MM-DD'));
end $f$;

create or replace function public.ponto_listar_dias(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'f', x.funcionario_id, 'tipo', x.tipo,
           'ini', to_char(x.dia_ini, 'YYYY-MM-DD'), 'fim', to_char(x.dia_fim, 'YYYY-MM-DD'), 'quantidade', x.quantidade,
           'lancado_por', x.lancado_por, 'lancado_em', to_char(x.lancado_em at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI')) order by x.dia_ini desc, x.id desc), '[]'::jsonb)
    into v from esc_ponto_dias x;
  return v;
end $f$;

grant execute on function public.ponto_tipo_dias_valido(text) to anon, authenticated;
grant execute on function public.ponto_lancar_dias(text, text, text, text, integer) to anon, authenticated;
grant execute on function public.ponto_listar_dias(text) to anon, authenticated;
