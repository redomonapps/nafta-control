// Lectura de la factura, acceso a la base y cálculos. La pantalla está en app.js.

// Datos públicos del proyecto de Supabase. La clave pública puede estar en la página;
// la clave secreta (secret o service_role) no va nunca acá.
const SUPABASE_URL = 'https://glchbvoqmtvfyesjduct.supabase.co';
const SUPABASE_CLAVE_PUBLICA = 'sb_publishable_wHcddLubHVasLYrw_LaTLQ_QKIC3j61';

// --- Base de datos ---

export const hayConfig = Boolean(SUPABASE_URL && SUPABASE_CLAVE_PUBLICA);
export const MAXIMO = 200;

let cliente;
const sb = () => (cliente ??= globalThis.supabase.createClient(SUPABASE_URL, SUPABASE_CLAVE_PUBLICA));

async function pedir(consulta) {
  const { data, error, status } = await consulta;
  if (error) throw Object.assign(error, { status });
  return data;
}

/** Avisa la sesión actual y cada cambio. Sale del callback para poder consultar la base sin trabarse. */
export function alCambiarSesion(avisar) {
  sb().auth.onAuthStateChange((_evento, sesion) => setTimeout(() => avisar(sesion), 0));
}

// Supabase identifica por mail: el user se completa con un dominio interno que no existe.
export const mailDe = (user) => `${user.trim().toLowerCase()}@redomon.invalid`;
export const ingresar = (user, clave) => pedir(sb().auth.signInWithPassword({ email: mailDe(user), password: clave }));
export const salir = () => pedir(sb().auth.signOut({ scope: 'local' }));

// Las reglas de la base solo dejan ver la fila propia.
export async function estaHabilitado() {
  return (await pedir(sb().from('usuarios').select('user_id').limit(1))).length > 0;
}

// El orden de la vista (fecha, km, id), de lo más nuevo a lo más viejo.
const masNuevas = (consulta) => consulta
  .order('fecha', { ascending: false })
  .order('km', { ascending: false })
  .order('id', { ascending: false });

export async function listar(matricula = '') {
  let consulta = masNuevas(sb().from('rendimientos').select('*')).limit(MAXIMO + 1);
  if (matricula) consulta = consulta.ilike('matricula', `%${matricula}%`);
  const filas = await pedir(consulta);
  return { filas: filas.slice(0, MAXIMO), hayMas: filas.length > MAXIMO };
}

/** La fila calculada de una carga, o null. */
export async function verCarga(id) {
  const [fila] = await pedir(sb().from('rendimientos').select('*').eq('id', id).limit(1));
  return fila ?? null;
}

// La base devuelve hasta 1000 filas por consulta: alcanza de sobra para un mes de la flota.
export async function resumenDelMes(dia) {
  const { desde, hasta } = limitesDelMes(dia);
  const filas = await pedir(sb().from('rendimientos').select('matricula, es_inicial, litros, km_recorridos')
    .gte('fecha', desde).lt('fecha', hasta));
  return { ...resumir(filas), camiones: porCamion(filas) };
}

export async function matriculasUsadas() {
  const filas = await pedir(masNuevas(sb().from('surtidas').select('matricula')).limit(1000));
  return [...new Set(filas.map((fila) => fila.matricula))].sort();
}

export async function enlacePlanilla() {
  const [fila] = await pedir(sb().from('ajustes').select('planilla_enlace').limit(1));
  return enlaceValido(fila?.planilla_enlace);
}

/** Las cargas de un camión hasta esa fecha, las más nuevas primero. */
export const cargasHasta = (matricula, fecha) => pedir(masNuevas(sb().from('surtidas').select('id, fecha, km')
  .eq('matricula', matricula).lte('fecha', fecha)).limit(100));

// Si no cambió ninguna fila, la carga ya no está (o no se puede tocar): no es un éxito.
async function unaFila(consulta) {
  if (!(await pedir(consulta.select('id'))).length) throw { code: 'no_existe' };
}

/** Devuelve el id de la carga guardada. */
export async function guardar(datos, id) {
  if (id == null) return (await pedir(sb().from('surtidas').insert(datos).select('id')))[0]?.id ?? null;
  await unaFila(sb().from('surtidas').update(datos).eq('id', id));
  return id;
}

export const borrar = (id) => unaFila(sb().from('surtidas').delete().eq('id', id));

// --- Facturas que llegaron por mail ---

const sinResolver = (columnas) => sb().from('facturas_mail').select(columnas).is('resuelta_en', null);

// Sin el pdf: la lista se consulta seguido y los archivos pesan.
export const pendientesDeMail = () => pedir(sinResolver('id, nombre').order('recibida_en').order('id'));

/** Los bytes del PDF, o null si ya no está pendiente. */
export async function pdfDeMail(id) {
  const [fila] = await pedir(sinResolver('pdf').eq('id', id).limit(1));
  return fila?.pdf ? Uint8Array.from(atob(fila.pdf), (c) => c.charCodeAt(0)) : null;
}

export const resolverMail = (id) => pedir(sb().rpc('resolver_factura_mail', { p_id: id }));

export const avisoDeMail = (cuantas) => (
  cuantas === 1 ? 'Llegó 1 factura por mail' : `Llegaron ${cuantas} facturas por mail`
);

const VENCIDA = 'Tu sesión venció. Ingresá de nuevo.';

export function mensajeDeError(error) {
  const codigo = error?.code ?? '';
  const texto = `${error?.name ?? ''} ${error?.message ?? ''} ${error?.details ?? ''}`;

  if (codigo === 'invalid_credentials' || /invalid login credentials/i.test(texto)) {
    return 'El user o la contraseña no son correctos.';
  }
  if (codigo === '23505') {
    if (/surtidas_(rut|estacion)_factura_uniq/.test(texto)) return 'Esa factura ya está cargada.';
    if (texto.includes('surtidas_inicial_por_matricula_uniq')) return 'Ese camión ya tiene su primera carga.';
  }
  if (['PGRST301', 'PGRST303', 'session_expired', 'session_not_found', 'refresh_token_not_found', 'refresh_token_already_used'].includes(codigo)
    || /jwt expired|AuthSessionMissingError/i.test(texto)) return VENCIDA;
  if (codigo === '42501') return 'No tenés permiso para hacer esto.';
  if (/failed to fetch|fetch failed|networkerror|load failed|AuthRetryableFetchError/i.test(texto)) {
    return 'Sin conexión. Revisá internet y probá de nuevo.';
  }
  if (codigo === 'no_existe') return 'Esa carga ya no existe. Actualizá el listado.';
  return 'Algo salió mal. Probá de nuevo.';
}

export const sesionVencida = (error) => mensajeDeError(error) === VENCIDA;

export const normalizarMatricula = (valor) => valor.replace(/[\s-]/g, '').toUpperCase();

/**
 * Arma la fila de `surtidas` con lo escrito en el formulario (ya validado).
 * `origen` es el RUT y la estación de la factura leída o de la carga que se edita.
 */
export function armarFila(valores, { esInicial = false, origen = {} } = {}) {
  const texto = (nombre) => valores[nombre].trim() || null;
  const estacion = texto('estacion');
  // Si cambiaron la estación, el RUT ya no corresponde.
  const mismaEstacion = !origen.estacion || origen.estacion.trim() === estacion;
  return {
    es_inicial: esInicial,
    estacion,
    rut_estacion: (estacion && mismaEstacion && origen.rut) || null,
    factura: texto('factura'),
    fecha: valores.fecha,
    matricula: normalizarMatricula(valores.matricula),
    km: numeroKm(valores.km),
    litros: texto('litros') && numeroLitros(valores.litros),
    chofer: texto('chofer'),
  };
}

export function etiquetaEstado({ es_inicial, km_recorridos }) {
  if (es_inicial) return 'Punto de partida';
  if (km_recorridos == null) return 'Falta carga anterior';
  return km_recorridos <= 0 ? 'Revisar km' : '';
}

export function limitesDelMes(dia) {
  const [anio, mes] = dia.split('-').map(Number);
  const primero = (a, m) => `${a}-${String(m).padStart(2, '0')}-01`;
  return { desde: primero(anio, mes), hasta: mes === 12 ? primero(anio + 1, 1) : primero(anio, mes + 1) };
}

// Los km en cero o negativos son datos mal cargados: no sirven para el rendimiento.
const rinde = (fila) => !fila.es_inicial && fila.km_recorridos > 0 && fila.litros > 0;

/** Totales de filas de `rendimientos`. El punto de partida no es una carga. */
export function resumir(filas) {
  let cargas = 0;
  let litros = 0;
  let km = 0;
  let litrosConKm = 0;
  for (const fila of filas) {
    if (fila.es_inicial) continue;
    cargas++;
    litros += Number(fila.litros ?? 0);
    if (rinde(fila)) {
      km += fila.km_recorridos;
      litrosConKm += Number(fila.litros);
    }
  }
  return { cargas, litros, km, rendimiento: litrosConKm ? km / litrosConKm : null };
}

/** Rendimiento de cada camión, de mayor a menor. Los que no tienen con qué calcularlo no aparecen. */
export function porCamion(filas) {
  const camiones = new Map();
  for (const fila of filas.filter(rinde)) {
    const camion = camiones.get(fila.matricula) ?? { matricula: fila.matricula, km: 0, litros: 0 };
    camion.km += fila.km_recorridos;
    camion.litros += Number(fila.litros);
    camiones.set(fila.matricula, camion);
  }
  return [...camiones.values()]
    .map((camion) => ({ ...camion, rendimiento: camion.km / camion.litros }))
    .sort((a, b) => b.rendimiento - a.rendimiento || a.matricula.localeCompare(b.matricula));
}

/** Con la lista recortada quedan los mejores y siempre el peor (vienen ordenados de `porCamion`). */
export const camionesVisibles = (camiones, todos = false, tope = 6) => (
  todos || camiones.length <= tope ? camiones : [...camiones.slice(0, tope - 1), camiones.at(-1)]
);

/** Los de menor rendimiento, comparado como se muestra (2 decimales). Si empatan todos, ninguno. */
export function peoresCamiones(camiones) {
  const redondo = (camion) => Math.round(camion.rendimiento * 100);
  if (camiones.length < 2 || redondo(camiones[0]) === redondo(camiones.at(-1))) return [];
  return camiones.filter((c) => redondo(c) === redondo(camiones.at(-1))).map((c) => c.matricula);
}

/**
 * Orden para revisar varias facturas: fecha y km, así cada carga se compara con la anterior.
 * Cada una es {datos} (lo leído, o null). Las que no tienen fecha quedan al final, como se eligieron.
 */
export function ordenarFacturas(facturas) {
  const conFecha = facturas.filter((f) => f.datos?.fecha);
  conFecha.sort((a, b) => a.datos.fecha.localeCompare(b.datos.fecha) || (a.datos.km ?? Infinity) - (b.datos.km ?? Infinity) || 0);
  return [...conFecha, ...facturas.filter((f) => !f.datos?.fecha)];
}

export function tituloDeTanda(guardadas, total) {
  if (!guardadas) return 'No se guardó ninguna factura';
  return `${guardadas} de ${total} ${total === 1 ? 'factura guardada' : 'facturas guardadas'}`;
}

/**
 * Compara una carga sin guardar con las del mismo camión (ordenadas como `cargasHasta`).
 * `anterior` es la que usaría la vista: lag(km) por fecha, km, id. Sin `id`, la carga es nueva.
 * `mayor` es una carga de esa fecha o antes con tantos km o más: algo para revisar.
 */
export function compararCarga(filas, { fecha, km, id = null }) {
  const otras = filas.filter((f) => f.id !== id && f.fecha <= fecha);
  const anterior = otras.find((f) => f.fecha < fecha || f.km < km || (f.km === km && (id === null || f.id < id))) ?? null;
  const mayor = otras.reduce((max, f) => (f.km >= km && f.km > (max?.km ?? 0) ? f : max), null);
  return { anterior, mayor };
}

export const enlaceValido = (valor) => (
  typeof valor === 'string' && valor.startsWith('https://docs.google.com/spreadsheets/') ? valor : null
);

export const HORAS_DE_INACTIVIDAD = 8;

/** Sin marca no se puede saber: no cuenta como inactivo. */
export const inactiva = (marca, ahora) => marca > 0 && ahora - marca >= HORAS_DE_INACTIVIDAD * 3600000;

// --- Lectura de la factura ---
// Saca los datos de una surtida del texto de una factura. Lo que no encuentra queda en null.

/** Litros: con dos separadores distintos el último es el decimal; con uno solo es decimal. */
export function numeroLitros(valor) {
  const s = String(valor).trim();
  let limpio;
  if (/^\d+([.,]\d+)?$/.test(s)) limpio = s.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) limpio = s.replaceAll('.', '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(s)) limpio = s.replaceAll(',', '');
  else return null;
  const n = Number(limpio);
  return n > 0 ? n : null;
}

/** Kilómetros: entero, con o sin separador de miles. */
export function numeroKm(valor) {
  const s = String(valor).trim();
  if (!/^(\d+|\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+)$/.test(s)) return null;
  const n = Number(s.replace(/[.,]/g, ''));
  return n > 0 ? n : null;
}

// Primer grupo de la expresión, o null.
const buscar = (texto, expresion) => texto.match(expresion)?.[1].trim() || null;

// Valor que sigue a una etiqueta, solo en la misma línea.
function campo(texto, etiqueta) {
  const valor = buscar(texto, new RegExp(`(?<![\\p{L}])(?:${etiqueta})[ \\t]*:[ \\t]*([^\\n]*)`, 'iu'));
  return valor?.replace(/[.,;]+$/, '') || null;
}

function leerEstacion(lineas) {
  // Solo si el encabezado tiene la forma esperada: el nombre arriba del RUC del emisor.
  const ruc = lineas.findIndex((l) => /^(RUC|R\.U\.C\.|RUT EMISOR)\b/i.test(l));
  const primera = lineas[0];
  if (ruc < 1 || /:|^e-?(factura|ticket)\b|^(RUC|RUT)\b/i.test(primera) || !/\p{L}/u.test(primera)) return null;
  return primera;
}

function leerFactura(texto) {
  const m = texto.match(/\be-?(?:factura|ticket)\s+([A-Z])[ \t-]*(\d{1,7})(?!\d)/i)
    ?? texto.match(/^[ \t]*([A-Z])[ \t-]*(\d{6,7})[ \t]+Pago[ \t]*:/im);
  return m ? `${m[1].toUpperCase()} ${m[2]}` : null;
}

function leerFecha(texto) {
  // "Fecha de vencimiento:" y "Vencimiento:" no coinciden con "Fecha:".
  const m = texto.match(/(?<![\p{L}])Fecha[ \t]*:[ \t]*(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/iu);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const fecha = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(iso) ? iso : null;
}

function leerMatricula(texto) {
  const valor = campo(texto, 'Matr[ií]cula');
  const m = valor?.match(/^([A-Z]{1,4}[ \t-]*\d{3,4}|[A-Z0-9-]{5,9})(?![A-Z0-9])/i);
  const matricula = m?.[1].replace(/[ \t-]/g, '').toUpperCase();
  return matricula && /\d/.test(matricula) && /[A-Z]/.test(matricula) ? matricula : null;
}

function leerLitros(texto, lineas) {
  const adenda = [...texto.matchAll(/(?<![\p{L}])(?:Lts|Litros)\.?[ \t]*:[ \t]*(\d[\d.,]*)/giu)];
  if (adenda.length > 1) return null; // varios despachos: que lo decida la persona
  if (adenda.length === 1) return numeroLitros(adenda[0][1].replace(/[.,]+$/, ''));

  // Sin adenda: la cantidad del detalle, solo si hay una única línea de combustible.
  const detalle = lineas
    .map((l) => l.match(/(?:GAS ?OIL|DIESEL|NAFTA).*?\s(\d[\d.,]*)\s+\d[\d.,]*\s+\d[\d.,]*$/i))
    .filter(Boolean);
  return detalle.length === 1 ? numeroLitros(detalle[0][1]) : null;
}

export function extraerDatos(texto) {
  const limpio = String(texto ?? '').normalize('NFKC');
  const lineas = limpio.split('\n').map((l) => l.trim()).filter(Boolean);
  const km = campo(limpio, 'Kms?\\.?|Kil[oó]metros');
  const chofer = campo(limpio, 'Chofer')?.replace(/(^|\s+)[^\s:]+:.*$/, '') || null;

  return {
    estacion: leerEstacion(lineas),
    rutEstacion: buscar(limpio, /^[ \t]*(?:RUC|R\.U\.C\.|RUT EMISOR)[ \t:.]*(\d{12})(?!\d)/im),
    factura: leerFactura(limpio),
    fecha: leerFecha(limpio),
    matricula: leerMatricula(limpio),
    km: km ? numeroKm(km.match(/^[\d.,]*\d(?=$|\s)/)?.[0] ?? '') : null,
    litros: leerLitros(limpio, lineas),
    chofer,
  };
}

export async function leerPdf(archivo) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

  const tarea = pdfjs.getDocument({ data: new Uint8Array(await archivo.arrayBuffer()) });
  try {
    const pdf = await tarea.promise;
    let texto = '';
    for (let numero = 1; numero <= pdf.numPages; numero++) {
      const { items } = await (await pdf.getPage(numero)).getTextContent();
      for (const item of items) texto += (item.str ?? '') + (item.hasEOL ? '\n' : '');
      if (!texto.endsWith('\n')) texto += '\n';
    }
    return texto;
  } finally {
    await tarea.destroy();
  }
}
