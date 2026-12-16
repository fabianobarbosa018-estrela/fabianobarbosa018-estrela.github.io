-- Ponto v18: aniversariantes do mês na tela de bater ponto.
-- Lê a data de nascimento do cadastro de funcionários (campo 'nascimento', AAAA-MM-DD) e devolve
-- só o primeiro nome e o dia dos ativos que fazem aniversário no mês atual (fuso de Recife).
-- Não devolve ano, idade, documento nem qualquer outro dado.

create or replace function public.ponto_aniversariantes_mes()
returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_agg(
    jsonb_build_object('nome', split_part(d.dados->>'nome', ' ', 1), 'dia', substring(d.dados->>'nascimento' from 9 for 2)::int)
    order by substring(d.dados->>'nascimento' from 9 for 2)), '[]'::jsonb)
  from public.esc_docs d
  where d.colecao = 'funcionarios'
    and coalesce(d.dados->>'ativo', 'true') <> 'false'
    and (d.dados->>'nascimento') ~ '^\d{4}-\d{2}-\d{2}$'
    and substring(d.dados->>'nascimento' from 6 for 2) = to_char(now() at time zone 'America/Recife', 'MM')
$f$;

revoke all on function public.ponto_aniversariantes_mes() from public;
grant execute on function public.ponto_aniversariantes_mes() to anon, authenticated;
