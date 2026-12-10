-- PONTO v4: espelho mensal do funcionário (entrando pelo PIN).
-- · O administrador publica, ao abrir a aba Ponto, a situação de cada dia (trabalho, folga, férias, atestado…)
--   e os feriados do mês. Só códigos e nomes de feriado; nenhum valor de VT ou remuneração.
-- · O funcionário lê só o próprio espelho, identificado pelo PIN (mesmas regras de tentativas do bater ponto).
-- Idempotente: pode rodar de novo.

create table if not exists public.esc_ponto_calendario (
  funcionario_id text not null,
  mes text not null,
  dados jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  primary key (funcionario_id, mes)
);
alter table public.esc_ponto_calendario enable row level security;
revoke all on public.esc_ponto_calendario from anon, authenticated;

-- Administrador: grava a situação do mês de cada funcionário. p_dados = { "<funcionario>": { "t": {"AAAA-MM-DD": "trab"…}, "f": {"AAAA-MM-DD": "Nome do feriado"} } }
create or replace function public.ponto_publicar_calendario(p_token text, p_mes text, p_dados jsonb)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; r record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'MES_INVALIDO' using errcode = 'P0001'; end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then raise exception 'DADOS_INVALIDOS' using errcode = 'P0001'; end if;
  for r in select key, value from jsonb_each(p_dados) loop
    insert into esc_ponto_calendario (funcionario_id, mes, dados, atualizado_em)
    values (r.key, p_mes, r.value, now())
    on conflict (funcionario_id, mes) do update set dados = excluded.dados, atualizado_em = excluded.atualizado_em;
  end loop;
end $f$;

-- Funcionário: identifica pelo PIN e devolve o próprio espelho do mês (marcações + situação dos dias publicada)
create or replace function public.ponto_espelho_pin(p_pin text, p_mes text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ids text[]; fid text; nome text; v_marcas jsonb; v_cal jsonb; v_atual timestamptz;
begin
  if p_mes is null or p_mes !~ '^[0-9]{4}-[0-9]{2}$' then return jsonb_build_object('ok', false, 'erro', 'MES_INVALIDO'); end if;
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
  select coalesce(jsonb_agg(jsonb_build_object('dia', to_char(m.dia, 'YYYY-MM-DD'), 'tipo', m.tipo, 'r', m.rotulo,
           'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI'), 'o', m.origem)
           order by m.dia, m.registrado_em, m.id), '[]'::jsonb)
    into v_marcas
  from esc_ponto_marcacoes m
  where m.funcionario_id = fid and to_char(m.dia, 'YYYY-MM') = p_mes;
  select c.dados, c.atualizado_em into v_cal, v_atual from esc_ponto_calendario c where c.funcionario_id = fid and c.mes = p_mes;
  return jsonb_build_object('ok', true, 'funcionario', fid, 'nome', nome, 'mes', p_mes,
    'marcas', v_marcas, 'calendario', v_cal,
    'calendario_em', to_char(v_atual at time zone 'America/Recife', 'DD/MM/YYYY HH24:MI'));
end $f$;

grant execute on function public.ponto_espelho_pin(text, text) to anon, authenticated;
grant execute on function public.ponto_publicar_calendario(text, text, jsonb) to anon, authenticated;
