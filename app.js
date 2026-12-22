import { extraerDatos, leerPdf, numeroKm, numeroLitros } from './lector.js';
import {
  MAXIMO, hayConfig, alCambiarSesion, ingresar, salir, estaHabilitado, listar, guardar, borrar,
  mensajeDeError, sesionVencida, normalizarMatricula, armarFila, etiquetaEstado,
  ultimas, resumenDelMes, matriculasUsadas, enlacePlanilla, cargasHasta, compararCarga, inactiva,
} from './base.js';

const $ = (id) => document.getElementById(id);
const formulario = $('formulario');
const archivo = $('archivo');
const zona = $('zona');
const CAMPOS = ['estacion', 'factura', 'fecha', 'matricula', 'km', 'litros', 'chofer'];
const NO_EN_INICIAL = ['estacion', 'factura', 'litros'];
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ACTIVIDAD = 'redomon.actividad';
const POR_INACTIVIDAD = 'Se cerró la sesión por inactividad. Ingresá de nuevo.';
const dialogo = $('confirmar');

let turno = 0; // solo vale la respuesta de la última factura elegida
let version = 0; // cambia cada vez que se vacía el formulario
let epoca = 0; // cambia con cada sesión
let pedido = 0; // solo vale el último listado pedido
let hayDatosDeFactura = false;
let origen = {}; // RUT y estación de la factura leída o de la carga que se edita
let editando = null;
let leyendo = false;
let guardando = false;
let usuario; // undefined hasta saber si hay sesión
let salidaPedida = false;
let esperaFiltro;
let filtroMostrado = null; // filtro de las filas que están a la vista
let pedidoResumen = 0; // solo vale el último resumen pedido
let calculo = 0; // solo vale la respuesta del último cálculo
let esperaCalculo;
let ultimaActividad = 0;
let cerrandoPorInactividad = false;
let avisoDeSalida = '';

function hoy() {
  const d = new Date();
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

const fechaCorta = (iso) => iso.split('-').reverse().join('/');
const numero = (valor, decimales = 3) => Number(valor).toLocaleString('es-UY', { maximumFractionDigits: decimales });
const rinde = (valor) => Number(valor).toLocaleString('es-UY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// A la consola va solo el tipo de error: el detalle puede traer datos de facturas.
const registrar = (error) => console.error('Error', error?.name ?? '', error?.code ?? '', error?.status ?? '');

function decir(id, mensaje = '', tipo = '') {
  $(id).textContent = mensaje;
  $(id).className = `estado ${tipo}`;
}
const avisar = (mensaje, tipo) => decir('estado', mensaje, tipo);

function anotar(nombre, mensaje = '', tipo = '') {
  const nota = $(`${nombre}-error`);
  nota.textContent = mensaje;
  nota.className = `nota ${tipo}`;
  if (tipo === 'error') $(nombre).setAttribute('aria-invalid', 'true');
  else $(nombre).removeAttribute('aria-invalid');
}

function pintarBoton() {
  $('guardar').disabled = !hayConfig || leyendo || guardando;
  $('guardar').textContent = guardando ? 'Guardando…' : editando === null ? 'Guardar' : 'Guardar cambios';
  $('cancelar').hidden = editando === null;
  $('cancelar').disabled = guardando;
  $('titulo-formulario').textContent = editando === null ? 'Datos de la surtida' : 'Editar carga';
  formulario.classList.toggle('editando', editando !== null);
  $('editando-detalle').hidden = editando === null;
}

function aplicarObligatorios() {
  const inicial = $('es_inicial').checked;
  for (const nombre of NO_EN_INICIAL) {
    $(nombre).required = !inicial;
    if (inicial) anotar(nombre);
  }
}

function limpiar() {
  version++;
  formulario.reset();
  CAMPOS.forEach((nombre) => anotar(nombre));
  aplicarObligatorios();
  decir('aviso-formulario');
  hayDatosDeFactura = false;
  origen = {};
  editando = null;
  cortarCalculo();
  pintarBoton();
}

function escribir(datos) {
  for (const nombre of CAMPOS) {
    const valor = datos[nombre];
    if (valor == null) continue;
    $(nombre).value = nombre === 'litros' ? String(valor).replace('.', ',') : valor;
  }
}

function completar(datos) {
  limpiar();
  escribir(datos);
  hayDatosDeFactura = CAMPOS.some((nombre) => datos[nombre] !== null);
  origen = { rut: datos.rutEstacion, estacion: datos.estacion };
  const faltan = CAMPOS.filter((nombre) => $(nombre).required && !$(nombre).value);
  faltan.forEach((nombre) => anotar(nombre, 'Falta: completalo a mano.', 'falta'));
  programarCalculo();
  return faltan;
}

// Cálculo en vivo, antes de guardar

function cortarCalculo() {
  calculo++;
  clearTimeout(esperaCalculo);
  decir('calculo');
}

function programarCalculo() {
  cortarCalculo();
  if (!usuario || !hayConfig || $('es_inicial').checked) return;
  if (['matricula', 'fecha', 'km'].some((nombre) => errorDe(nombre))) return;
  const mio = calculo;
  esperaCalculo = setTimeout(() => calcular(mio), 300);
}

async function calcular(mio) {
  const carga = { fecha: $('fecha').value, km: numeroKm($('km').value), id: editando };
  const litros = numeroLitros($('litros').value);
  try {
    const filas = await cargasHasta(normalizarMatricula($('matricula').value), carga.fecha);
    if (mio !== calculo) return;
    const { anterior, mayor } = compararCarga(filas, carga);
    const partes = [];
    let tipo = '';
    if (!anterior) {
      partes.push('No hay una carga anterior de este camión: falta la carga inicial.');
      tipo = 'ojo';
    } else if (carga.km > anterior.km) {
      const km = carga.km - anterior.km;
      const rendimiento = litros ? ` · ${rinde(km / litros)} km/l` : '';
      partes.push(`${numero(km)} km desde el ${fechaCorta(anterior.fecha)}${rendimiento}`);
    }
    if (mayor) {
      partes.push(`Revisá los km: la carga del ${fechaCorta(mayor.fecha)} tiene ${numero(mayor.km)} km.`);
      tipo = 'ojo';
    }
    decir('calculo', partes.join(' '), tipo);
  } catch (error) {
    if (mio === calculo) registrar(error); // es una ayuda: si falla, no molesta
  }
}

// Deja de esperar la factura que se estuviera leyendo.
function cortarLectura() {
  turno++;
  leyendo = false;
  avisar('');
}

async function cargar(elegido) {
  cortarLectura();
  const mio = turno;
  // Que no queden datos de la factura anterior ni de la carga que se editaba
  // (nunca se pisa con otra factura). Lo escrito a mano se respeta.
  if (hayDatosDeFactura || editando !== null) limpiar();
  origen = {};
  decir('aviso-formulario');
  pintarBoton();

  if (elegido.type !== 'application/pdf' && !/\.pdf$/i.test(elegido.name)) {
    avisar('Ese archivo no es un PDF. Elegí otro o completá los datos a mano.', 'mal');
    return;
  }

  avisar('Leyendo la factura…');
  leyendo = true;
  pintarBoton();
  try {
    const texto = await leerPdf(elegido);
    if (mio !== turno) return;
    if (!texto.trim()) {
      avisar('El PDF no tiene texto (parece escaneado). Completá los datos a mano.', 'mal');
      return;
    }
    const faltan = completar(extraerDatos(texto));
    if (faltan.length) {
      const nombres = faltan.map((nombre) => $(nombre).labels[0].textContent).join(', ');
      avisar(`Factura leída, pero falta completar: ${nombres}.`, 'ojo');
    } else {
      avisar('Factura leída. Revisá que los datos estén bien.', 'bien');
    }
  } catch (error) {
    if (mio !== turno) return;
    registrar(error);
    avisar('No pudimos leer el PDF (puede estar dañado o protegido). Completá los datos a mano.', 'mal');
  } finally {
    if (mio === turno) {
      leyendo = false;
      pintarBoton();
    }
  }
}

archivo.addEventListener('change', () => {
  const elegido = archivo.files[0];
  archivo.value = ''; // así se puede volver a elegir el mismo
  if (elegido) cargar(elegido);
});

// Soltar un archivo fuera de la zona no tiene que abrirlo.
const traeArchivos = (evento) => evento.dataTransfer?.types.includes('Files');

window.addEventListener('dragover', (evento) => {
  if (!traeArchivos(evento)) return;
  evento.preventDefault();
  const enZona = zona.contains(evento.target);
  evento.dataTransfer.dropEffect = enZona ? 'copy' : 'none';
  zona.classList.toggle('encima', enZona);
});

window.addEventListener('dragleave', (evento) => {
  if (!evento.relatedTarget) zona.classList.remove('encima');
});

window.addEventListener('drop', (evento) => {
  if (!traeArchivos(evento)) return;
  evento.preventDefault();
  zona.classList.remove('encima');
  const soltado = evento.dataTransfer.files[0];
  if (soltado && zona.contains(evento.target)) cargar(soltado);
});

formulario.addEventListener('input', (evento) => {
  if (evento.target.name === 'es_inicial') aplicarObligatorios();
  else anotar(evento.target.name);
  decir('aviso-formulario');
  if (['es_inicial', 'matricula', 'fecha', 'km', 'litros'].includes(evento.target.name)) programarCalculo();
});

function errorDe(nombre) {
  const control = $(nombre);
  const valor = control.value.trim();
  if (nombre === 'fecha') {
    if (control.validity.badInput) return 'La fecha no es válida.';
    if (!valor) return 'Ingresá la fecha.';
    if (valor < '2000-01-01') return 'Revisá el año.';
    if (valor > hoy()) return 'La fecha no puede ser futura.';
    return '';
  }
  if (!valor) return control.required ? 'Este dato es obligatorio.' : '';
  if (nombre === 'matricula' && !/^[A-Z0-9]+$/.test(normalizarMatricula(valor))) return 'Usá solo letras y números.';
  // Los topes son los de la base.
  if (nombre === 'km' && !(numeroKm(valor) <= 2147483647 && numeroKm(valor))) return 'Ingresá un número entero mayor que 0.';
  if (nombre === 'litros' && !(numeroLitros(valor) < 1e6 && numeroLitros(valor))) return 'Ingresá un número mayor que 0, por ejemplo 200,5.';
  return '';
}

formulario.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  if ($('guardar').disabled) return;
  decir('aviso-formulario');

  const errores = CAMPOS.filter((nombre) => {
    const mensaje = errorDe(nombre);
    if (mensaje) anotar(nombre, mensaje, 'error');
    else anotar(nombre);
    return mensaje;
  });
  if (errores.length) {
    $(errores[0]).focus();
    return;
  }

  $('matricula').value = normalizarMatricula($('matricula').value);
  const valores = Object.fromEntries(CAMPOS.map((nombre) => [nombre, $(nombre).value]));
  const fila = armarFila(valores, { esInicial: $('es_inicial').checked, origen });
  const miEpoca = epoca;
  const miVersion = version;

  guardando = true;
  $('datos').disabled = true;
  pintarBoton();
  try {
    await guardar(fila, editando);
    if (miEpoca !== epoca) return;
    // Si mientras tanto entró otra factura, el formulario ya es de ella.
    if (miVersion === version) {
      limpiar();
      if (!leyendo) avisar('');
    }
    decir('aviso-formulario', 'Guardado', 'bien');
    refrescar();
  } catch (error) {
    if (miEpoca !== epoca) return;
    registrar(error);
    const motivo = mensajeDeError(error);
    decir('aviso-formulario', miVersion === version ? motivo : `No se guardó la carga anterior. ${motivo}`, 'mal');
    if (sesionVencida(error)) cerrarSesion(motivo);
  } finally {
    guardando = false;
    $('datos').disabled = false;
    pintarBoton();
  }
});

$('cancelar').addEventListener('click', () => {
  cortarLectura();
  limpiar();
});

// Listado

function editar(fila) {
  if ($('tabla').ariaBusy === 'true') return; // las filas a la vista pueden ser viejas
  cortarLectura(); // una lectura pendiente no puede escribir sobre la carga editada
  limpiar();
  editando = fila.id;
  escribir(fila);
  $('es_inicial').checked = fila.es_inicial;
  aplicarObligatorios();
  origen = { rut: fila.rut_estacion, estacion: fila.estacion };
  $('editando-detalle').textContent = `Estás editando la carga del ${fechaCorta(fila.fecha)} de ${fila.matricula} (${numero(fila.km)} km).`;
  pintarBoton();
  programarCalculo();
  formulario.scrollIntoView();
  $(fila.es_inicial ? 'fecha' : 'estacion').focus({ preventScroll: true });
}

function confirmarBorrado(detalle) {
  if (dialogo.open) return Promise.resolve(false);
  $('confirmar-detalle').textContent = detalle;
  dialogo.returnValue = '';
  dialogo.showModal();
  return new Promise((resolver) => {
    dialogo.addEventListener('close', () => resolver(dialogo.returnValue === 'si'), { once: true });
  });
}

$('confirmar-no').addEventListener('click', () => dialogo.close());
$('confirmar-si').addEventListener('click', () => dialogo.close('si'));

async function eliminar(fila, control) {
  if ($('tabla').ariaBusy === 'true') return;
  const miEpoca = epoca;
  const litros = fila.litros == null ? '' : `, ${numero(fila.litros)} litros`;
  const si = await confirmarBorrado(`Carga del ${fechaCorta(fila.fecha)} de ${fila.matricula}: ${numero(fila.km)} km${litros}.`);
  if (!si || miEpoca !== epoca) return;
  control.disabled = true;
  try {
    await borrar(fila.id);
    if (miEpoca !== epoca) return;
    if (editando === fila.id) limpiar();
    refrescar('Carga borrada.');
  } catch (error) {
    if (miEpoca !== epoca) return;
    registrar(error);
    control.disabled = false;
    decir('estado-lista', mensajeDeError(error), 'mal');
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  }
}

function filaDeTabla(fila) {
  const estado = etiquetaEstado(fila);
  const recorridos = fila.km_recorridos == null ? '' : numero(fila.km_recorridos);
  const celdas = [
    ['Fecha', fechaCorta(fila.fecha)],
    ['Matrícula', fila.matricula],
    ['Km', numero(fila.km)],
    ['Km recorridos', [recorridos, estado].filter(Boolean).join(' · '), estado === 'Revisar km' ? 'revisar' : ''],
    ['Litros', fila.litros == null ? '—' : numero(fila.litros)],
    ['km/l', fila.rendimiento == null ? '—' : rinde(fila.rendimiento)],
    ['Estación', fila.estacion ?? '—', 'largo'],
    ['Factura', fila.factura ?? '—', 'largo'],
    ['Chofer', fila.chofer ?? '—', 'largo'],
  ].map(([titulo, valor, clase = '']) => {
    const celda = document.createElement('td');
    celda.dataset.titulo = titulo;
    celda.className = clase;
    celda.textContent = valor;
    return celda;
  });

  const acciones = document.createElement('td');
  acciones.className = 'acciones';
  for (const [texto, accion] of [['Editar', editar], ['Borrar', eliminar]]) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'secundario';
    control.textContent = texto;
    control.setAttribute('aria-label', `${texto} carga del ${fechaCorta(fila.fecha)} de ${fila.matricula}`);
    control.addEventListener('click', () => accion(fila, control));
    acciones.append(control);
  }

  const tr = document.createElement('tr');
  tr.append(...celdas, acciones);
  return tr;
}

function vaciarTabla() {
  filtroMostrado = null;
  $('tabla').removeAttribute('aria-busy');
  $('filas').replaceChildren();
  $('tabla').hidden = true;
  $('reintentar').hidden = true;
}

const filtroActual = () => normalizarMatricula($('filtro').value).replace(/[^A-Z0-9]/g, '');

async function cargarLista(aviso = '') {
  clearTimeout(esperaFiltro);
  const mio = ++pedido;
  const filtro = filtroActual();
  $('reintentar').hidden = true;
  if (filtro === filtroMostrado) {
    $('tabla').ariaBusy = 'true';
  } else {
    vaciarTabla();
    decir('estado-lista', 'Cargando…');
  }
  try {
    const { filas, hayMas } = await listar(filtro);
    if (mio !== pedido) return;
    $('filas').replaceChildren(...filas.map(filaDeTabla));
    $('tabla').hidden = !filas.length;
    $('tabla').removeAttribute('aria-busy');
    filtroMostrado = filas.length ? filtro : null;
    let mensaje = aviso;
    if (!filas.length) mensaje += filtro ? ' No hay cargas con esa matrícula.' : ' Todavía no hay cargas.';
    else if (hayMas) mensaje += ` Se muestran las ${MAXIMO} más nuevas; hay más. Filtrá por matrícula.`;
    decir('estado-lista', mensaje.trim());
  } catch (error) {
    if (mio !== pedido) return;
    registrar(error);
    vaciarTabla();
    decir('estado-lista', mensajeDeError(error), 'mal');
    $('reintentar').hidden = false;
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  }
}

$('reintentar').addEventListener('click', () => cargarLista());
$('filtro').addEventListener('input', () => {
  clearTimeout(esperaFiltro);
  pedido++; // la respuesta del filtro anterior ya no sirve
  if (filtroActual() !== filtroMostrado) {
    vaciarTabla();
    decir('estado-lista', 'Cargando…');
  }
  esperaFiltro = setTimeout(cargarLista, 300);
});

// Resumen

function pintarIndicadores(total) {
  const hayDatos = total && total.cargas > 0;
  $('total-cargas').textContent = hayDatos ? numero(total.cargas) : '—';
  $('total-litros').textContent = hayDatos ? numero(total.litros, 1) : '—';
  $('total-km').textContent = hayDatos && total.rendimiento !== null ? numero(total.km) : '—';
  $('total-rendimiento').textContent = hayDatos && total.rendimiento !== null ? rinde(total.rendimiento) : '—';
}

function itemDeResumen(fila) {
  const parte = (etiqueta, texto, clase = '') => {
    const elemento = document.createElement(etiqueta);
    elemento.className = clase;
    elemento.textContent = texto;
    return elemento;
  };
  const estado = etiquetaEstado(fila);
  const datos = parte('span', '', 'datos-carga');
  datos.append(
    parte('span', fila.km_recorridos == null ? '' : `${numero(fila.km_recorridos)} km`),
    parte('span', fila.litros == null ? '' : `${numero(fila.litros, 1)} l`),
    parte('span', fila.rendimiento == null ? '' : `${rinde(fila.rendimiento)} km/l`),
  );

  const item = document.createElement('li');
  item.append(
    parte('strong', fila.matricula),
    parte('span', fechaCorta(fila.fecha), 'suave'),
    parte('span', estado, estado === 'Revisar km' ? 'etiqueta revisar' : 'etiqueta'),
    datos,
  );
  return item;
}

function quitarEnlace() {
  $('planilla').hidden = true;
  $('planilla').removeAttribute('href');
}

function vaciarResumen() {
  pedidoResumen++;
  $('mes').textContent = '';
  pintarIndicadores(null);
  $('ultimas').replaceChildren();
  $('matriculas').replaceChildren();
  decir('estado-resumen');
  quitarEnlace();
}

async function cargarResumen() {
  const mio = ++pedidoResumen;
  const vigente = () => mio === pedidoResumen;
  const dia = hoy();

  // El enlace y las sugerencias son un extra: si fallan, no se avisa nada.
  enlacePlanilla().then((enlace) => {
    if (!vigente()) return;
    if (!enlace) return quitarEnlace();
    $('planilla').href = enlace;
    $('planilla').hidden = false;
  }).catch(() => vigente() && quitarEnlace());

  matriculasUsadas().then((matriculas) => {
    if (vigente()) $('matriculas').replaceChildren(...matriculas.map((matricula) => new Option(matricula)));
  }).catch(() => {});

  try {
    const [total, filas] = await Promise.all([resumenDelMes(dia), ultimas(5)]);
    if (!vigente()) return;
    $('mes').textContent = `${MESES[Number(dia.slice(5, 7)) - 1]} ${dia.slice(0, 4)}`;
    pintarIndicadores(total);
    $('ultimas').replaceChildren(...filas.map(itemDeResumen));
    decir('estado-resumen', filas.length ? '' : 'Todavía no hay cargas.');
  } catch (error) {
    if (!vigente()) return;
    registrar(error);
    pintarIndicadores(null);
    $('ultimas').replaceChildren();
    decir('estado-resumen', mensajeDeError(error), 'mal');
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  }
}

function refrescar(aviso) {
  cargarLista(aviso);
  cargarResumen();
}

$('ver-todas').addEventListener('click', () => {
  $('listado').scrollIntoView();
  $('listado-titulo').focus({ preventScroll: true });
});

// Inactividad. La marca se comparte entre pestañas; si localStorage falla, queda la de memoria.

function leerActividad() {
  let guardada = 0;
  try {
    guardada = Number(localStorage.getItem(ACTIVIDAD)) || 0;
  } catch { /* sin localStorage */ }
  return Math.max(guardada, ultimaActividad);
}

function marcarActividad() {
  ultimaActividad = Date.now();
  try {
    localStorage.setItem(ACTIVIDAD, String(ultimaActividad));
  } catch { /* sin localStorage */ }
}

// Devuelve true si la sesión está vencida por falta de uso (y la cierra).
function controlarInactividad() {
  if (!usuario || !inactiva(leerActividad(), Date.now())) return false;
  if (!cerrandoPorInactividad) {
    cerrandoPorInactividad = true;
    vaciar();
    mostrar('espera');
    decir('acceso', POR_INACTIVIDAD, 'ojo');
    avisoDeSalida = POR_INACTIVIDAD;
    cerrarSesion(POR_INACTIVIDAD).finally(() => {
      cerrandoPorInactividad = false;
      $('comprobar').hidden = !usuario;
    });
  }
  return true;
}

// Primero se controla: usar la app después de horas no revive una sesión vencida.
function huboActividad() {
  if (!usuario || controlarInactividad()) return;
  if (Date.now() - ultimaActividad > 60000) marcarActividad();
}

for (const tipo of ['pointerdown', 'keydown', 'input', 'wheel', 'touchstart']) {
  window.addEventListener(tipo, huboActividad, { capture: true, passive: true });
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) controlarInactividad();
});
setInterval(controlarInactividad, 60000);

// Sesión

function mostrar(vista) {
  $('ingreso').hidden = vista !== 'ingreso';
  $('app').hidden = vista !== 'app';
  $('listado').hidden = vista !== 'app' || !hayConfig;
  $('resumen').hidden = vista !== 'app' || !hayConfig;
  $('salir').hidden = !usuario;
  $('comprobar').hidden = true;
}

// No quedan datos a la vista ni en el formulario.
function vaciar() {
  epoca++;
  pedido++;
  clearTimeout(esperaFiltro);
  cortarLectura();
  limpiar();
  if (dialogo.open) dialogo.close();
  vaciarTabla();
  vaciarResumen();
  decir('estado-lista');
  $('filtro').value = '';
  $('ingreso').reset();
  verClave(false);
  decir('aviso-ingreso');
}

async function comprobarAcceso() {
  if (controlarInactividad()) return;
  if (!leerActividad()) marcarActividad();
  const miEpoca = epoca;
  mostrar('espera');
  decir('acceso', 'Cargando…');
  try {
    const habilitado = await estaHabilitado();
    if (miEpoca !== epoca) return;
    if (!habilitado) {
      decir('acceso', 'Tu usuario todavía no está habilitado.', 'ojo');
      return;
    }
    avisoDeSalida = '';
    decir('acceso');
    mostrar('app');
    refrescar();
  } catch (error) {
    if (miEpoca !== epoca) return;
    registrar(error);
    decir('acceso', mensajeDeError(error), 'mal');
    $('comprobar').hidden = false;
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  }
}

function cambioDeSesion(sesion) {
  const id = sesion?.user.id ?? null;
  if (id === usuario) return; // por ejemplo, se renovó el permiso
  const habia = Boolean(usuario);
  usuario = id;
  vaciar();
  if (id) {
    comprobarAcceso();
    return;
  }
  mostrar('ingreso');
  decir('acceso', avisoDeSalida || (habia && !salidaPedida ? 'Se cerró la sesión. Ingresá de nuevo.' : ''), 'ojo');
  salidaPedida = false;
  avisoDeSalida = '';
}

async function cerrarSesion(motivo) {
  salidaPedida = !motivo;
  try {
    await salir();
  } catch (error) {
    salidaPedida = false;
    registrar(error);
    decir('acceso', `No se pudo cerrar la sesión. ${mensajeDeError(error)}`, 'mal');
  }
}

$('salir').addEventListener('click', () => cerrarSesion());
$('comprobar').addEventListener('click', comprobarAcceso);

$('ingreso').addEventListener('submit', async (evento) => {
  evento.preventDefault();
  const mail = $('mail').value.trim();
  const clave = $('clave').value;
  if (!mail || !clave) {
    decir('aviso-ingreso', 'Ingresá el mail y la contraseña.', 'mal');
    $(mail ? 'clave' : 'mail').focus();
    return;
  }
  $('entrar').disabled = true;
  decir('aviso-ingreso', 'Ingresando…');
  marcarActividad(); // antes de entrar: una marca vieja no puede cerrar la sesión nueva
  try {
    await ingresar(mail, clave);
  } catch (error) {
    registrar(error);
    decir('aviso-ingreso', mensajeDeError(error), 'mal');
  } finally {
    $('entrar').disabled = false;
  }
});

function verClave(ver) {
  $('clave').type = ver ? 'text' : 'password';
  $('ver-clave').textContent = ver ? 'Ocultar' : 'Mostrar';
  $('ver-clave').setAttribute('aria-label', `${ver ? 'Ocultar' : 'Mostrar'} contraseña`);
}
$('ver-clave').addEventListener('click', () => verClave($('clave').type === 'password'));

$('fecha').max = hoy();
pintarBoton();
if (window.top !== window.self) {
  // GitHub Pages no permite cabeceras contra iframes: adentro de otra página no se inicia.
  decir('acceso', 'Por seguridad, la app no funciona dentro de otra página. Abrila directo en el navegador.', 'mal');
} else if (hayConfig) {
  decir('acceso', 'Cargando…');
  alCambiarSesion(cambioDeSesion);
} else {
  mostrar('app');
  decir('acceso', 'Falta conectar la base de datos. Podés leer facturas, pero todavía no se pueden guardar.', 'ojo');
}
