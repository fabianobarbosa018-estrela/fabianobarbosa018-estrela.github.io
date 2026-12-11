-- PONTO v5 (PREPARADO, NÃO APLICADO EM PRODUÇÃO): PIN novo de 4 dígitos.
-- Só aplicar junto com a redefinição dos PINs de todos os funcionários (os PINs antigos de 5 a 8 dígitos
-- deixam de funcionar no tablet). ponto_identificar e ponto_registrar continuam aceitando 4 a 8 dígitos
-- durante a transição.
create or replace function public.ponto_definir_pin(p_token text, p_funcionario text, p_pin text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then raise exception 'PIN_INVALIDO_DEF' using errcode = 'P0001'; end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    raise exception 'FUNCIONARIO_INVALIDO' using errcode = 'P0001';
  end if;
  if exists (select 1 from esc_ponto_pins p where p.funcionario_id <> p_funcionario and crypt(p_pin, p.hash) = p.hash) then
    raise exception 'PIN_EM_USO' using errcode = 'P0001';
  end if;
  insert into esc_ponto_pins (funcionario_id, hash, tentativas, bloqueado_ate, atualizado_em, atualizado_por)
  values (p_funcionario, crypt(p_pin, gen_salt('bf')), 0, null, now(), ses.o_nome)
  on conflict (funcionario_id) do update set hash = excluded.hash, tentativas = 0, bloqueado_ate = null,
    atualizado_em = now(), atualizado_por = excluded.atualizado_por;
end $f$;
