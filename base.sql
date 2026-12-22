-- Control de surtidas de combustible.
-- Se ejecuta una sola vez en el SQL Editor de un proyecto nuevo y vacío.

-- Personas habilitadas: tener cuenta no alcanza para ver datos.
create table public.usuarios (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  creado_en timestamptz not null default now()
);

create table public.surtidas (
  id             bigint generated always as identity primary key,
  es_inicial     boolean not null default false,  -- punto de partida de cada camión (carga manual)
  estacion       text,
  rut_estacion   text,
  factura        text,
  fecha          date not null,
  matricula      text not null,
  km             integer not null,
  litros         numeric(9,3),
  chofer         text,
  creado_en      timestamptz,
  creado_por     uuid references auth.users (id) on delete set null,
  actualizado_en timestamptz,

  -- Un check que da NULL se considera cumplido: los obligatorios van aparte.
  constraint surtidas_km_positivo       check (km > 0),
  constraint surtidas_litros_positivos  check (litros > 0),
  constraint surtidas_matricula_formato check (matricula ~ '^[A-Z0-9]+$'),
  constraint surtidas_rut_formato       check (rut_estacion ~ '^[0-9]{12}$'),
  constraint surtidas_datos_obligatorios check (
    es_inicial
    or (estacion is not null and factura is not null and litros is not null)
  ),
  -- Exigen al menos un carácter que no sea espacio en blanco.
  constraint surtidas_estacion_no_vacia check (estacion ~ '\S'),
  constraint surtidas_factura_no_vacia  check (factura ~ '\S'),
  constraint surtidas_chofer_no_vacio   check (chofer ~ '\S')
);

-- Evita cargar dos veces la misma factura.
create unique index surtidas_rut_factura_uniq
  on public.surtidas (rut_estacion, factura)
  where rut_estacion is not null;

create unique index surtidas_estacion_factura_uniq
  on public.surtidas (lower(btrim(estacion)), factura);

-- Una sola fila inicial por camión.
create unique index surtidas_inicial_por_matricula_uniq
  on public.surtidas (matricula)
  where es_inicial;

-- Auditoría fijada por el servidor.
create function public.surtidas_auditoria()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.creado_en  := now();
    new.creado_por := auth.uid();
  else
    new.creado_en := old.creado_en;
    -- Solo se acepta null cuando viene del "on delete set null" (se borró el usuario):
    -- ese update corre dentro del trigger de la clave foránea (profundidad > 1).
    -- Un update directo del cliente tiene profundidad 1 y conserva el autor.
    if new.creado_por is not null or pg_trigger_depth() < 2 then
      new.creado_por := old.creado_por;
    end if;
  end if;
  new.actualizado_en := now();
  return new;
end;
$$;

revoke execute on function public.surtidas_auditoria() from public, anon, authenticated;

create trigger surtidas_auditoria
  before insert or update on public.surtidas
  for each row execute function public.surtidas_auditoria();

-- Kilómetros y rendimiento (km por litro) respecto de la surtida anterior del camión.
-- Un km_recorridos negativo se muestra tal cual: indica un dato mal cargado.
create view public.rendimientos
with (security_invoker = true)
as
select
  t.*,
  case when t.km_recorridos > 0
       then round(t.km_recorridos / t.litros, 2)
  end as rendimiento
from (
  select
    s.*,
    case when not s.es_inicial
         then s.km - lag(s.km) over (partition by s.matricula order by s.fecha, s.km, s.id)
    end as km_recorridos
  from public.surtidas s
) t;

-- Seguridad
alter table public.usuarios enable row level security;
alter table public.surtidas enable row level security;

create policy usuarios_leer_propia
  on public.usuarios
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy surtidas_leer
  on public.surtidas
  for select
  to authenticated
  using (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

create policy surtidas_insertar
  on public.surtidas
  for insert
  to authenticated
  with check (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

create policy surtidas_modificar
  on public.surtidas
  for update
  to authenticated
  using (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())))
  with check (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

create policy surtidas_borrar
  on public.surtidas
  for delete
  to authenticated
  using (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

-- Permisos: se quita todo y se otorga solo lo mínimo.
revoke all on public.usuarios, public.surtidas, public.rendimientos from anon, authenticated;
revoke all on sequence public.surtidas_id_seq from anon, authenticated;

grant select on public.usuarios to authenticated;
grant select on public.rendimientos to authenticated;
grant select, insert, update, delete on public.surtidas to authenticated;

-- Para habilitar a una persona (después de que tenga cuenta):
-- insert into public.usuarios (user_id) select id from auth.users where email = 'persona@ejemplo.com';

-- Copia de las surtidas en Google Sheets.
-- La base envía la planilla completa; Google no recibe ninguna clave de Supabase.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- No manda los valores calculados: la hoja los calcula con fórmulas.
create function private.enviar_planilla()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url   text;
  v_token text;
  v_filas jsonb;
begin
  select decrypted_secret into v_url   from vault.decrypted_secrets where name = 'planilla_url';
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'planilla_token';
  if v_url is null or v_token is null then
    return;
  end if;

  -- De a un envío por vez, hasta el commit: si dos personas guardan a la vez,
  -- el segundo envío ya incluye lo del primero.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.enviar_planilla'));

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id',         s.id,
        'es_inicial', s.es_inicial,
        'fecha',      to_char(s.fecha, 'YYYY-MM-DD'),
        'matricula',  s.matricula,
        'chofer',     s.chofer,
        'estacion',   s.estacion,
        'factura',    s.factura,
        'km',         s.km,
        'litros',     s.litros
      )
      order by s.matricula, s.fecha, s.km, s.id
    ),
    '[]'::jsonb
  )
  into v_filas
  from public.surtidas s;

  perform net.http_post(
    url := v_url,
    body := jsonb_build_object(
      'token', v_token,
      'generado', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
      'filas', v_filas
    ),
    timeout_milliseconds := 30000
  );
end;
$$;

-- security definer: quien guarda (authenticated) no tiene acceso a private.
create function private.surtidas_planilla()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform private.enviar_planilla();
  exception when query_canceled or others then
    -- Si el envío falla, la surtida se guarda igual; el cron reintenta.
    raise warning 'No se pudo enviar la planilla (%)', sqlstate;
  end;
  return null;
end;
$$;

revoke execute on function private.enviar_planilla() from public, anon, authenticated;
revoke execute on function private.surtidas_planilla() from public, anon, authenticated;

create trigger surtidas_planilla
  after insert or update or delete on public.surtidas
  for each statement execute function private.surtidas_planilla();

-- Reenvío cada hora, por si Google falló.
select cron.schedule('planilla-cada-hora', '0 * * * *', 'select private.enviar_planilla()');

-- Token que identifica a esta base ante la planilla. Se genera acá y nadie necesita verlo.
select vault.create_secret(
  gen_random_uuid()::text || gen_random_uuid()::text, 'planilla_token'
) is not null as token_creado;

-- Ejecutar aparte, al publicar el script (ver README.md):
-- select vault.create_secret('<URL de la aplicación web>', 'planilla_url');
-- select private.enviar_planilla();

-- Corrección hecha a mano en la planilla. p_cambios trae solo los campos editados.
-- La llama Apps Script con la clave pública: lo que autentica es el token.
create function public.corregir_desde_planilla(p_token text, p_id bigint, p_cambios jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token     text;
  v_error     text;
  v_regla     text;
  v_fecha     date;
  v_matricula text;
  v_chofer    text;
  v_estacion  text;
  v_factura   text;
  v_km        numeric;
  v_litros    numeric;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'planilla_token';
  if p_token is null or v_token is null or p_token <> v_token then
    return jsonb_build_object('ok', false, 'error', 'No autorizado.');
  end if;

  begin
    -- Sin cambios o sin carga: solo se pide que la planilla se vuelva a enviar.
    if p_id is not null and p_cambios is not null and p_cambios <> '{}'::jsonb then
      if jsonb_typeof(p_cambios) <> 'object' or exists (
        select 1 from jsonb_object_keys(p_cambios) as c(clave)
        where c.clave not in ('fecha', 'matricula', 'chofer', 'estacion', 'factura', 'km', 'litros')
      ) then
        raise exception 'Ese dato no se puede cambiar.';
      end if;

      if p_cambios ? 'fecha' then
        if coalesce(p_cambios->>'fecha', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'La fecha no es válida.';
        end if;
        v_fecha := (p_cambios->>'fecha')::date;
        if v_fecha < date '2000-01-01'
           or v_fecha > (now() at time zone 'America/Montevideo')::date then
          raise exception 'La fecha no puede ser futura ni anterior al 2000.';
        end if;
      end if;

      if p_cambios ? 'matricula' then
        v_matricula := upper(regexp_replace(coalesce(p_cambios->>'matricula', ''), '[\s-]', '', 'g'));
        if v_matricula !~ '^[A-Z0-9]+$' then
          raise exception 'Matrícula: usá solo letras y números.';
        end if;
      end if;

      v_chofer   := nullif(regexp_replace(p_cambios->>'chofer',   '^\s+|\s+$', '', 'g'), '');
      v_estacion := nullif(regexp_replace(p_cambios->>'estacion', '^\s+|\s+$', '', 'g'), '');
      v_factura  := nullif(regexp_replace(p_cambios->>'factura',  '^\s+|\s+$', '', 'g'), '');

      if p_cambios ? 'km' then
        v_km := (p_cambios->>'km')::numeric;
        if v_km is null or v_km <= 0 or v_km > 2147483647 or v_km <> trunc(v_km) then
          raise exception 'Km: un número entero mayor que 0.';
        end if;
      end if;

      if p_cambios ? 'litros' then
        v_litros := nullif(btrim(p_cambios->>'litros'), '')::numeric;
        if v_litros <= 0 or v_litros >= 1000000 then
          raise exception 'Litros: un número mayor que 0.';
        end if;
      end if;

      -- El trigger surtidas_planilla reenvía la planilla.
      update public.surtidas set
        fecha        = case when p_cambios ? 'fecha'     then v_fecha       else fecha     end,
        matricula    = case when p_cambios ? 'matricula' then v_matricula   else matricula end,
        chofer       = case when p_cambios ? 'chofer'    then v_chofer      else chofer    end,
        estacion     = case when p_cambios ? 'estacion'  then v_estacion    else estacion  end,
        factura      = case when p_cambios ? 'factura'   then v_factura     else factura   end,
        km           = case when p_cambios ? 'km'        then v_km::integer else km        end,
        litros       = case when p_cambios ? 'litros'    then v_litros      else litros    end,
        -- Si cambia la estación, el RUT ya no corresponde.
        rut_estacion = case when p_cambios ? 'estacion' and v_estacion is distinct from estacion
                            then null else rut_estacion end
      where id = p_id;

      if not found then
        raise exception 'Esa carga ya no existe.';
      end if;
      return jsonb_build_object('ok', true);
    end if;

    if p_id is null and p_cambios is not null and p_cambios <> '{}'::jsonb then
      raise exception 'Las cargas nuevas se agregan desde la app.';
    end if;
  exception
    when raise_exception then
      v_error := sqlerrm;
    when unique_violation then
      get stacked diagnostics v_regla = constraint_name;
      v_error := case when v_regla = 'surtidas_inicial_por_matricula_uniq'
                      then 'Ese camión ya tiene su primera carga.'
                      else 'Esa factura ya está cargada.' end;
    when check_violation or not_null_violation then
      v_error := 'Falta un dato obligatorio o el valor no es válido.';
    when others then
      v_error := 'No se pudo guardar. Revisá el valor.';
  end;

  -- No se guardó nada: se reenvía para que la planilla vuelva a lo que dice la base.
  begin
    perform private.enviar_planilla();
  exception when others then
    raise warning 'No se pudo enviar la planilla (%)', sqlstate;
  end;

  if v_error is null then
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'error', v_error);
end;
$$;

revoke execute on function public.corregir_desde_planilla(text, bigint, jsonb) from public, authenticated;
grant execute on function public.corregir_desde_planilla(text, bigint, jsonb) to anon;

-- Ajustes de la app (una sola fila): el enlace a la planilla solo lo ven las personas habilitadas.
create table public.ajustes (
  id              boolean primary key default true check (id),
  planilla_enlace text check (planilla_enlace like 'https://docs.google.com/spreadsheets/%')
);

alter table public.ajustes enable row level security;

create policy ajustes_leer
  on public.ajustes
  for select
  to authenticated
  using (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

revoke all on public.ajustes from anon, authenticated;
grant select on public.ajustes to authenticated;

-- Ejecutar aparte, con el enlace real (no se guarda en el repositorio):
-- insert into public.ajustes (planilla_enlace)
--   values ('https://docs.google.com/spreadsheets/d/<ID de la planilla>/edit')
--   on conflict (id) do update set planilla_enlace = excluded.planilla_enlace;
