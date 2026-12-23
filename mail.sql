-- Bandeja de facturas que llegan por mail (ver mail.gs).
-- Se ejecuta una sola vez en el SQL Editor, después de base.sql. Si algo falla, no queda nada a medias.

begin;

create table public.facturas_mail (
  id          bigint generated always as identity primary key,
  nombre      text not null,         -- nombre del archivo
  recibida_en timestamptz not null,  -- fecha del mail
  pdf         text,                  -- en base64
  -- sha256 de los bytes del PDF: el mismo archivo reenviado no vuelve a aparecer.
  huella      text not null unique,
  creado_en   timestamptz not null default now(),
  resuelta_en timestamptz,

  -- Al resolver se borra el PDF y queda solo la huella.
  constraint facturas_mail_pdf_solo_pendiente check ((pdf is null) = (resuelta_en is not null))
);

-- Seguridad
alter table public.facturas_mail enable row level security;

create policy facturas_mail_leer
  on public.facturas_mail
  for select
  to authenticated
  using (exists (select 1 from public.usuarios u where u.user_id = (select auth.uid())));

revoke all on public.facturas_mail from anon, authenticated;
revoke all on sequence public.facturas_mail_id_seq from anon, authenticated;
grant select on public.facturas_mail to authenticated;

-- La llama Apps Script con la clave pública: lo que autentica es el token.
create function public.recibir_factura_mail(p_token text, p_nombre text, p_recibida timestamptz, p_pdf text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token  text;
  v_bytes  bytea;
  v_nombre text;
begin
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'mail_token';
  if p_token is null or v_token is null or p_token <> v_token then
    return jsonb_build_object('ok', false, 'error', 'No autorizado.');
  end if;

  -- descartar: reintentar el mismo archivo no cambiaría el resultado.
  -- 'JVBERi' es '%PDF' en base64.
  if p_pdf is null or left(p_pdf, 6) <> 'JVBERi' then
    return jsonb_build_object('ok', false, 'descartar', true, 'error', 'El archivo no es un PDF.');
  end if;
  if length(p_pdf) > 4000000 then
    return jsonb_build_object('ok', false, 'descartar', true, 'error', 'El PDF es demasiado grande.');
  end if;
  begin
    v_bytes := decode(p_pdf, 'base64');
  exception when others then
    return jsonb_build_object('ok', false, 'descartar', true, 'error', 'El PDF llegó dañado.');
  end;

  v_nombre := regexp_replace(coalesce(p_nombre, ''), '^\s+|\s+$', '', 'g');

  insert into public.facturas_mail (nombre, recibida_en, pdf, huella)
  values (
    coalesce(nullif(left(v_nombre, 200), ''), 'factura.pdf'),
    coalesce(p_recibida, now()),
    p_pdf,
    encode(sha256(v_bytes), 'hex')
  )
  on conflict (huella) do nothing;

  return jsonb_build_object('ok', true, 'nueva', found);
end;
$$;

revoke execute on function public.recibir_factura_mail(text, text, timestamptz, text) from public, authenticated;
grant execute on function public.recibir_factura_mail(text, text, timestamptz, text) to anon;

-- La app la llama al cargar o descartar una factura de la bandeja.
create function public.resolver_factura_mail(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.usuarios u where u.user_id = auth.uid()) then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;

  update public.facturas_mail
  set pdf = null, resuelta_en = now()
  where id = p_id and resuelta_en is null;
end;
$$;

revoke execute on function public.resolver_factura_mail(bigint) from public, anon;
grant execute on function public.resolver_factura_mail(bigint) to authenticated;

-- Token que identifica al script de Gmail ante la base. Se genera acá.
select vault.create_secret(
  gen_random_uuid()::text || gen_random_uuid()::text, 'mail_token'
) is not null as token_creado;

commit;

-- Ejecutar aparte: es lo que se pega en la propiedad TOKEN del script. No se comparte.
-- select decrypted_secret from vault.decrypted_secrets where name = 'mail_token';
