-- PONTO v15: PIN automático, PIN guardado de forma protegida (criptografado) e auditoria de crachás.
-- - Chave de criptografia guardada no cofre do Supabase (vault), nunca no código.
-- - O PIN continua guardado como hash para conferência na tela de bater ponto; a cópia criptografada
--   permite ao administrador ver e reimprimir o crachá.
-- - PIN único entre os funcionários e sem combinações fracas (repetidos, sequências, anos, datas).
-- - Todas as ações ficam em esc_ponto_auditoria (quem fez, quando, sobre qual funcionário).

alter table esc_ponto_pins add column if not exists pin_cifrado bytea;

-- chave de criptografia no cofre (criada uma única vez)
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'ponto_pin_chave') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'ponto_pin_chave', 'Chave para cifrar os PIN do ponto');
  end if;
end $$;

create or replace function public.ponto__chave_pin()
returns text language sql stable security definer set search_path to 'public', 'vault' as $f$
  select decrypted_secret from vault.decrypted_secrets where name = 'ponto_pin_chave' limit 1
$f$;
revoke all on function public.ponto__chave_pin() from public, anon, authenticated;

-- PIN fraco: repetido, sequência, ano (1900-2099) ou dia/mês válido (DDMM)
create or replace function public.ponto__pin_fraco(p text)
returns boolean language sql immutable as $f$
  select p ~ '^[0-9]{4}$' and (
       p ~ '^(\d)\1{3}$'
    or p in ('0123','1234','2345','3456','4567','5678','6789','3210','4321','5432','6543','7654','8765','9876','1212','2121','1122','1020','2010','1357','2468','0147','1470','7410')
    or p ~ '^(19|20)\d\d$'
    or (substr(p,1,2)::int between 1 and 31 and substr(p,3,2)::int between 1 and 12)
  )
$f$;

-- sorteia um PIN que não é fraco e não está em uso por ninguém
create or replace function public.ponto__novo_pin()
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare t int := 0; c text;
begin
  loop
    t := t + 1;
    if t > 2000 then raise exception 'PIN_INDISPONIVEL' using errcode = 'P0001'; end if;
    c := lpad((floor(random() * 10000))::int::text, 4, '0');
    if public.ponto__pin_fraco(c) then continue; end if;
    if exists (select 1 from esc_ponto_pins p where p.hash is not null and crypt(c, p.hash) = p.hash) then continue; end if;
    return c;
  end loop;
end $f$;
revoke all on function public.ponto__novo_pin() from public, anon, authenticated;

-- grava o PIN (hash para conferência + cópia cifrada para o administrador)
create or replace function public.ponto__guardar_pin(p_fid text, p_pin text, p_quem text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
begin
  insert into esc_ponto_pins (funcionario_id, hash, pin_cifrado, tentativas, bloqueado_ate, atualizado_em, atualizado_por)
  values (p_fid, crypt(p_pin, gen_salt('bf')), pgp_sym_encrypt(p_pin, public.ponto__chave_pin()), 0, null, now(), p_quem)
  on conflict (funcionario_id) do update set hash = excluded.hash, pin_cifrado = excluded.pin_cifrado,
    tentativas = 0, bloqueado_ate = null, atualizado_em = now(), atualizado_por = excluded.atualizado_por;
end $f$;
revoke all on function public.ponto__guardar_pin(text, text, text) from public, anon, authenticated;

-- Definir PIN manualmente (mantido). Agora também guarda a cópia cifrada.
create or replace function public.ponto_definir_pin(p_token text, p_funcionario text, p_pin text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise exception 'PIN_INVALIDO_DEF' using errcode = 'P0001'; end if;
  if public.ponto__pin_fraco(p_pin) then raise exception 'PIN_FRACO' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  if exists (select 1 from esc_ponto_pins p where p.funcionario_id <> p_funcionario and crypt(p_pin, p.hash) = p.hash) then
    raise exception 'PIN_EM_USO' using errcode = 'P0001';
  end if;
  perform public.ponto__guardar_pin(p_funcionario, p_pin, ses.o_nome);
  perform public.ponto__auditar(ses.o_nome, 'definir_pin', p_funcionario, jsonb_build_object('quem', ses.o_nome));
end $f$;

-- Gera PIN para todos os ativos que ainda não têm PIN (não mexe em quem já tem)
create or replace function public.ponto_gerar_pins(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; f record; novo text; out jsonb := '[]'::jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  for f in select d.id, d.dados->>'nome' as nome from esc_docs d
           where d.colecao = 'funcionarios' and not d.apagado and (d.dados->>'ativo') is distinct from 'false'
             and not exists (select 1 from esc_ponto_pins p where p.funcionario_id = d.id and p.hash is not null)
           order by d.dados->>'nome'
  loop
    novo := public.ponto__novo_pin();
    perform public.ponto__guardar_pin(f.id, novo, ses.o_nome);
    perform public.ponto__auditar(ses.o_nome, 'gerar_pin', f.id, jsonb_build_object('quem', ses.o_nome, 'quando', now()));
    out := out || jsonb_build_array(jsonb_build_object('id', f.id, 'nome', f.nome, 'pin', novo));
  end loop;
  return out;
end $f$;

-- Gera um PIN novo para um funcionário (o crachá anterior deixa de valer)
create or replace function public.ponto_gerar_pin_novo(p_token text, p_funcionario text)
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; novo text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  novo := public.ponto__novo_pin();
  perform public.ponto__guardar_pin(p_funcionario, novo, ses.o_nome);
  perform public.ponto__auditar(ses.o_nome, 'redefinir_pin', p_funcionario, jsonb_build_object('quem', ses.o_nome, 'quando', now()));
  return novo;
end $f$;

-- O administrador vê o PIN atual (fica registrado na auditoria)
create or replace function public.ponto_ver_pin(p_token text, p_funcionario text)
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select pgp_sym_decrypt(p.pin_cifrado, public.ponto__chave_pin()) into v from esc_ponto_pins p where p.funcionario_id = p_funcionario;
  if v is null then raise exception 'SEM_PIN' using errcode = 'P0001'; end if;
  perform public.ponto__auditar(ses.o_nome, 'ver_pin', p_funcionario, jsonb_build_object('quem', ses.o_nome, 'quando', now()));
  return v;
end $f$;

-- Registra a impressão do crachá (data, hora e quem imprimiu)
create or replace function public.ponto_registrar_cracha(p_token text, p_funcionario text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  perform public.ponto__auditar(ses.o_nome, 'imprimir_cracha', p_funcionario, jsonb_build_object('quem', ses.o_nome, 'quando', now()));
end $f$;

-- Confirmação de entrega do crachá/PIN
create or replace function public.ponto_confirmar_entrega(p_token text, p_funcionario text, p_obs text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  perform public.ponto__auditar(ses.o_nome, 'entrega_pin', p_funcionario,
    jsonb_build_object('quem_entregou', ses.o_nome, 'quando', now(), 'confirmado_pelo_funcionario', true, 'obs', left(coalesce(p_obs, ''), 200)));
end $f$;

revoke all on function public.ponto_gerar_pins(text) from public;
revoke all on function public.ponto_gerar_pin_novo(text, text) from public;
revoke all on function public.ponto_ver_pin(text, text) from public;
revoke all on function public.ponto_registrar_cracha(text, text) from public;
revoke all on function public.ponto_confirmar_entrega(text, text, text) from public;
grant execute on function public.ponto_gerar_pins(text) to anon, authenticated;
grant execute on function public.ponto_gerar_pin_novo(text, text) to anon, authenticated;
grant execute on function public.ponto_ver_pin(text, text) to anon, authenticated;
grant execute on function public.ponto_registrar_cracha(text, text) to anon, authenticated;
grant execute on function public.ponto_confirmar_entrega(text, text, text) to anon, authenticated;
