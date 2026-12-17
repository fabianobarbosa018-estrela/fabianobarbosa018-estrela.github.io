-- PONTO v20: batida esquecida incluída pelo administrador, e batidas só de Entrada e Saída.
-- · O administrador inclui a entrada ou a saída que faltou, com data, hora e motivo. A marcação entra com
--   origem 'admin' e fica registrada na auditoria. Nenhuma batida existente é alterada ou apagada.
-- · Não se inclui batida em dia futuro nem em mês fechado.
-- · O relógio passa a usar só 'entrada' e 'expediente_saida' (Saída). Os rótulos antigos (café e almoço)
--   continuam aceitos por ponto__tipo_do_rotulo, para o histórico. Idempotente.

alter table public.esc_ponto_marcacoes drop constraint if exists esc_ponto_marc_origem_ck;
alter table public.esc_ponto_marcacoes add constraint esc_ponto_marc_origem_ck
  check (origem in ('batida', 'correcao', 'admin'));

create or replace function public.ponto_incluir_batida(p_token text, p_funcionario text, p_dia date, p_hora time, p_rotulo text, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $function$
declare ses record; tipo text; mid bigint; reg timestamptz; motivo text;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_rotulo is null or p_rotulo not in ('entrada', 'expediente_saida') then
    return jsonb_build_object('ok', false, 'erro', 'ROTULO_INVALIDO');
  end if;
  tipo := ponto__tipo_do_rotulo(p_rotulo);
  motivo := nullif(btrim(coalesce(p_motivo, '')), '');
  if motivo is null then return jsonb_build_object('ok', false, 'erro', 'MOTIVO_OBRIGATORIO'); end if;
  if p_dia is null or p_hora is null then return jsonb_build_object('ok', false, 'erro', 'HORA_INVALIDA'); end if;
  if p_dia > (now() at time zone 'America/Recife')::date then
    return jsonb_build_object('ok', false, 'erro', 'DATA_FUTURA');
  end if;
  if not exists (select 1 from esc_docs where colecao = 'funcionarios' and id = p_funcionario and not apagado) then
    return jsonb_build_object('ok', false, 'erro', 'FUNCIONARIO_INVALIDO');
  end if;
  if ponto__mes_fechado(to_char(p_dia, 'YYYY-MM')) then
    return jsonb_build_object('ok', false, 'erro', 'MES_FECHADO');
  end if;
  reg := (p_dia + p_hora) at time zone 'America/Recife';
  insert into esc_ponto_marcacoes (funcionario_id, tipo, rotulo, registrado_em, dia, origem)
  values (p_funcionario, tipo, p_rotulo, reg, p_dia, 'admin')
  returning id into mid;
  perform ponto__auditar(ses.o_nome, 'batida_incluida', p_funcionario,
    jsonb_build_object('dia', p_dia, 'hora', to_char(p_hora, 'HH24:MI'), 'tipo', tipo, 'motivo', motivo, 'marcacao', mid));
  return jsonb_build_object('ok', true, 'id', mid);
end $function$;
