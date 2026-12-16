-- Ponto v16: modelos de jornada (várias jornadas com nome). O funcionário continua
-- recebendo UMA jornada em esc_ponto_jornadas; o modelo só preenche esses horários.
create table if not exists public.esc_ponto_modelos_jornada (
  id bigserial primary key,
  nome text not null,
  entrada text not null,
  saida text not null,
  intervalo_min int not null,
  intervalo2_min int not null,
  carga_min int not null,
  criado_em timestamptz not null default now(),
  criado_por text,
  constraint esc_ponto_modelos_jornada_nome_uk unique (nome)
);
alter table public.esc_ponto_modelos_jornada enable row level security;
revoke all on public.esc_ponto_modelos_jornada from anon, authenticated;

create or replace function public.ponto_listar_modelos_jornada(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nome', m.nome, 'entrada', m.entrada, 'saida', m.saida,
           'intervalo', m.intervalo_min, 'intervalo2', m.intervalo2_min, 'carga', m.carga_min) order by m.nome), '[]'::jsonb)
    into v from esc_ponto_modelos_jornada m;
  return v;
end $f$;

create or replace function public.ponto_salvar_modelo_jornada(p_token text, p_nome text, p_entrada text, p_saida text, p_intervalo1 int, p_intervalo2 int)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_carga int; v_ent int; v_sai int; v_nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  v_nome := btrim(coalesce(p_nome, ''));
  if length(v_nome) < 2 or length(v_nome) > 60 then raise exception 'NOME_INVALIDO' using errcode = 'P0001'; end if;
  if p_entrada is null or p_entrada !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'HORARIO_INVALIDO' using errcode = 'P0001'; end if;
  if p_saida is null or p_saida !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'HORARIO_INVALIDO' using errcode = 'P0001'; end if;
  if p_intervalo1 is null or p_intervalo1 < 0 or p_intervalo1 > 240 then raise exception 'INTERVALO_INVALIDO' using errcode = 'P0001'; end if;
  if p_intervalo2 is null or p_intervalo2 < 0 or p_intervalo2 > 240 then raise exception 'INTERVALO_INVALIDO' using errcode = 'P0001'; end if;
  v_ent := split_part(p_entrada, ':', 1)::int * 60 + split_part(p_entrada, ':', 2)::int;
  v_sai := split_part(p_saida, ':', 1)::int * 60 + split_part(p_saida, ':', 2)::int;
  v_carga := v_sai - v_ent - p_intervalo1 - p_intervalo2;
  if v_carga < 60 or v_carga > 720 then raise exception 'JORNADA_INVALIDA' using errcode = 'P0001'; end if;
  insert into esc_ponto_modelos_jornada (nome, entrada, saida, intervalo_min, intervalo2_min, carga_min, criado_em, criado_por)
  values (v_nome, p_entrada, p_saida, p_intervalo1, p_intervalo2, v_carga, now(), ses.o_nome)
  on conflict (nome) do update set entrada = excluded.entrada, saida = excluded.saida,
    intervalo_min = excluded.intervalo_min, intervalo2_min = excluded.intervalo2_min, carga_min = excluded.carga_min,
    criado_em = excluded.criado_em, criado_por = excluded.criado_por;
  perform ponto__auditar(ses.o_nome, 'modelo_jornada_salvo', v_nome,
    jsonb_build_object('entrada', p_entrada, 'saida', p_saida, 'intervalo', p_intervalo1, 'intervalo2', p_intervalo2, 'carga', v_carga));
end $f$;

create or replace function public.ponto_excluir_modelo_jornada(p_token text, p_id bigint)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_nome text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select nome into v_nome from esc_ponto_modelos_jornada where id = p_id;
  if v_nome is null then raise exception 'MODELO_INEXISTENTE' using errcode = 'P0001'; end if;
  delete from esc_ponto_modelos_jornada where id = p_id;
  perform ponto__auditar(ses.o_nome, 'modelo_jornada_excluido', v_nome, jsonb_build_object('id', p_id));
end $f$;

revoke all on function public.ponto_listar_modelos_jornada(text) from public;
revoke all on function public.ponto_salvar_modelo_jornada(text, text, text, text, int, int) from public;
revoke all on function public.ponto_excluir_modelo_jornada(text, bigint) from public;
grant execute on function public.ponto_listar_modelos_jornada(text) to anon, authenticated;
grant execute on function public.ponto_salvar_modelo_jornada(text, text, text, text, int, int) to anon, authenticated;
grant execute on function public.ponto_excluir_modelo_jornada(text, bigint) to anon, authenticated;
