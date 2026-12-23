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
| `mail.sql` | Bandeja de facturas que llegan por mail |
| `mail.gs` | Script que lee el Gmail de la app |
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

## Facturas por mail

```
estación → mail de la empresa → reenvío automático → Gmail de la app → bandeja → revisar y guardar
```

- El mail de la empresa no se conecta a la app: solo reenvía las facturas.
- El script mira el Gmail de la app cada 15 minutos, con permiso de solo lectura, y toma los PDF de los remitentes habilitados.
- La app avisa que llegaron y se revisan antes de guardar. Las que se saltean quedan pendientes; las que se guardan o descartan no vuelven a aparecer.
- El PDF se borra de la base al guardar o descartar. El mail queda en Gmail.
- Si el script falla, Google avisa por mail y se reintenta solo durante 30 días.

### Instalar

1. **Base.** En el SQL Editor de Supabase, ejecutar `mail.sql`. Después, aparte, ejecutar esta línea y copiar el resultado, que es el token. No compartirlo:

```sql
select decrypted_secret from vault.decrypted_secrets where name = 'mail_token';
```

2. **Script.** Con la cuenta de Gmail de la app, crear un proyecto nuevo en [script.google.com](https://script.google.com) (no dentro de la planilla) y pegar `mail.gs`. En `Configuración del proyecto`, activar `Mostrar el archivo de manifiesto "appsscript.json"` y reemplazar ese archivo por el que está al final de `mail.gs`.
3. **Propiedades.** En `Configuración del proyecto > Propiedades del script`, agregar:
   - `TOKEN`: el del paso 1.
   - `REMITENTES`: las direcciones de las estaciones, separadas por coma. Sirve también un dominio entero: `facturas@ejemplo.com, @estacion.com.uy`. Para poder reenviar una factura a mano, agregar la dirección de quien la reenvía.
4. **Permisos.** Ejecutar `preparar` y aceptar. Si Google dice que la app no está verificada, es porque el script es propio: `Configuración avanzada > Ir a…`.
5. **Reenvío.** En el Gmail de la empresa, `Configuración > Reenvío y correo POP/IMAP > Agregar una dirección de reenvío`, con el Gmail de la app, y confirmar con el código que le llega. Después, crear un filtro con las direcciones de las estaciones y `Contiene archivos adjuntos`, y elegir `Reenviar a`. No activar el reenvío de todo el correo.
6. **Spam.** En el Gmail de la app, crear un filtro con esas mismas direcciones y elegir `No enviar nunca a Spam`: el script no mira esa carpeta.

Para agregar una estación hay que sumarla en `REMITENTES` y en los dos filtros. Si cambia el script, pegarlo y ejecutar `preparar`.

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

Para recibir facturas por mail, seguir con [Facturas por mail](#facturas-por-mail).

Si cambia el script de la planilla: pegarlo, ejecutar `preparar` y publicar una **nueva versión** desde `Administrar implementaciones`, así la dirección no cambia.
