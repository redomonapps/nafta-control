/** @OnlyCurrentDoc */

// La base es la fuente de verdad: cada envío reescribe la hoja completa.
// Lo que se corrige a mano se manda a la base, y la base reenvía la hoja.

const HOJA = 'Cargas';
// Los mismos datos públicos de datos.js.
const SUPABASE_URL = 'https://glchbvoqmtvfyesjduct.supabase.co';
const SUPABASE_CLAVE_PUBLICA = 'sb_publishable_wHcddLubHVasLYrw_LaTLQ_QKIC3j61';

const ENCABEZADOS = ['Fecha', 'Matrícula', 'Chofer', 'Proveedor', 'N° de factura', 'Kilómetros',
  'Km anterior', 'Km recorridos', 'Litros', 'Km por litro', 'Observación', 'id'];
const ANCHOS = [95, 110, 160, 220, 130, 120, 125, 145, 90, 125, 170, 60];
const COLUMNA_ID = 12;
// Número de columna y nombre en la base de lo que se puede corregir.
const EDITABLES = { 1: 'fecha', 2: 'matricula', 3: 'chofer', 4: 'estacion', 5: 'factura', 6: 'km', 9: 'litros' };
const MAXIMO_FILAS = 200;

// Se ejecuta a mano al instalar y al cambiar el script. Repetirlo no borra las cargas.
function preparar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // Región de Uruguay: las fórmulas usan punto y coma.
  ss.setSpreadsheetLocale('es_UY');
  const hoja = ss.getSheetByName(HOJA) || ss.insertSheet(HOJA);
  const columnas = ENCABEZADOS.length;
  if (hoja.getMaxColumns() < columnas) {
    hoja.insertColumnsAfter(hoja.getMaxColumns(), columnas - hoja.getMaxColumns());
  }

  hoja.getRange(1, 1, 1, columnas)
    .setValues([ENCABEZADOS])
    .setFontWeight('bold')
    .setBackground('#023e49')
    .setFontColor('#ffffff');
  [7, 8, 10, 11].forEach((columna) => hoja.getRange(1, columna).setNote('Se calcula solo'));
  hoja.setFrozenRows(1);
  ANCHOS.forEach((ancho, i) => hoja.setColumnWidth(i + 1, ancho));
  hoja.hideColumns(COLUMNA_ID);

  const filas = hoja.getMaxRows() - 1;
  hoja.getRange(2, 1, filas, 1).setNumberFormat('dd/mm/yyyy');
  hoja.getRange(2, 2, filas, 4).setNumberFormat('@');
  hoja.getRange(2, 6, filas, 3).setNumberFormat('#,##0');
  hoja.getRange(2, 9, filas, 2).setNumberFormat('0.00');

  // El filtro tiene que incluir la columna id: si no, al ordenar se separa de su fila.
  const filtro = hoja.getFilter();
  if (filtro && filtro.getRange().getLastColumn() < columnas) filtro.remove();
  if (!hoja.getFilter()) {
    hoja.getRange(1, 1, hoja.getMaxRows(), columnas).createFilter();
  }

  // Se reemplaza la regla anterior. Se la reconoce por el texto, porque la
  // fórmula puede guardarse escrita de otra forma según la región.
  const reglas = hoja.getConditionalFormatRules().filter((regla) => {
    const condicion = regla.getBooleanCondition();
    return !(condicion && String(condicion.getCriteriaValues()[0]).indexOf('Revisar km') >= 0);
  });
  reglas.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$K2="Revisar km"')
    .setFontColor('#b11042')
    .setRanges([hoja.getRange(2, 1, filas, columnas)])
    .build());
  hoja.setConditionalFormatRules(reglas);

  const instalados = ScriptApp.getProjectTriggers().map((disparador) => disparador.getHandlerFunction());
  if (!instalados.includes('alEditar')) ScriptApp.newTrigger('alEditar').forSpreadsheet(ss).onEdit().create();
  if (!instalados.includes('consultar')) ScriptApp.newTrigger('consultar').timeBased().everyHours(4).create();
}

// Seis veces por día: Supabase pausa los proyectos gratis que tienen poca actividad.
// La base responde reenviando la hoja, sin cambiar nada.
function consultar() {
  const respuesta = corregir_(null, {});
  // Si falla, que figure como error en Ejecuciones y Google avise por mail.
  if (!respuesta.ok) throw new Error(respuesta.error);
}

function doPost(e) {
  const propiedades = PropertiesService.getScriptProperties();
  let datos;
  try {
    datos = JSON.parse(e.postData.contents);
  } catch (error) {
    return responder_(false);
  }
  if (!datos || typeof datos.token !== 'string' || datos.token.length < 64) return responder_(false);
  if (!Array.isArray(datos.filas) || !Number.isFinite(datos.generado)) return responder_(false);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return responder_(false);
  try {
    // El primer envío, el de la instalación, fija el token. Después solo vale ese.
    const token = propiedades.getProperty('TOKEN');
    if (!token) propiedades.setProperty('TOKEN', datos.token);
    else if (datos.token !== token) return responder_(false);

    // Un envío más viejo que el último aplicado llegó tarde: se descarta.
    if (datos.generado >= Number(propiedades.getProperty('GENERADO') || 0)) {
      escribir_(datos.filas);
      propiedades.setProperty('GENERADO', String(datos.generado));
    }
    return responder_(true);
  } catch (error) {
    console.error(error.message);
    return responder_(false);
  } finally {
    lock.releaseLock();
  }
}

function escribir_(filas) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const hoja = ss.getSheetByName(HOJA);
  const zona = ss.getSpreadsheetTimeZone();
  const columnas = ENCABEZADOS.length;
  const valores = filas.map((fila, i) => fila_(fila, i + 2, zona));
  const n = valores.length;

  // Se insertan antes de la última fila para que el filtro y el resaltado se extiendan.
  const maximo = hoja.getMaxRows();
  if (n + 1 > maximo) hoja.insertRowsBefore(maximo, n + 1 - maximo);

  // Primero lo nuevo y después se limpia lo que sobra.
  if (n) hoja.getRange(2, 1, n, columnas).setValues(valores);
  const sobran = hoja.getMaxRows() - 1 - n;
  if (sobran > 0) hoja.getRange(n + 2, 1, sobran, columnas).clearContent();
  SpreadsheetApp.flush();
}

// Una fila de la hoja. n es su número; las cargas vienen ordenadas por camión y fecha.
function fila_(carga, n, zona) {
  const m = n - 1;
  const inicial = carga.es_inicial === true;
  return [
    // Medianoche en la zona de la planilla, para que no se corra de día.
    carga.fecha ? Utilities.parseDate(carga.fecha, zona, 'yyyy-MM-dd') : '',
    texto_(carga.matricula),
    texto_(carga.chofer),
    texto_(carga.estacion),
    texto_(carga.factura),
    numero_(carga.km),
    // Km anterior: el de la fila de arriba, si es el mismo camión.
    inicial ? '' : '=IF(B' + n + '=B' + m + ';F' + m + ';"")',
    // Km recorridos
    inicial ? '' : '=IF(G' + n + '="";"";F' + n + '-G' + n + ')',
    numero_(carga.litros),
    // Km por litro
    inicial ? '' : '=IF(H' + n + '="";"";IF(AND(H' + n + '>0;I' + n + '>0);ROUND(H' + n + '/I' + n + ';2);""))',
    // Observación
    inicial ? 'Punto de partida'
      : '=IF(G' + n + '="";"Falta carga anterior";IF(H' + n + '<=0;"Revisar km";""))',
    numero_(carga.id),
  ];
}

// El apóstrofo obliga a texto: nunca fórmula, número ni fecha.
function texto_(valor) {
  return valor === null || valor === undefined || valor === '' ? '' : "'" + valor;
}

// Solo números: un texto recibido nunca puede entrar como fórmula.
function numero_(valor) {
  return typeof valor === 'number' ? valor : '';
}

// Se dispara cuando una persona edita la hoja (lo que escribe el script no lo dispara).
function alEditar(e) {
  const rango = e && e.range;
  if (!rango) return;
  const hoja = rango.getSheet();
  if (hoja.getName() !== HOJA) return;
  const primera = Math.max(rango.getRow(), 2);
  const cantidad = rango.getLastRow() - primera + 1;
  const desde = rango.getColumn();
  const hasta = rango.getLastColumn();
  if (cantidad < 1 || desde > ENCABEZADOS.length) return;

  const avisar = (mensaje) => e.source.toast(mensaje, HOJA, 6);
  const columnas = Object.keys(EDITABLES).map(Number)
    .filter((columna) => columna >= desde && columna <= hasta);

  if (cantidad > MAXIMO_FILAS) return reenviar_(avisar, 'Son demasiadas filas a la vez. No se guardó.');
  if (hasta >= COLUMNA_ID) return reenviar_(avisar, 'No se guardó: no edites filas enteras ni la columna id.');
  if (!columnas.length) return reenviar_(avisar, 'Esa columna se calcula sola.');

  // Se lee todo junto y al principio: un reenvío puede reescribir la hoja mientras tanto.
  const zona = e.source.getSpreadsheetTimeZone();
  const valores = hoja.getRange(primera, 1, cantidad, COLUMNA_ID).getValues();
  const cargas = valores.filter((fila) => Number.isInteger(fila[COLUMNA_ID - 1]) && fila[COLUMNA_ID - 1] > 0);
  const nuevas = 'Las cargas nuevas se agregan desde la app.';
  if (!cargas.length) return reenviar_(avisar, nuevas);

  // Cada fila es un guardado aparte en la base.
  let guardadas = 0;
  const errores = [];
  for (const fila of cargas) {
    const cambios = {};
    columnas.forEach((columna) => {
      cambios[EDITABLES[columna]] = dato_(fila[columna - 1], zona);
    });
    const respuesta = corregir_(fila[COLUMNA_ID - 1], cambios);
    if (respuesta.ok) guardadas++;
    else errores.push(respuesta.error);
    if (respuesta.cortar) break;
  }

  let mensaje = errores.length
    ? (cargas.length > 1 ? 'Guardadas ' + guardadas + ' de ' + cargas.length + '. ' : '') + errores[0]
    : 'Guardado';
  if (cargas.length < cantidad) mensaje += ' ' + nuevas;
  avisar(mensaje);
}

function dato_(valor, zona) {
  if (Object.prototype.toString.call(valor) === '[object Date]') {
    return Utilities.formatDate(valor, zona, 'yyyy-MM-dd');
  }
  return valor === '' ? null : valor;
}

// Pide a la base que mande la hoja de nuevo, sin cambiar nada.
function reenviar_(avisar, mensaje) {
  const respuesta = corregir_(null, {});
  avisar(respuesta.ok ? mensaje : respuesta.error);
}

function corregir_(id, cambios) {
  try {
    const respuesta = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/corregir_desde_planilla', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: SUPABASE_CLAVE_PUBLICA },
      payload: JSON.stringify({
        p_token: PropertiesService.getScriptProperties().getProperty('TOKEN'),
        p_id: id,
        p_cambios: cambios,
      }),
      muteHttpExceptions: true,
    });
    if (respuesta.getResponseCode() === 200) {
      const cuerpo = JSON.parse(respuesta.getContentText());
      return { ok: cuerpo.ok === true, error: cuerpo.error, cortar: cuerpo.error === 'No autorizado.' };
    }
  } catch (error) {
    // Sin registro: el mensaje podría incluir datos del envío.
  }
  return { ok: false, error: 'No se pudo conectar con la base. No se guardó.', cortar: true };
}

function responder_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok: ok }))
    .setMimeType(ContentService.MimeType.JSON);
}

/* Contenido de appsscript.json:
{
  "timeZone": "America/Montevideo",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets.currentonly",
    "https://www.googleapis.com/auth/script.external_request",
    "https://www.googleapis.com/auth/script.scriptapp"
  ],
  "webapp": {
    "executeAs": "USER_DEPLOYING",
    "access": "ANYONE_ANONYMOUS"
  }
}
*/
