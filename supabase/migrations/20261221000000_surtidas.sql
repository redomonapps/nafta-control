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
