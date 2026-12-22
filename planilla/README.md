# Planilla de Google Sheets

La app guarda en Supabase y Supabase envía una copia completa a la planilla cada vez que se guarda, corrige o borra una surtida. Además la reenvía cada hora. La base es la única fuente de verdad.

## Qué se puede hacer en la hoja `Cargas`

- **Corregir** fecha, matrícula, chofer, estación, factura, kilómetros o litros: se guarda en la base y aparece "Guardado", o el motivo por el que no se pudo (y la celda vuelve a su valor).
- **Km anterior, Km recorridos, Km por litro y Observación** son fórmulas: se recalculan solas.
- **Altas y bajas solo en la app.** Una fila agregada a mano se borra; una borrada a mano vuelve con el siguiente envío.
- **Filtrar sí, ordenar no.** Las fórmulas miran la fila de arriba: si se ordena por otra columna, dan mal hasta el siguiente envío.
- Quien pueda editar la planilla puede modificar la base: compartirla como editor solo con personas habilitadas.
- Los cálculos propios van en **otra hoja**.

## Instalación (una sola vez)

1. **Crear la planilla.** En Google Sheets, con la cuenta que va a ser la dueña, crear una hoja de cálculo en blanco.
2. **Pegar el script.** En la planilla: `Extensiones > Apps Script`. Borrar lo que haya en `Código.gs`, pegar el contenido de `Codigo.gs` y guardar.
3. **Pegar la configuración.** En Apps Script, `Configuración del proyecto` (el engranaje), marcar "Mostrar el archivo de manifiesto appsscript.json". Volver al editor, reemplazar su contenido por el de `appsscript.json` y guardar.
4. **Ejecutar `preparar`.** Elegir la función `preparar` arriba y tocar `Ejecutar`. Aceptar los permisos (incluye conectarse a un servicio externo y crear el disparador que detecta las ediciones). Si Google avisa que la app no está verificada, es porque el script es propio: `Configuración avanzada > Ir al proyecto`.
5. **Publicar.** `Implementar > Nueva implementación`, tipo `Aplicación web`. Ejecutar como: **Yo**. Quién tiene acceso: **Cualquier persona**. Copiar la URL (termina en `/exec`) y no compartirla.
6. **Preparar Supabase.** En el SQL Editor, pegar y ejecutar `supabase/migrations/20261221000100_planilla.sql` (después de la migración de las surtidas) y después `supabase/migrations/20261222000000_planilla_dos_vias.sql`.
7. **Conectar.** En el SQL Editor, enseguida después de publicar:

```sql
select vault.create_secret('<URL de la aplicación web>', 'planilla_url');
select private.enviar_planilla();
```

Ese primer envío deja vinculada la planilla con esta base: después se rechaza cualquier otro origen. Para volver a vincularla, borrar la propiedad `TOKEN` en `Configuración del proyecto` de Apps Script y repetir el envío.

8. **Enlace para la app.** En el SQL Editor, ejecutar el `insert` en `public.ajustes` que está comentado al final de la migración de dos vías, con el enlace de la planilla.

## Probar

Guardar una surtida desde la app y comprobar que aparece en la hoja `Cargas`. Cambiar los litros en la hoja, ver el aviso "Guardado" y el dato nuevo en la app.

## Ver fallos

```sql
select created, status_code, content, error_msg, timed_out
from net._http_response
order by created desc
limit 10;
```

Supabase conserva estas respuestas solo unas horas.

| Lo que se ve | Qué significa |
|---|---|
| `status_code` 302 | Normal: Apps Script responde con una redirección. El envío llegó; para confirmarlo, mirar la planilla. |
| 200 con `{"ok":true}` | Se aplicó. |
| 200 con `{"ok":false}` | La planilla está vinculada a otra base, o falta ejecutar `preparar`. |
| 401, 403 o 404 | URL mal copiada o acceso distinto de "Cualquier persona". |
| `error_msg` o `timed_out` | No hubo respuesta a tiempo. Se reintenta en la próxima hora. |
| Ninguna fila | Falta el secreto `planilla_url` o tiene otro nombre. |

Los errores del script se ven en Apps Script, en `Ejecuciones`.

## Si se cambia el script

1. Pegar `Codigo.gs` y `appsscript.json`, guardar y ejecutar `preparar` (acepta los permisos nuevos).
2. `Implementar > Administrar implementaciones > Editar > Versión: Nueva versión`. Así la URL no cambia. Sin este paso sigue funcionando la versión anterior.
3. En el SQL Editor: `select private.enviar_planilla();`

Para pasar de la versión anterior: ejecutar primero la migración `20261222000000_planilla_dos_vias.sql`, seguir estos tres pasos sin demora y hacer el paso 8 de la instalación.
