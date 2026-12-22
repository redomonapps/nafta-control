-- Copia de las surtidas en Google Sheets.
-- Se pega una sola vez en el SQL Editor, después de 20261221000000_surtidas.sql.
-- La base envía la planilla completa; Google no recibe ninguna clave de Supabase.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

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
        'fecha',        to_char(r.fecha, 'YYYY-MM-DD'),
        'matricula',    r.matricula,
        'chofer',       r.chofer,
        'estacion',     r.estacion,
        'factura',      r.factura,
        'km',           r.km,
        'km_anterior',  r.km - r.km_recorridos,
        'km_recorridos', r.km_recorridos,
        'litros',       r.litros,
        'km_por_litro', r.rendimiento,
        'observacion',  case
                          when r.es_inicial then 'Punto de partida'
                          when r.km_recorridos is null then 'Falta carga anterior'
                          when r.km_recorridos <= 0 then 'Revisar km'
                          else ''
                        end
      )
      order by r.matricula, r.fecha, r.km, r.id
    ),
    '[]'::jsonb
  )
  into v_filas
  from public.rendimientos r;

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

-- Ejecutar aparte, al publicar el script (ver planilla/README.md):
-- select vault.create_secret('<URL de la aplicación web>', 'planilla_url');
-- select private.enviar_planilla();
