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
  const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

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
