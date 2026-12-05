-- FECHAMENTO MENSAL: meses encerrados não recebem lançamento nem alteração (serviços, VT e escalas).
-- Só o administrador reabre (gravando status 'aberto' na coleção 'competencias'); quem não é admin não grava 'competencias'.
-- A função esc_salvar publicada é alterada apenas com este trecho, inserido logo após a linha "v_mod := esc__modulo(...)".
-- Para desfazer: rodar de novo sql/permissoes_granulares.sql (função esc_salvar original).

do $do$
declare d text; ancora text := E'  v_mod := esc__modulo(p_colecao, p_id, coalesce(p_dados, v_old));\n'; bloco text;
begin
  bloco := $b$
  -- Fechamento mensal: competência encerrada não recebe lançamento (nem do administrador; só reabrindo)
  if p_colecao = 'competencias' and ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001', hint = 'competencias.admin'; end if;
  if (p_colecao in ('servicos', 'vt') and p_id ~ '^\d{4}-\d{2}') or (p_colecao = 'escalas' and p_id ~ '^\d{4}-\d{2}-\d{2}$') then
    if exists (select 1 from esc_docs c where c.colecao = 'competencias' and c.id = left(p_id, 7) and not c.apagado and c.dados ->> 'status' = 'encerrado') then
      raise exception 'MES_ENCERRADO: %', left(p_id, 7) using errcode = 'P0001';
    end if;
  end if;
$b$;
  d := pg_get_functiondef('esc_salvar'::regproc);
  if position(ancora in d) = 0 then raise exception 'ANCORA_NAO_ENCONTRADA'; end if;
  if position('MES_ENCERRADO' in d) > 0 then raise exception 'JA_APLICADO'; end if;
  d := replace(d, ancora, ancora || bloco);
  execute d;
end
$do$;

-- Coleção nova do fechamento: 'competencias' (um documento por mês: status, foto e histórico).
-- Só acrescenta um nome à lista aceita por esc_docs; não altera nenhum dado.
do $do$
declare n text;
begin
  select conname into n from pg_constraint where conrelid = 'esc_docs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%orcCatalogo%' and pg_get_constraintdef(oid) not like '%competencias%' limit 1;
  if n is not null then
    execute format('alter table esc_docs drop constraint %I', n);
    execute format('alter table esc_docs add constraint %I check (colecao = any (array[''setores'',''funcionarios'',''escalas'',''auditoria'',''config'',''vt'',''envios'',''prestadores'',''servicos'',''orcamentos'',''orcCatalogo'',''rh'',''rh_docs'',''despesas'',''avaliacoes'',''destaques'',''ordens'',''competencias'']::text[]))', n);
  end if;
end
$do$;

-- PAGAMENTOS AVULSOS: coleção 'avulsos' (pessoas sem cadastro). Só o administrador grava (esc_salvar já recusa os demais).
-- 1) aceita o nome 'avulsos' na tabela esc_docs; 2) mês encerrado também não recebe avulso (pela competência antiga ou nova).
do $do$
declare n text; d text; ancora text := E'  -- Fechamento mensal: competência encerrada não recebe lançamento';
begin
  select conname into n from pg_constraint where conrelid = 'esc_docs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%competencias%' and pg_get_constraintdef(oid) not like '%avulsos%' limit 1;
  if n is not null then
    execute format('alter table esc_docs drop constraint %I', n);
    execute format('alter table esc_docs add constraint %I check (colecao = any (array[''setores'',''funcionarios'',''escalas'',''auditoria'',''config'',''vt'',''envios'',''prestadores'',''servicos'',''orcamentos'',''orcCatalogo'',''rh'',''rh_docs'',''despesas'',''avaliacoes'',''destaques'',''ordens'',''competencias'',''avulsos'']::text[]))', n);
  end if;
  d := pg_get_functiondef('esc_salvar'::regproc);
  if position('avulsos' in d) = 0 then
    d := replace(d, ancora, E'  if p_colecao = ''avulsos'' and exists (select 1 from esc_docs c where c.colecao = ''competencias'' and not c.apagado and c.dados ->> ''status'' = ''encerrado'' and c.id in (coalesce(p_dados ->> ''comp'', ''''), coalesce(v_old ->> ''comp'', ''''))) then raise exception ''MES_ENCERRADO'' using errcode = ''P0001''; end if;\n' || ancora);
    execute d;
  end if;
end
$do$;
