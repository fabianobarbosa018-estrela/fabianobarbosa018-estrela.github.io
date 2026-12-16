-- Ponto v17: controle de batida por geolocalização.
-- Quando a área estiver ATIVA, a batida guarda a posição e a situação (dentro / fora / sem localização)
-- numa tabela própria (esc_ponto_geo_marcacoes), uma linha por batida, só inserida.
-- A marcação em esc_ponto_marcacoes NÃO é alterada (ela é imutável por gatilho desde a v3).
-- Nada bloqueia o registro: quem está fora, sem localização ou com sinal suspeito vai para conferência.
-- Enquanto a área estiver DESATIVADA, nenhuma localização é pedida nem guardada.

create table if not exists public.esc_ponto_geo_config (
  id int primary key default 1 check (id = 1),
  ativo boolean not null default false,
  poligono jsonb not null default '[]'::jsonb,
  atualizado_em timestamptz default now(),
  atualizado_por text
);
insert into public.esc_ponto_geo_config (id) values (1) on conflict (id) do nothing;
alter table public.esc_ponto_geo_config enable row level security;
revoke all on public.esc_ponto_geo_config from anon, authenticated;

create table if not exists public.esc_ponto_geo_marcacoes (
  nsr bigint primary key,
  funcionario_id text not null,
  registrado_em timestamptz not null,
  lat double precision,
  lng double precision,
  precisao_m double precision,
  situacao text not null check (situacao in ('dentro', 'fora', 'indisponivel')),
  alertas text[] not null default '{}',
  status text check (status in ('pendente', 'aprovada', 'recusada')),
  obs text,
  revisado_em timestamptz,
  revisado_por text
);
create index if not exists esc_ponto_geo_marc_func on public.esc_ponto_geo_marcacoes (funcionario_id, nsr);
alter table public.esc_ponto_geo_marcacoes enable row level security;
revoke all on public.esc_ponto_geo_marcacoes from anon, authenticated;

create or replace function public.ponto__dentro_poligono(p_lat float8, p_lng float8, p_poly jsonb)
returns boolean language plpgsql immutable set search_path to 'public' as $f$
declare n int; i int; j int; dentro boolean := false; xi float8; yi float8; xj float8; yj float8;
begin
  n := coalesce(jsonb_array_length(p_poly), 0);
  if n < 3 then return false; end if;
  j := n - 1;
  for i in 0..n-1 loop
    yi := (p_poly->i->>0)::float8; xi := (p_poly->i->>1)::float8;
    yj := (p_poly->j->>0)::float8; xj := (p_poly->j->>1)::float8;
    if ((yi > p_lat) <> (yj > p_lat)) and (p_lng < (xj - xi) * (p_lat - yi) / (yj - yi) + xi) then
      dentro := not dentro;
    end if;
    j := i;
  end loop;
  return dentro;
end $f$;

create or replace function public.ponto__distancia_m(a_lat float8, a_lng float8, b_lat float8, b_lng float8)
returns float8 language sql immutable set search_path to 'public' as $f$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(b_lat - a_lat) / 2), 2) +
    cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)))
$f$;

-- Público (tela de bater ponto): só diz se a área está ativa, sem expor o perímetro
create or replace function public.ponto_geo_ativo()
returns boolean language sql security definer set search_path to 'public' as $f$
  select coalesce((select ativo from public.esc_ponto_geo_config where id = 1), false)
$f$;

-- Batida com localização. Chama ponto_registrar (mesmas regras de PIN, duplicidade e bloqueio).
create or replace function public.ponto_registrar_geo(p_pin text, p_rotulo text,
  p_lat float8 default null, p_lng float8 default null, p_precisao float8 default null, p_posicao_em timestamptz default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare cfg record; r jsonb; mrc record; prev record; situ text; alertas text[] := '{}'; sit_status text := null;
  dist float8; horas float8; aviso text; v_nsr bigint; lat_g float8; lng_g float8;
begin
  r := public.ponto_registrar(p_pin, p_rotulo);
  if not coalesce((r->>'ok')::boolean, false) then return r; end if;
  select * into cfg from public.esc_ponto_geo_config where id = 1;
  if not coalesce(cfg.ativo, false) then return r; end if;

  v_nsr := (r->>'nsr')::bigint;
  select * into mrc from public.esc_ponto_marcacoes where nsr = v_nsr;

  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    situ := 'indisponivel'; lat_g := null; lng_g := null;
  else
    lat_g := p_lat; lng_g := p_lng;
    situ := case when public.ponto__dentro_poligono(p_lat, p_lng, cfg.poligono) then 'dentro' else 'fora' end;
    if p_precisao is null or p_precisao > 100 then alertas := array_append(alertas, 'precisao_baixa'); end if;
    if p_precisao is not null and p_precisao <= 0 then alertas := array_append(alertas, 'precisao_zero'); end if;
    if p_posicao_em is not null and abs(extract(epoch from (now() - p_posicao_em))) > 120 then
      alertas := array_append(alertas, 'posicao_antiga');
    end if;
    select g.lat, g.lng, g.registrado_em into prev from public.esc_ponto_geo_marcacoes g
      where g.funcionario_id = mrc.funcionario_id and g.lat is not null and g.nsr < v_nsr
      order by g.nsr desc limit 1;
    if prev.lat is not null then
      dist := public.ponto__distancia_m(prev.lat, prev.lng, p_lat, p_lng);
      horas := greatest(extract(epoch from (mrc.registrado_em - prev.registrado_em)) / 3600.0, 0.0001);
      if dist > 1000 and dist / horas / 1000 > 200 then alertas := array_append(alertas, 'deslocamento_impossivel'); end if;
    end if;
  end if;

  if situ in ('fora', 'indisponivel') or alertas && array['posicao_antiga', 'precisao_zero', 'deslocamento_impossivel']::text[] then
    sit_status := 'pendente';
  end if;

  insert into public.esc_ponto_geo_marcacoes (nsr, funcionario_id, registrado_em, lat, lng, precisao_m, situacao, alertas, status)
  values (v_nsr, mrc.funcionario_id, mrc.registrado_em, lat_g, lng_g, p_precisao, situ, alertas, sit_status);

  aviso := case
    when situ = 'fora' then 'Registrado. Você está fora da área do hotel: a marcação vai para conferência da administração.'
    when situ = 'indisponivel' then 'Registrado sem localização. A administração vai conferir esta marcação.'
    when sit_status = 'pendente' then 'Registrado. A marcação foi enviada para conferência da administração.'
    else null end;
  return r || jsonb_build_object('geo', situ, 'aviso', aviso);
end $f$;

-- Administração: ler e alterar a área (somente administrador)
create or replace function public.ponto_geo_config_obter(p_token text)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; c record;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select * into c from public.esc_ponto_geo_config where id = 1;
  return jsonb_build_object('ativo', c.ativo, 'poligono', c.poligono, 'atualizado_em', c.atualizado_em, 'atualizado_por', c.atualizado_por);
end $f$;

create or replace function public.ponto_geo_config_salvar(p_token text, p_ativo boolean, p_poligono jsonb)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; n int; i int; pt jsonb; antes boolean;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_ativo is null then raise exception 'DADO_INVALIDO' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_poligono) <> 'array' then raise exception 'AREA_INVALIDA' using errcode = 'P0001'; end if;
  n := jsonb_array_length(p_poligono);
  if n < 3 or n > 300 then raise exception 'AREA_INVALIDA' using errcode = 'P0001'; end if;
  for i in 0..n-1 loop
    pt := p_poligono->i;
    if jsonb_typeof(pt) <> 'array' or jsonb_array_length(pt) <> 2
       or (pt->>0)::float8 not between -90 and 90 or (pt->>1)::float8 not between -180 and 180 then
      raise exception 'AREA_INVALIDA' using errcode = 'P0001';
    end if;
  end loop;
  select ativo into antes from public.esc_ponto_geo_config where id = 1;
  update public.esc_ponto_geo_config set ativo = p_ativo, poligono = p_poligono,
    atualizado_em = now(), atualizado_por = ses.o_nome where id = 1;
  perform ponto__auditar(ses.o_nome, 'geo_config_salva', 'area_autorizada',
    jsonb_build_object('ativo', p_ativo, 'ativo_antes', antes, 'vertices', n));
end $f$;

-- Conferência: batidas com localização (fora, sem localização ou sinal suspeito)
create or replace function public.ponto_geo_listar(p_token text, p_limite int default 200, p_somente_pendentes boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v jsonb;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  select coalesce(jsonb_agg(x order by x->>'dia' desc, x->>'hora' desc), '[]'::jsonb) into v from (
    select jsonb_build_object('id', m.id, 'f', m.funcionario_id,
      'nome', coalesce((select d.dados->>'nome' from esc_docs d where d.colecao = 'funcionarios' and d.id = m.funcionario_id), m.funcionario_id),
      'dia', to_char(m.registrado_em at time zone 'America/Recife', 'DD/MM/YYYY'),
      'hora', to_char(m.registrado_em at time zone 'America/Recife', 'HH24:MI'),
      'rotulo', m.rotulo, 'lat', g.lat, 'lng', g.lng, 'precisao', g.precisao_m,
      'situacao', g.situacao, 'alertas', to_jsonb(g.alertas),
      'status', g.status, 'obs', g.obs, 'revisado_por', g.revisado_por, 'revisado_em', g.revisado_em) as x
    from public.esc_ponto_geo_marcacoes g
    join public.esc_ponto_marcacoes m on m.nsr = g.nsr
    where (not coalesce(p_somente_pendentes, false) or g.status = 'pendente')
    order by g.registrado_em desc
    limit greatest(least(coalesce(p_limite, 200), 500), 1)
  ) s;
  return v;
end $f$;

-- Decisão da administração sobre a batida. Só mexe na conferência (tabela de localização); nunca na marcação.
create or replace function public.ponto_geo_revisar(p_token text, p_id bigint, p_decisao text, p_obs text)
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $f$
declare ses record; v_fid text; v_nsr bigint;
begin
  select * into ses from esc__sessao(p_token);
  if ses.o_uid is not null then raise exception 'SEM_PERMISSAO' using errcode = 'P0001'; end if;
  if p_decisao not in ('aprovada', 'recusada') then raise exception 'DECISAO_INVALIDA' using errcode = 'P0001'; end if;
  select m.funcionario_id, m.nsr into v_fid, v_nsr
    from public.esc_ponto_marcacoes m join public.esc_ponto_geo_marcacoes g on g.nsr = m.nsr
    where m.id = p_id;
  if v_nsr is null then raise exception 'MARCACAO_INEXISTENTE' using errcode = 'P0001'; end if;
  update public.esc_ponto_geo_marcacoes set status = p_decisao, obs = nullif(btrim(coalesce(p_obs, '')), ''),
    revisado_em = now(), revisado_por = ses.o_nome where nsr = v_nsr;
  perform ponto__auditar(ses.o_nome, 'geo_revisada', v_fid,
    jsonb_build_object('marcacao', p_id, 'nsr', v_nsr, 'decisao', p_decisao, 'obs', nullif(btrim(coalesce(p_obs, '')), '')));
end $f$;

revoke all on function public.ponto__dentro_poligono(float8, float8, jsonb) from public;
revoke all on function public.ponto__distancia_m(float8, float8, float8, float8) from public;
revoke all on function public.ponto_registrar_geo(text, text, float8, float8, float8, timestamptz) from public;
revoke all on function public.ponto_geo_config_obter(text) from public;
revoke all on function public.ponto_geo_config_salvar(text, boolean, jsonb) from public;
revoke all on function public.ponto_geo_listar(text, int, boolean) from public;
revoke all on function public.ponto_geo_revisar(text, bigint, text, text) from public;
grant execute on function public.ponto_geo_ativo() to anon, authenticated;
grant execute on function public.ponto_registrar_geo(text, text, float8, float8, float8, timestamptz) to anon, authenticated;
grant execute on function public.ponto_geo_config_obter(text) to anon, authenticated;
grant execute on function public.ponto_geo_config_salvar(text, boolean, jsonb) to anon, authenticated;
grant execute on function public.ponto_geo_listar(text, int, boolean) to anon, authenticated;
grant execute on function public.ponto_geo_revisar(text, bigint, text, text) to anon, authenticated;
