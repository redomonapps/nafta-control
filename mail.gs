// Pasa a la bandeja de la base las facturas en PDF que llegan al Gmail de la app (ver mail.sql).
// Va en un proyecto de Apps Script aparte, no en la planilla: quien la edita podría cambiar su script y leer el correo.

// Los mismos datos públicos de datos.js.
const SUPABASE_URL = 'https://glchbvoqmtvfyesjduct.supabase.co';
const SUPABASE_CLAVE_PUBLICA = 'sb_publishable_wHcddLubHVasLYrw_LaTLQ_QKIC3j61';

const DIA = 24 * 60 * 60 * 1000;
// Apps Script corta a los 6 minutos: se para antes y lo que falta queda para la próxima.
const TIEMPO_MAXIMO = 4 * 60 * 1000;
const NO_AUTORIZADO = 'La base no autorizó el envío. Revisá TOKEN en las propiedades del script.';

// Se ejecuta a mano al instalar y al cambiar el script. Se puede repetir.
function preparar() {
  configuracion_();
  const instalados = ScriptApp.getProjectTriggers().map((disparador) => disparador.getHandlerFunction());
  if (!instalados.includes('revisarMail')) ScriptApp.newTrigger('revisarMail').timeBased().everyMinutes(15).create();
  revisarMail();
}

// TOKEN y REMITENTES se cargan a mano en Configuración del proyecto > Propiedades del script.
// REMITENTES: direcciones o dominios con arroba, separados por coma. Cuenta el "De:" con el que llega
// el mail: el reenvío automático de Gmail conserva el original; el reenvío a mano pone el de quien reenvía.
function configuracion_() {
  const propiedades = PropertiesService.getScriptProperties();
  const token = (propiedades.getProperty('TOKEN') || '').trim();
  const remitentes = (propiedades.getProperty('REMITENTES') || '').toLowerCase()
    .split(',').map((remitente) => remitente.trim()).filter(Boolean);
  if (!token) throw new Error('Falta la propiedad TOKEN.');
  if (!remitentes.length) throw new Error('Falta la propiedad REMITENTES.');
  if (!remitentes.every((remitente) => /^[^\s@<>()"{}]*@[^\s@<>()"{}]+$/.test(remitente))) {
    throw new Error('REMITENTES: cada uno es una dirección o un dominio con arroba, separados por coma.');
  }
  return { token: token, remitentes: remitentes };
}

function revisarMail() {
  const lock = LockService.getScriptLock();
  // Otra corrida está en curso: se encarga ella.
  if (!lock.tryLock(0)) return;
  try {
    revisar_();
  } finally {
    lock.releaseLock();
  }
}

function revisar_() {
  const inicio = Date.now();
  const config = configuracion_();
  const propiedades = PropertiesService.getScriptProperties();

  // Un mail procesado se recuerda 40 días: más que los 30 que abarca la búsqueda.
  const guardadas = propiedades.getProperties();
  Object.keys(guardadas)
    .filter((clave) => clave.indexOf('m_') === 0 && inicio - Number(guardadas[clave]) > 40 * DIA)
    .forEach((clave) => propiedades.deleteProperty(clave));

  const de = config.remitentes.map((remitente) => remitente.replace(/^@/, '')).join(' OR ');
  const busqueda = 'from:(' + de + ') has:attachment filename:pdf newer_than:30d';

  // Por mensaje y no por conversación: Gmail junta las facturas que tienen el mismo asunto.
  let pagina;
  let fallidos = 0;
  paginas: do {
    const lista = Gmail.Users.Messages.list('me', { q: busqueda, maxResults: 100, pageToken: pagina });
    for (const mensaje of lista.messages || []) {
      if (guardadas['m_' + mensaje.id]) continue;
      if (Date.now() - inicio >= TIEMPO_MAXIMO) break paginas;
      try {
        procesar_(mensaje.id, config);
        propiedades.setProperty('m_' + mensaje.id, String(Date.now()));
      } catch (error) {
        if (error.message === NO_AUTORIZADO) throw error;
        // Queda sin marcar y se reintenta. Sin registro: podría incluir datos del mail.
        fallidos++;
      }
    }
    pagina = lista.nextPageToken;
  } while (pagina);

  // Que figure como error en Ejecuciones y Google avise por mail.
  if (fallidos) throw new Error('Mails sin procesar: ' + fallidos + '. Se reintentan en la próxima corrida.');
}

// Termina sin error solo si no queda nada por hacer con el mensaje.
function procesar_(id, config) {
  const mensaje = Gmail.Users.Messages.get('me', id);
  // La búsqueda de Gmail es aproximada: se compara la dirección del "De:".
  if (!permitido_(mensaje.payload, config.remitentes)) return;

  const recibida = new Date(Number(mensaje.internalDate)).toISOString();
  adjuntos_(mensaje.payload).forEach((parte) => {
    const cuerpo = parte.body.attachmentId
      ? Gmail.Users.Messages.Attachments.get('me', id, parte.body.attachmentId)
      : parte.body;
    enviar_(config.token, parte.filename, recibida, base64_(cuerpo.data));
  });
}

function permitido_(payload, remitentes) {
  const cabecera = (payload.headers || []).find((h) => h.name.toLowerCase() === 'from');
  if (!cabecera) return false;
  // Se sacan el nombre entre comillas y los comentarios, que pueden imitar una dirección.
  const limpio = cabecera.value.replace(/"(\\.|[^"\\])*"/g, '').replace(/\([^()]*\)/g, '').trim();
  const angulos = limpio.match(/<([^<>]*)>$/);
  const direccion = (angulos ? angulos[1] : limpio).trim().toLowerCase();
  if (!/^[^\s<>@,]+@[^\s<>@,]+$/.test(direccion)) return false;
  return remitentes.some((remitente) =>
    remitente.charAt(0) === '@' ? direccion.endsWith(remitente) : direccion === remitente);
}

// Las partes vienen anidadas (por ejemplo, en un mail reenviado como adjunto).
function adjuntos_(parte) {
  const esPdf = parte.mimeType === 'application/pdf' || /\.pdf$/i.test(parte.filename || '');
  const propio = esPdf && parte.body && (parte.body.attachmentId || parte.body.data) ? [parte] : [];
  return (parte.parts || []).reduce((todos, hija) => todos.concat(adjuntos_(hija)), propio);
}

// El servicio de Gmail entrega bytes; la API, texto en base64 web-safe. La base espera base64 estándar.
function base64_(datos) {
  if (typeof datos !== 'string') return Utilities.base64Encode(datos || []);
  const texto = datos.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return texto + '='.repeat((4 - texto.length % 4) % 4);
}

function enviar_(token, nombre, recibida, pdf) {
  const respuesta = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/recibir_factura_mail', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_CLAVE_PUBLICA },
    payload: JSON.stringify({ p_token: token, p_nombre: nombre, p_recibida: recibida, p_pdf: pdf }),
    muteHttpExceptions: true,
  });
  if (respuesta.getResponseCode() !== 200) throw new Error('La base respondió con error.');
  const cuerpo = JSON.parse(respuesta.getContentText());
  if (cuerpo.ok === true) return;
  if (cuerpo.error === 'No autorizado.') throw new Error(NO_AUTORIZADO);
  if (cuerpo.descartar !== true) throw new Error('La base no recibió la factura.');
  console.warn('Se descartó un archivo que la base no acepta como PDF.');
}

/* Contenido de appsscript.json:
{
  "timeZone": "America/Montevideo",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "dependencies": {
    "enabledAdvancedServices": [
      { "userSymbol": "Gmail", "serviceId": "gmail", "version": "v1" }
    ]
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ]
}
*/
