# Nafta Control

Página web para registrar las cargas de combustible de los camiones de Transportes Redomon. Se suelta la factura en PDF, se completa lo que falte y se guarda. Calcula los km recorridos y los km por litro, y mantiene al día una planilla de Google Sheets.

**App:** https://redomonapps.github.io/nafta-control/

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html`, `estilos.css`, `logo.png` | La página |
| `app.js` | Lo que hace la pantalla |
| `datos.js` | Lee la factura, guarda en la base y calcula |
| `base.sql` | Tablas y permisos de Supabase |
| `planilla.gs` | Script de la planilla de Google |
| `vendor/` | pdf.js y supabase-js |

GitHub Pages publica la rama `main`. El archivo vacío `.nojekyll` hace falta para que incluya `vendor/`.

## Cálculo

```
km recorridos = km de esta carga - km de la carga anterior del mismo camión
km por litro  = km recorridos / litros de esta carga
```

Supone que se llena el tanque en cada carga y que no falta ninguna factura. La primera carga de cada camión se ingresa a mano como punto de partida.

## Planilla

- En la hoja `Cargas` se puede corregir un dato: se guarda también en la app.
- Las cargas se agregan y se borran solo desde la app.
- Se puede filtrar, pero no ordenar: las fórmulas miran la fila de arriba.
- La planilla consulta a la base seis veces por día, para que Supabase no pause el proyecto gratis por falta de uso. Ayuda, pero no es una garantía.
- Quien pueda editar la planilla puede cambiar los datos: compartirla solo con gente de confianza.

## Seguridad

Solo entran los usuarios habilitados y los permisos los controla la base. La clave que figura en `datos.js` es pública por diseño. Las claves secretas, las facturas y los datos reales no van en este repositorio.

## Agregar un usuario

En Supabase, `Authentication > Users`, crear el usuario con contraseña y `Auto Confirm User`. El mail es el user en minúsculas más `@redomon.invalid` (dirección interna, no recibe correo). Después, en el SQL Editor:

```sql
insert into public.usuarios (user_id)
select id from auth.users where email = 'ana@redomon.invalid';
```

## Instalar desde cero

1. Ejecutar `base.sql` en el SQL Editor de Supabase y poner la dirección y la clave pública del proyecto en `datos.js`, en `planilla.gs` y en la línea `Content-Security-Policy` de `index.html`.
2. En una planilla nueva, `Extensiones > Apps Script`: pegar `planilla.gs` y el `appsscript.json` que está al final de ese archivo. Ejecutar `preparar` y aceptar los permisos.
3. `Implementar > Nueva implementación > Aplicación web`, ejecutar como **Yo**, acceso **Cualquier persona**. No compartir la dirección que da.
4. En el SQL Editor, con los datos reales:

```sql
select vault.create_secret('<dirección de la aplicación web>', 'planilla_url');
select private.enviar_planilla();
insert into public.ajustes (planilla_enlace) values ('<enlace de la planilla>');
```

Si cambia el script: pegarlo, ejecutar `preparar` y publicar una **nueva versión** desde `Administrar implementaciones`, así la dirección no cambia.
