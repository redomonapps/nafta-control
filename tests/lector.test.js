import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraerDatos, numeroKm, numeroLitros } from '../lector.js';

// Factura inventada.
const MUESTRA = `ESTACION EJEMPLO SRL
CALLE FALSA 123
Teléfono:
RUC 210000000019
EFACTURA
A 1234567 Pago: Credito
RUT COMPRADOR
210000000027
Compra ID:
Cliente
Nombre : TRANSPORTES EJEMPLO SAS
Direccion: CALLE 1
Vencimiento: 25/12/2026
Fecha: 21/12/2026 Moneda: UYU
Producto Cant. Precio Monto
GASOIL 50 - S 200.500 60,00 12030.00
TOTAL: 12030.00
ADENDA
Hora: 19:12
Matricula: ABC1234
Km: 150300
Chofer: JUAN
Despacho: GASOIL 50 - S (45 19:11) Lts.: 200,50
calculoKmts: 3.00000 kmts/ltr
Fecha de vencimiento:
08/11/2028`;

const ESPERADO = {
  estacion: 'ESTACION EJEMPLO SRL',
  rutEstacion: '210000000019',
  factura: 'A 1234567',
  fecha: '2026-12-21',
  matricula: 'ABC1234',
  km: 150300,
  litros: 200.5,
  chofer: 'JUAN',
};

const VACIO = Object.fromEntries(Object.keys(ESPERADO).map((clave) => [clave, null]));
const con = (viejo, nuevo) => extraerDatos(MUESTRA.replace(viejo, nuevo));

test('muestra completa', () => {
  assert.deepEqual(extraerDatos(MUESTRA), ESPERADO);
});

test('texto vacío', () => {
  assert.deepEqual(extraerDatos(''), VACIO);
});

test('los vencimientos no son la fecha', () => {
  assert.equal(con('Fecha: 21/12/2026 Moneda: UYU', '').fecha, null);
});

test('calculoKmts no son los km', () => {
  assert.equal(con('Km: 150300', '').km, null);
});

test('un campo vacío no toma la línea siguiente', () => {
  assert.equal(con('Chofer: JUAN', 'Chofer:').chofer, null);
  assert.equal(con('Chofer: JUAN', 'Chofer: ').chofer, null);
  assert.equal(con('Matricula: ABC1234', 'Matricula:').matricula, null);
  assert.equal(con('Km: 150300', 'Km:').km, null);
});

test('chofer con otra etiqueta en la misma línea', () => {
  assert.equal(con('Chofer: JUAN', 'Chofer: JUAN PEREZ Hora: 10:00').chofer, 'JUAN PEREZ');
  assert.equal(con('Chofer: JUAN', 'Chofer: Hora: 10:00').chofer, null);
});

test('el RUC es el del emisor', () => {
  assert.equal(con('RUC 210000000019', '').rutEstacion, null);
});

test('sin el encabezado esperado no se adivina la estación', () => {
  assert.equal(extraerDatos('Un texto cualquiera\nsin factura').estacion, null);
});

test('matrícula con tilde, espacios, guiones y minúsculas', () => {
  for (const linea of ['Matrícula: ABC 1234', 'Matricula: abc-1234', 'Matri\u0301cula: ABC1234']) {
    assert.equal(con('Matricula: ABC1234', linea).matricula, 'ABC1234', linea);
  }
});

test('fecha inexistente', () => {
  for (const fecha of ['31/02/2026', '29/02/2027', '10/13/2026', '00/12/2026']) {
    assert.equal(con('Fecha: 21/12/2026', `Fecha: ${fecha}`).fecha, null, fecha);
  }
  assert.equal(con('Fecha: 21/12/2026', 'Fecha: 29/02/2028').fecha, '2028-02-29');
});

test('sin adenda usa la cantidad del detalle', () => {
  assert.equal(con('Lts.: 200,50', '').litros, 200.5);
});

test('litros ambiguos quedan en null', () => {
  const sinAdenda = MUESTRA.replace('Lts.: 200,50', '');
  const dosLineas = sinAdenda.replace('TOTAL:', 'GASOIL 10 - S 50.000 62,00 3100.00\nTOTAL:');
  assert.equal(extraerDatos(dosLineas).litros, null);
  assert.equal(con('calculoKmts', 'Despacho: GASOIL Lts.: 10,00\ncalculoKmts').litros, null);
});

test('formatos de litros', () => {
  const casos = [['187,25', 187.25], ['187.250', 187.25], ['1.187,25', 1187.25], ['1,187.25', 1187.25], ['300', 300]];
  for (const [entrada, salida] of casos) {
    assert.equal(numeroLitros(entrada), salida, entrada);
    assert.equal(con('Lts.: 200,50', `Lts.: ${entrada}`).litros, salida, entrada);
  }
  for (const entrada of ['', '0', 'abc', '1.187.250', '-5', '12,']) {
    assert.equal(numeroLitros(entrada), null, entrada);
  }
});

test('formatos de km', () => {
  for (const entrada of ['150751', '150.751', '150,751']) {
    assert.equal(numeroKm(entrada), 150751, entrada);
    assert.equal(con('Km: 150300', `Km: ${entrada}`).km, 150751, entrada);
  }
  for (const entrada of ['', '0', '1.5', '150751,5', '-3']) {
    assert.equal(numeroKm(entrada), null, entrada);
  }
});
