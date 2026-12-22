// Acceso a Supabase y lógica pura de las cargas. Se puede importar en Node: el cliente se crea al usarlo.
import { SUPABASE_URL, SUPABASE_CLAVE_PUBLICA } from './config.js';
import { numeroKm, numeroLitros } from './lector.js';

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

export const ingresar = (mail, clave) => pedir(sb().auth.signInWithPassword({ email: mail, password: clave }));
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

export const ultimas = (cuantas) => pedir(masNuevas(sb().from('rendimientos').select('*')).limit(cuantas));

// La base devuelve hasta 1000 filas por consulta: alcanza de sobra para un mes de la flota.
export async function resumenDelMes(dia) {
  const { desde, hasta } = limitesDelMes(dia);
  return resumir(await pedir(sb().from('rendimientos').select('es_inicial, litros, km_recorridos')
    .gte('fecha', desde).lt('fecha', hasta)));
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

export async function guardar(datos, id) {
  if (id == null) await pedir(sb().from('surtidas').insert(datos));
  else await unaFila(sb().from('surtidas').update(datos).eq('id', id));
}

export const borrar = (id) => unaFila(sb().from('surtidas').delete().eq('id', id));

const VENCIDA = 'Tu sesión venció. Ingresá de nuevo.';

export function mensajeDeError(error) {
  const codigo = error?.code ?? '';
  const texto = `${error?.name ?? ''} ${error?.message ?? ''} ${error?.details ?? ''}`;

  if (codigo === 'invalid_credentials' || /invalid login credentials/i.test(texto)) {
    return 'El mail o la contraseña no son correctos.';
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
    // Los km en cero o negativos son datos mal cargados: no suman.
    if (fila.km_recorridos > 0 && fila.litros > 0) {
      km += fila.km_recorridos;
      litrosConKm += Number(fila.litros);
    }
  }
  return { cargas, litros, km, rendimiento: litrosConKm ? km / litrosConKm : null };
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
