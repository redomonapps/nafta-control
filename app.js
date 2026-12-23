import {
  extraerDatos, leerPdf, numeroKm, numeroLitros,
  MAXIMO, hayConfig, alCambiarSesion, ingresar, salir, estaHabilitado, listar, guardar, borrar,
  mensajeDeError, sesionVencida, normalizarMatricula, armarFila, etiquetaEstado,
  resumenDelMes, matriculasUsadas, enlacePlanilla, cargasHasta, compararCarga, inactiva,
  verCarga, camionesVisibles, peoresCamiones, ordenarFacturas, tituloDeTanda,
  pendientesDeMail, pdfDeMail, resolverMail, avisoDeMail,
} from './datos.js';

const $ = (id) => document.getElementById(id);
const formulario = $('formulario');
const archivo = $('archivo');
const panel = $('carga');
const CAMPOS = ['matricula', 'fecha', 'km', 'litros', 'estacion', 'factura', 'chofer'];
const NO_EN_INICIAL = ['estacion', 'factura', 'litros'];
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Setiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ACTIVIDAD = 'redomon.actividad';
const POR_INACTIVIDAD = 'Se cerró la sesión por inactividad. Ingresá de nuevo.';
const dialogo = $('confirmar');
const NO_ES_PDF = 'Ese archivo no es un PDF. Elegí otro o completá los datos a mano.';
const SIN_TEXTO = 'El PDF no tiene texto (parece escaneado). Completá los datos a mano.';
const ILEGIBLE = 'No pudimos leer el PDF (puede estar dañado o protegido). Completá los datos a mano.';
const EN_CURSO = 'Terminá con estas facturas antes de sumar otras.';

let turno = 0; // solo vale la respuesta de la última factura elegida
let version = 0; // cambia cada vez que se vacía el formulario
let epoca = 0; // cambia con cada sesión
let pedido = 0; // solo vale el último listado pedido
let hayDatosDeFactura = false;
let origen = {}; // RUT y estación de la factura leída o de la carga que se edita
let editando = null;
let leyendo = false;
let guardando = false;
let descartando = false;
let pedidoMail = 0; // solo vale la última consulta de la bandeja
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
let tituloGuardada = '';
const marcadas = new Set(); // ids de las cargas recién guardadas
let mostrada = null; // id de la carga que muestra el paso «guardada»
// Varias facturas elegidas juntas; null con una sola. Lo que termina tarde compara que siga siendo la misma.
let tanda = null;
let camiones = [];
let todosLosCamiones = false;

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

function crear(etiqueta, texto = '', clase = '') {
  const elemento = document.createElement(etiqueta);
  elemento.className = clase;
  elemento.textContent = texto;
  return elemento;
}

// El número grande con su unidad.
function resultado(valor) {
  const linea = crear('p', '', 'res');
  linea.append(crear('span', rinde(valor), 'g'), ' km por litro');
  return linea;
}

function pintarTitulo() {
  const titulos = {
    inicio: tanda ? 'Leyendo las facturas' : 'Cargá una factura',
    revisar: editando !== null ? 'Editar carga' : hayDatosDeFactura ? 'Revisá los datos' : 'Cargá los datos',
    guardada: tituloGuardada,
  };
  $('titulo-carga').textContent = titulos[panel.dataset.paso];
}

// Único lugar donde cambia el paso del panel. `foco`: el control a enfocar, o false para no moverlo.
function irAPaso(paso, foco) {
  const cambia = panel.dataset.paso !== paso;
  panel.dataset.paso = paso;
  const guardada = paso === 'guardada';
  $('soltar').textContent = guardada ? 'Soltá las siguientes acá' : 'Soltá uno o varios PDF acá';
  $('elegir').textContent = guardada ? 'Cargar más facturas' : 'Elegir PDF';
  pintarTitulo();
  if (foco === false || (!cambia && !foco)) return;
  panel.scrollTop = 0;
  // En pantallas chicas el panel está arriba de todo.
  if (!window.matchMedia('(min-width: 62rem)').matches) window.scrollTo(0, 0);
  (foco || $('titulo-carga')).focus({ preventScroll: true });
}

function anotar(nombre, mensaje = '', tipo = '') {
  const nota = $(`${nombre}-error`);
  nota.textContent = mensaje;
  nota.className = `nota ${tipo}`;
  if (tipo === 'error') $(nombre).setAttribute('aria-invalid', 'true');
  else $(nombre).removeAttribute('aria-invalid');
}

function pintarBoton() {
  const ocupado = guardando || descartando;
  $('guardar').disabled = !hayConfig || leyendo || ocupado;
  const quedan = tanda !== null && tanda.indice < tanda.cola.length - 1;
  $('guardar').textContent = guardando ? 'Guardando…'
    : editando !== null ? 'Guardar cambios' : quedan ? 'Guardar y seguir' : 'Guardar';
  $('cancelar').disabled = ocupado;
  $('cancelar').textContent = tanda ? 'Saltear' : 'Cancelar';
  $('terminar').hidden = !tanda;
  $('terminar').disabled = ocupado;
  $('descartar').hidden = !(tanda && !tanda.leyendo && tanda.cola[tanda.indice]?.mailId);
  $('descartar').disabled = ocupado;
  panel.dataset.tanda = !tanda ? '' : tanda.leyendo ? 'leyendo' : 'revisando';
  $('cola').hidden = !tanda || tanda.leyendo;
  $('editando-detalle').hidden = editando === null;
  pintarTitulo();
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
  $('calculo').replaceChildren();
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
    if (!anterior) {
      partes.push(crear('p', 'No hay una carga anterior de este camión: falta la carga inicial.', 'estado ojo'));
    } else if (carga.km > anterior.km) {
      const km = carga.km - anterior.km;
      if (litros) partes.push(resultado(km / litros));
      partes.push(crear('p', `${numero(km)} km desde el ${fechaCorta(anterior.fecha)}`));
    }
    if (mayor) {
      partes.push(crear('p', `Revisá los km: la carga del ${fechaCorta(mayor.fecha)} tiene ${numero(mayor.km)} km.`, 'estado ojo'));
    }
    $('calculo').replaceChildren(...partes);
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

const esPdf = (elegido) => elegido.type === 'application/pdf' || /\.pdf$/i.test(elegido.name);

function avisarLectura(faltan) {
  if (faltan.length) {
    const nombres = faltan.map((nombre) => $(nombre).labels[0].textContent).join(', ');
    avisar(`Factura leída, pero falta completar: ${nombres}.`, 'ojo');
  } else {
    avisar('Factura leída. Revisá que los datos estén bien.', 'bien');
  }
}

function recibir(elegidos) {
  if (guardando || !elegidos.length) return;
  if (tanda) decir('aviso-tanda', EN_CURSO, 'ojo');
  else if (elegidos.length > 1) cargarVarias(elegidos);
  else cargar(elegidos[0]);
}

async function cargar(elegido) {
  if (!esPdf(elegido)) {
    avisar(NO_ES_PDF, 'mal');
    return;
  }
  cortarLectura();
  desmarcar();
  const mio = turno;
  // Que no queden datos de la factura anterior ni de la carga que se editaba
  // (nunca se pisa con otra factura). Lo escrito a mano se respeta.
  if (hayDatosDeFactura || editando !== null) limpiar();
  origen = {};
  decir('aviso-formulario');
  if (panel.dataset.paso === 'guardada') irAPaso('inicio', false);

  avisar('Leyendo la factura…');
  leyendo = true;
  pintarBoton();
  try {
    const texto = await leerPdf(elegido);
    if (mio !== turno) return;
    if (!texto.trim()) {
      avisar(SIN_TEXTO, 'mal');
      irAPaso('revisar');
      return;
    }
    const faltan = completar(extraerDatos(texto));
    irAPaso('revisar');
    avisarLectura(faltan);
  } catch (error) {
    if (mio !== turno) return;
    registrar(error);
    avisar(ILEGIBLE, 'mal');
    irAPaso('revisar');
  } finally {
    if (mio === turno) {
      leyendo = false;
      pintarBoton();
    }
  }
}

function cargarVarias(elegidos) {
  cargarTanda(
    elegidos.filter(esPdf).map((elegido) => ({ nombre: elegido.name, leer: () => elegido })),
    elegidos.filter((f) => !esPdf(f)).map(({ name }) => ({ nombre: name, motivo: 'No es un PDF.' })),
  );
}

// Varias facturas: primero se leen todas y después se revisan de a una.
// Cada una trae `leer` (da el PDF, o null si ya no está) y `mailId` si vino por mail.
// En la cola quedan el nombre y lo leído, nunca el archivo.
async function cargarTanda(facturas, sinCargar = []) {
  cortarLectura();
  desmarcar();
  const mia = {
    total: facturas.length + sinCargar.length,
    cola: facturas.map(({ nombre, mailId }) => ({ nombre, mailId, datos: null, problema: '', error: null })),
    sinCargar,
    guardadas: 0,
    indice: 0,
    leyendo: true,
  };
  tanda = mia;
  leyendo = true;
  mostrada = null;
  limpiar();
  $('guardada').replaceChildren();
  irAPaso('inicio', $('titulo-carga'));

  const leidas = [...mia.cola];
  for (const [i, { leer }] of facturas.entries()) {
    avisar(`Leyendo ${i + 1} de ${facturas.length}…`);
    let pdf;
    try {
      pdf = await leer();
    } catch (error) {
      if (mia !== tanda) return;
      registrar(error);
      leidas[i].error = mensajeDeError(error); // sigue pendiente
      if (sesionVencida(error)) return cerrarSesion(mensajeDeError(error));
      continue;
    }
    if (mia !== tanda) return;
    if (!pdf) {
      leidas[i].error = 'Ya la revisó otra persona.';
      continue;
    }
    try {
      const texto = await leerPdf(pdf);
      if (mia !== tanda) return;
      if (texto.trim()) leidas[i].datos = extraerDatos(texto);
      else leidas[i].problema = SIN_TEXTO;
    } catch (error) {
      if (mia !== tanda) return;
      registrar(error);
      leidas[i].problema = ILEGIBLE;
    }
  }
  // Las que no se pudieron traer no se revisan.
  mia.sinCargar.push(...leidas.filter((f) => f.error).map(({ nombre, error }) => ({ nombre, motivo: error })));
  mia.cola = ordenarFacturas(leidas.filter((f) => !f.error));
  mia.leyendo = false;
  leyendo = false;
  mostrarSiguiente();
}

function mostrarSiguiente() {
  const actual = tanda.cola[tanda.indice];
  if (!actual) {
    terminarTanda();
    return;
  }
  limpiar();
  const faltan = actual.datos ? completar(actual.datos) : [];
  $('cola-numero').textContent = `Factura ${tanda.indice + 1} de ${tanda.cola.length}`;
  $('cola-archivo').textContent = actual.nombre;
  if (actual.problema) avisar(actual.problema, 'mal');
  else avisarLectura(faltan);
  irAPaso('revisar', $('titulo-carga'));
}

function vaciarTanda() {
  tanda = null;
  $('cola-numero').textContent = '';
  $('cola-archivo').textContent = '';
  decir('aviso-tanda');
}

// Fin de la tanda, completa o cortada: lo que no se guardó se lista con su motivo.
function terminarTanda() {
  const { cola, indice, sinCargar, guardadas, total } = tanda;
  const faltantes = [
    ...sinCargar,
    ...cola.slice(indice).map(({ nombre, error }) => ({ nombre, motivo: error ?? 'Sin revisar' })),
  ];
  vaciarTanda();
  cortarLectura();
  limpiar();
  mostrada = null;

  $('guardada').replaceChildren();
  if (faltantes.length) {
    const lista = crear('ul');
    lista.tabIndex = 0; // para poder recorrerla con el teclado
    lista.setAttribute('aria-label', 'Facturas sin cargar');
    lista.append(...faltantes.map(({ nombre, motivo }) => {
      const item = crear('li');
      item.append(crear('span', nombre), crear('span', motivo));
      return item;
    }));
    $('guardada').append(crear('p', 'Sin cargar:'), lista);
  }
  tituloGuardada = tituloDeTanda(guardadas, total);
  irAPaso('guardada', $('titulo-carga'));
  cargarPendientes(); // las salteadas vuelven al aviso
}

// Bandeja de mail

function pintarMail(cuantas) {
  const texto = cuantas ? avisoDeMail(cuantas) : '';
  // Reescribir el mismo texto haría que el lector de pantalla lo repita.
  if ($('mail-texto').textContent !== texto) $('mail-texto').textContent = texto;
  $('mail').hidden = !cuantas;
}

async function cargarPendientes() {
  const mio = ++pedidoMail;
  try {
    const pendientes = await pendientesDeMail();
    if (mio === pedidoMail) pintarMail(pendientes.length);
  } catch (error) {
    if (mio !== pedidoMail) return;
    registrar(error); // es un extra: si falla, no se muestra nada
    pintarMail(0);
  }
}

// Consultar no cuenta como actividad: no toca la marca de inactividad.
function mirarMail() {
  if (document.hidden || !usuario || $('app').hidden || controlarInactividad()) return;
  cargarPendientes();
}
setInterval(mirarMail, 5 * 60000);

async function traerDeMail(id) {
  const bytes = await pdfDeMail(id);
  return bytes && new Blob([bytes]);
}

$('revisar-mail').addEventListener('click', async () => {
  const boton = $('revisar-mail');
  if (boton.disabled || tanda || guardando) return;
  boton.disabled = true;
  pedidoMail++; // una consulta anterior ya no sirve
  const miEpoca = epoca;
  const miTurno = turno;
  const miVersion = version;
  // Mientras se espera se puede elegir un archivo, editar una carga o salir.
  const vigente = () => miEpoca === epoca && miTurno === turno && miVersion === version && !tanda;
  try {
    const pendientes = await pendientesDeMail(); // la lista a la vista puede ser vieja
    if (!vigente()) return;
    pintarMail(pendientes.length);
    if (!pendientes.length) {
      $('titulo-carga').focus({ preventScroll: true });
      return;
    }
    cargarTanda(pendientes.map(({ id, nombre }) => ({ nombre, mailId: id, leer: () => traerDeMail(id) })));
  } catch (error) {
    if (!vigente()) return;
    registrar(error);
    avisar(mensajeDeError(error), 'mal');
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  } finally {
    boton.disabled = false;
  }
});

$('descartar').addEventListener('click', async (evento) => {
  if (!tanda || guardando || descartando || evento.detail > 1) return;
  const mia = tanda;
  const factura = mia.cola[mia.indice];
  const sigue = () => mia === tanda && mia.cola[mia.indice] === factura;
  const si = await confirmar({
    titulo: '¿Descartar esta factura?',
    detalle: factura.nombre,
    nota: 'No vuelve a aparecer en la app. El mail original no se borra.',
    boton: 'Descartar',
  });
  if (!si || !sigue()) return;
  decir('aviso-formulario');
  descartando = true;
  pintarBoton();
  try {
    await resolverMail(factura.mailId);
    if (!sigue()) return;
    mia.sinCargar.push({ nombre: factura.nombre, motivo: 'Descartada' });
    mia.indice++;
    decir('aviso-tanda');
    mostrarSiguiente();
  } catch (error) {
    if (!sigue()) return;
    registrar(error);
    decir('aviso-formulario', mensajeDeError(error), 'mal');
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  } finally {
    descartando = false;
    pintarBoton();
  }
});

archivo.addEventListener('change', () => {
  const elegidos = [...archivo.files]; // copia: vaciar el input vacía la lista
  archivo.value = ''; // así se puede volver a elegir el mismo
  recibir(elegidos);
});

// Un archivo soltado en cualquier parte nunca lo abre el navegador; con la app a la vista, se carga.
const traeArchivos = (evento) => evento.dataTransfer?.types.includes('Files');
const recibeArchivos = () => !$('app').hidden && !guardando && !dialogo.open;

window.addEventListener('dragover', (evento) => {
  if (!traeArchivos(evento)) return;
  evento.preventDefault();
  const recibe = recibeArchivos();
  evento.dataTransfer.dropEffect = recibe ? 'copy' : 'none';
  panel.classList.toggle('encima', recibe && !tanda);
});

window.addEventListener('dragleave', (evento) => {
  if (!evento.relatedTarget) panel.classList.remove('encima');
});

window.addEventListener('drop', (evento) => {
  if (!traeArchivos(evento)) return;
  evento.preventDefault();
  panel.classList.remove('encima');
  if (recibeArchivos()) recibir([...evento.dataTransfer.files]);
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
  const eraEdicion = editando !== null;
  const mia = tanda;
  const mailId = mia?.cola[mia.indice].mailId;
  try {
    const id = await guardar(fila, editando);
    // La carga ya está: si sacarla de la bandeja falla, no es un error de guardado.
    if (mailId) await resolverMail(mailId).catch(registrar);
    if (miEpoca !== epoca || mia !== tanda) return;
    if (!mia) marcadas.clear();
    marcadas.add(id);
    if (mia) {
      mia.guardadas++;
      mia.indice++;
      decir('aviso-tanda', `Guardada: ${fila.matricula} del ${fechaCorta(fila.fecha)}.`, 'bien');
      mostrarSiguiente();
    } else if (miVersion === version) { // si se abrió otra carga, el formulario ya es de ella
      limpiar();
      if (!leyendo) avisar('');
      mostrarGuardada(id, fila.matricula, eraEdicion);
    } else {
      decir('aviso-formulario', 'Se guardó la carga anterior.', 'bien');
    }
    refrescar();
  } catch (error) {
    if (miEpoca !== epoca || mia !== tanda) return;
    registrar(error);
    const motivo = mensajeDeError(error);
    if (mia) mia.cola[mia.indice].error = motivo;
    const donde = panel.dataset.paso === 'revisar' ? 'aviso-formulario' : 'estado';
    decir(donde, miVersion === version ? motivo : `No se guardó la carga anterior. ${motivo}`, 'mal');
    if (sesionVencida(error)) cerrarSesion(motivo);
  } finally {
    guardando = false;
    $('datos').disabled = false;
    pintarBoton();
  }
});

// Paso «guardada»: la carga ya está; los números son un extra y si fallan no se avisa.
async function mostrarGuardada(id, matricula, eraEdicion) {
  const miEpoca = epoca;
  const miVersion = version;
  mostrada = id;
  const chapita = crear('p');
  chapita.append(crear('span', matricula, 'mat'));
  $('guardada').replaceChildren(chapita);
  tituloGuardada = eraEdicion ? 'Cambios guardados' : 'Carga guardada';
  irAPaso('guardada');

  try {
    const carga = await verCarga(id);
    if (!carga || miEpoca !== epoca || miVersion !== version) return;
    if (carga.rendimiento == null) {
      $('guardada').append(crear('p', etiquetaEstado(carga), 'sin-rinde'));
    } else {
      $('guardada').append(
        resultado(carga.rendimiento),
        crear('p', `${numero(carga.km_recorridos)} km con ${numero(carga.litros)} litros`),
      );
    }
  } catch (error) {
    registrar(error);
  }
}

// El segundo clic de un doble clic no puede guardar ni saltear la factura siguiente, sin revisar.
$('guardar').addEventListener('click', (evento) => {
  if (evento.detail > 1) evento.preventDefault();
});

$('cancelar').addEventListener('click', (evento) => {
  if (tanda) {
    if (guardando || descartando || evento.detail > 1) return;
    const { nombre, problema, error } = tanda.cola[tanda.indice];
    tanda.sinCargar.push({ nombre, motivo: error ?? (problema ? 'No se pudo leer' : 'Salteada') });
    tanda.indice++;
    decir('aviso-tanda');
    mostrarSiguiente();
    return;
  }
  cortarLectura();
  limpiar();
  irAPaso('inicio');
});

$('terminar').addEventListener('click', () => {
  if (tanda && !guardando && !descartando) terminarTanda();
});

$('a-mano').addEventListener('click', () => {
  if (tanda) return;
  cortarLectura();
  limpiar();
  desmarcar();
  irAPaso('revisar', $('matricula'));
});

// Listado

function desmarcar() {
  marcadas.clear();
  for (const fila of $('filas').querySelectorAll('.nueva')) fila.classList.remove('nueva');
}

function editar(fila) {
  if ($('tabla').ariaBusy === 'true') return; // las filas a la vista pueden ser viejas
  if (tanda) {
    decir('aviso-tanda', EN_CURSO, 'ojo');
    return;
  }
  cortarLectura(); // una lectura pendiente no puede escribir sobre la carga editada
  limpiar();
  desmarcar();
  editando = fila.id;
  escribir(fila);
  $('es_inicial').checked = fila.es_inicial;
  aplicarObligatorios();
  origen = { rut: fila.rut_estacion, estacion: fila.estacion };
  $('editando-detalle').textContent = `Estás editando la carga del ${fechaCorta(fila.fecha)} de ${fila.matricula} (${numero(fila.km)} km).`;
  pintarBoton();
  programarCalculo();
  irAPaso('revisar', $('matricula'));
}

function confirmar({ titulo, detalle, nota, boton }) {
  if (dialogo.open) return Promise.resolve(false);
  $('confirmar-titulo').textContent = titulo;
  $('confirmar-detalle').textContent = detalle;
  $('confirmar-nota').textContent = nota;
  $('confirmar-si').textContent = boton;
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
  const si = await confirmar({
    titulo: '¿Borrar esta carga?',
    detalle: `Carga del ${fechaCorta(fila.fecha)} de ${fila.matricula}: ${numero(fila.km)} km${litros}.`,
    nota: 'No se puede deshacer.',
    boton: 'Borrar',
  });
  if (!si || miEpoca !== epoca) return;
  control.disabled = true;
  try {
    await borrar(fila.id);
    if (miEpoca !== epoca) return;
    if (editando === fila.id) {
      limpiar();
      irAPaso('inicio', false);
    } else if (panel.dataset.paso === 'guardada' && mostrada === fila.id) {
      irAPaso('inicio', false);
    }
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
  // Las clases «unidad» solo se ven en pantallas angostas, donde no hay encabezados de columna.
  const unidad = (texto) => crear('span', texto, 'unidad');
  const celda = (clase, ...partes) => {
    const td = crear('td', '', clase);
    td.setAttribute('role', 'cell');
    td.append(...partes);
    return td;
  };

  const camion = crear('span', fila.matricula, 'mat');
  const recorridos = crear('span');
  if (fila.km_recorridos != null) recorridos.append(numero(fila.km_recorridos), unidad(' km'));
  const odometro = crear('small');
  odometro.append(unidad('odómetro '), `${numero(fila.km)} km`);
  const litros = fila.litros == null ? [] : [numero(fila.litros), unidad(' litros')];
  const rendimiento = fila.rendimiento == null ? ['—'] : [crear('b', rinde(fila.rendimiento)), unidad(' km/l')];

  const acciones = celda('acciones');
  for (const [texto, accion] of [['Editar', editar], ['Borrar', eliminar]]) {
    const control = crear('button', texto, 'secundario');
    control.type = 'button';
    control.setAttribute('aria-label', `${texto} carga del ${fechaCorta(fila.fecha)} de ${fila.matricula}`);
    control.addEventListener('click', () => accion(fila, control));
    acciones.append(control);
  }

  const tr = crear('tr', '', marcadas.has(fila.id) ? 'nueva' : '');
  tr.setAttribute('role', 'row');
  tr.append(
    celda('fecha', fechaCorta(fila.fecha)),
    celda('camion', camion),
    celda('estacion', fila.estacion ?? '—', crear('small', fila.chofer ?? '')),
    fila.factura ? celda('factura', unidad('Factura '), fila.factura) : celda('factura vacia', '—'),
    celda('recorridos', recorridos, odometro, crear('span', estado, estado === 'Revisar km' ? 'etiqueta revisar' : 'etiqueta')),
    celda('litros', ...litros),
    celda('rinde', ...rendimiento),
    acciones,
  );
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

const cuantos = (n, unidad) => `${numero(n, 1)} ${unidad}${n === 1 ? '' : 's'}`;

function filaDeCamion(camion, mejor, peores) {
  const barra = crear('i');
  barra.style.width = `${(camion.rendimiento / mejor) * 100}%`;
  const via = crear('span', '', 'via');
  via.setAttribute('aria-hidden', 'true');
  via.append(barra);
  const item = crear('li', '', peores.includes(camion.matricula) ? 'cam peor' : 'cam');
  item.append(crear('span', camion.matricula, 'mat'), via, crear('b', rinde(camion.rendimiento)));
  return item;
}

function pintarCamiones() {
  const peores = peoresCamiones(camiones);
  $('camiones').replaceChildren(...camionesVisibles(camiones, todosLosCamiones)
    .map((camion) => filaDeCamion(camion, camiones[0].rendimiento, peores)));
  $('ver-camiones').hidden = camionesVisibles(camiones).length === camiones.length;
  $('ver-camiones').textContent = todosLosCamiones ? 'Ver menos' : `Ver los ${camiones.length} camiones`;
  $('ver-camiones').setAttribute('aria-expanded', String(todosLosCamiones));
}

$('ver-camiones').addEventListener('click', () => {
  todosLosCamiones = !todosLosCamiones;
  pintarCamiones();
});

// Sin `total` (sin datos todavía o con error) queda vacío.
function pintarResumen(total) {
  const hayRendimiento = total != null && total.rendimiento !== null;
  $('total-rendimiento').hidden = !hayRendimiento;
  $('total-rendimiento').textContent = hayRendimiento ? rinde(total.rendimiento) : '';
  $('total-texto').textContent = !total ? '' : hayRendimiento
    ? 'km por litro, toda la flota'
    : 'El promedio aparece cuando un camión tiene dos cargas para comparar.';
  const partes = total?.cargas ? [cuantos(total.cargas, 'carga'), cuantos(total.litros, 'litro')] : [];
  if (partes.length && total.km) partes.push(`${numero(total.km)} km`);
  $('total-detalle').textContent = partes.join(' · ');
  camiones = total?.camiones ?? [];
  pintarCamiones();
}

function quitarEnlace() {
  $('planilla').hidden = true;
  $('planilla').removeAttribute('href');
}

function vaciarResumen() {
  pedidoResumen++;
  $('mes').textContent = '';
  todosLosCamiones = false;
  pintarResumen(null);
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
    const total = await resumenDelMes(dia);
    if (!vigente()) return;
    $('mes').textContent = `${MESES[Number(dia.slice(5, 7)) - 1]} ${dia.slice(0, 4)}`;
    pintarResumen(total);
    decir('estado-resumen');
  } catch (error) {
    if (!vigente()) return;
    registrar(error);
    pintarResumen(null);
    decir('estado-resumen', mensajeDeError(error), 'mal');
    if (sesionVencida(error)) cerrarSesion(mensajeDeError(error));
  }
}

function refrescar(aviso) {
  cargarLista(aviso);
  cargarResumen();
  cargarPendientes();
}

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
  mirarMail();
  if (!document.hidden) controlarInactividad();
});
setInterval(controlarInactividad, 60000);

// Sesión

function mostrar(vista) {
  document.body.dataset.vista = vista;
  $('ingreso').hidden = vista !== 'ingreso';
  $('app').hidden = vista !== 'app';
  $('tablero').hidden = vista !== 'app' || !hayConfig;
  $('salir').hidden = !usuario;
  $('comprobar').hidden = true;
}

// No quedan datos a la vista ni en el formulario.
function vaciar() {
  epoca++;
  pedido++;
  pedidoMail++;
  pintarMail(0);
  $('revisar-mail').disabled = false;
  clearTimeout(esperaFiltro);
  vaciarTanda();
  cortarLectura();
  limpiar();
  marcadas.clear();
  mostrada = null;
  $('guardada').replaceChildren();
  irAPaso('inicio', false);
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
  const user = $('user').value.trim();
  const clave = $('clave').value;
  if (!user || !clave) {
    decir('aviso-ingreso', 'Ingresá el user y la contraseña.', 'mal');
    $(user ? 'clave' : 'user').focus();
    return;
  }
  $('entrar').disabled = true;
  decir('aviso-ingreso', 'Ingresando…');
  marcarActividad(); // antes de entrar: una marca vieja no puede cerrar la sesión nueva
  try {
    await ingresar(user, clave);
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
