# Nafta Control

Página web sencilla para registrar las cargas de combustible de una flota de camiones a partir de las facturas y calcular cuánto rinde cada uno.

## Problema

La empresa carga combustible en varias estaciones y cada una manda su factura electrónica en PDF por mail. Los datos para saber cuánto consume cada camión ya vienen ahí, pero hay que juntarlos a mano.

## Objetivo

Que una persona solo tenga que subir la factura y completar lo que falte. La app guarda los datos, calcula el rendimiento y mantiene al día una planilla de Google Sheets. Tiene que funcionar igual de bien en PC y en celular.

## Cómo se usa

1. Se suelta la factura en la página, o se elige desde el celular.
2. La app lee el PDF y muestra el formulario ya completado.
3. La persona revisa, completa lo que falte y guarda.
4. Los datos quedan en la base de datos, con el rendimiento calculado.
5. La planilla de Google Sheets se actualiza sola. Si hace falta un Excel, se descarga desde ahí.

Si la app no puede leer una factura, los datos se cargan a mano en el mismo formulario.

## Datos de cada surtida

| Dato | Dónde está en la factura de muestra |
|---|---|
| Estación de servicio | Encabezado (emisor) |
| Número de factura | Encabezado (serie y número) |
| Fecha | Datos del cliente |
| Matrícula | Adenda |
| Kilómetros | Adenda |
| Litros | Detalle y adenda |
| Chofer (opcional) | Adenda |

La misma factura no se puede cargar dos veces.

## Google Sheets

- Se actualiza cada vez que se guarda, corrige o borra una surtida en la app.
- Km anterior, km recorridos, km por litro y observación son fórmulas: se recalculan solas.
- Una corrección hecha en la hoja `Cargas` se guarda también en la base. Las altas y las bajas se hacen en la app.
- Si Google no responde, la surtida queda guardada igual y se vuelve a enviar después.

Instalación y detalles en [planilla/README.md](planilla/README.md).

## Seguridad

- Solo entran las personas con usuario y habilitadas. El registro público está cerrado.
- Los permisos los controla la base (RLS), no la página: que el código sea público no da acceso a los datos.
- `config.js` tiene solo la dirección y la clave pública de Supabase, que son visibles en cualquier página que lo use. Ninguna clave secreta va en este repositorio.
- La página solo carga archivos propios y solo se conecta con Supabase (CSP). El PDF se lee en el navegador y no se envía.
- La sesión se cierra a las 8 horas sin uso.

## Cálculo

Para cada matrícula, comparando con su surtida anterior:

```
km recorridos = km de esta surtida - km de la surtida anterior
rendimiento   = km recorridos / litros de esta surtida
```

La primera surtida de cada camión, anterior a la puesta en marcha, se carga a mano como punto de partida.

El cálculo supone que se llena el tanque en cada surtida y que no falta ninguna factura.

## Estructura

```
nafta-control/
├── index.html            Pantalla: ingreso, factura, formulario y listado
├── estilos.css           Diseño para PC y celular
├── logo.png              Logo de la empresa
├── app.js                Comportamiento de la pantalla
├── lector.js             Saca los datos del PDF
├── base.js               Acceso a la base de datos
├── config.js             Dirección y clave pública de Supabase
├── supabase/migrations/  Tablas, permisos, cálculo y envío a la planilla
├── planilla/             Script de Google Sheets e instalación
├── vendor/               pdf.js y supabase-js, incluidos en el repositorio
└── tests/                Pruebas con facturas inventadas
```

- **Página:** HTML, CSS y JavaScript, sin framework ni compilación.
- **Lectura del PDF:** pdf.js, dentro del navegador. El PDF no se envía a ningún servicio.
- **Base de datos:** Supabase, con usuario y contraseña para entrar.
- **Salida:** Google Sheets, actualizado automáticamente.

## Habilitar a una persona

1. En Supabase, `Authentication > Users`, crear el usuario con mail y contraseña.
2. En el SQL Editor, con el mail de esa persona:

```sql
insert into public.usuarios (user_id)
select id from auth.users where email = 'persona@ejemplo.com';
```

## Por definir

- Formato de las facturas de las demás estaciones: por ahora hay una sola muestra.
- Quiénes van a usar la app.
- Qué hacer con las notas de crédito: hoy se leen como una factura común.

## Estado

La app lee facturas, pide usuario, guarda las cargas, calcula el rendimiento y mantiene la planilla. Se publica con GitHub Pages desde la rama `main`.

Para probarla en una PC hace falta Python:

```
python -m http.server 5173 --bind 127.0.0.1
```

Después se abre http://localhost:5173. Las pruebas se corren con `npm test`.

Las facturas, los audios y las planillas reales no se suben a este repositorio.
