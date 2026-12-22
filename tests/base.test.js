import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  armarFila, compararCarga, enlaceValido, etiquetaEstado, inactiva, limitesDelMes, mensajeDeError, resumir, sesionVencida,
} from '../base.js';

const repetida = (indice) => ({ code: '23505', message: `duplicate key value violates unique constraint "${indice}"` });

test('mensajes de error', () => {
  const casos = [
    [{ code: 'invalid_credentials' }, /no son correctos/],
    [{ message: 'Invalid login credentials' }, /no son correctos/],
    [repetida('surtidas_rut_factura_uniq'), /factura ya está cargada/],
    [repetida('surtidas_estacion_factura_uniq'), /factura ya está cargada/],
    [repetida('surtidas_inicial_por_matricula_uniq'), /primera carga/],
    [{ code: '42501' }, /permiso/],
    [{ code: 'PGRST303', message: 'JWT expired' }, /sesión venció/],
    [{ name: 'AuthSessionMissingError' }, /sesión venció/],
    [{ message: 'TypeError: Failed to fetch', code: '' }, /Sin conexión/],
    [{ name: 'AuthRetryableFetchError', message: '' }, /Sin conexión/],
    [{ code: 'no_existe' }, /ya no existe/],
    [repetida('otro_indice'), /Algo salió mal/],
    [null, /Algo salió mal/],
  ];
  for (const [error, esperado] of casos) assert.match(mensajeDeError(error), esperado);
  assert.equal(sesionVencida({ code: 'PGRST301' }), true);
  assert.equal(sesionVencida({ code: '42501' }), false);
});

const VALORES = {
  estacion: '  Estación Ejemplo ', factura: ' A 1234567 ', fecha: '2026-12-21',
  matricula: 'abc-1234', km: '150.300', litros: '200,5', chofer: '   ',
};
const origen = { rut: '210000000019', estacion: 'Estación Ejemplo' };

test('arma la fila a guardar', () => {
  assert.deepEqual(armarFila(VALORES, { origen }), {
    es_inicial: false, estacion: 'Estación Ejemplo', rut_estacion: '210000000019', factura: 'A 1234567',
    fecha: '2026-12-21', matricula: 'ABC1234', km: 150300, litros: 200.5, chofer: null,
  });
});

test('el RUT no se guarda si cambió o quedó vacía la estación', () => {
  assert.equal(armarFila({ ...VALORES, estacion: 'Otra' }, { origen }).rut_estacion, null);
  assert.equal(armarFila({ ...VALORES, estacion: '' }, { origen }).rut_estacion, null);
  assert.equal(armarFila(VALORES).rut_estacion, null);
  // La factura no traía nombre: completarlo no descarta el RUT.
  assert.equal(armarFila(VALORES, { origen: { rut: origen.rut, estacion: null } }).rut_estacion, origen.rut);
});

test('primera carga con los opcionales vacíos', () => {
  const fila = armarFila({ ...VALORES, estacion: '', factura: ' ', litros: '' }, { esInicial: true });
  assert.equal(fila.es_inicial, true);
  assert.deepEqual([fila.estacion, fila.factura, fila.litros], [null, null, null]);
});

test('etiqueta de estado', () => {
  assert.equal(etiquetaEstado({ es_inicial: true, km_recorridos: null }), 'Punto de partida');
  assert.equal(etiquetaEstado({ es_inicial: false, km_recorridos: null }), 'Falta carga anterior');
  assert.equal(etiquetaEstado({ es_inicial: false, km_recorridos: 0 }), 'Revisar km');
  assert.equal(etiquetaEstado({ es_inicial: false, km_recorridos: -5 }), 'Revisar km');
  assert.equal(etiquetaEstado({ es_inicial: false, km_recorridos: 400 }), '');
});

test('resumen del mes', () => {
  const filas = [
    { es_inicial: true, litros: 100, km_recorridos: null },
    { es_inicial: false, litros: 200, km_recorridos: 600 },
    { es_inicial: false, litros: '100', km_recorridos: 300 },
    { es_inicial: false, litros: 50, km_recorridos: -20 },
    { es_inicial: false, litros: 50, km_recorridos: null },
  ];
  assert.deepEqual(resumir(filas), { cargas: 4, litros: 400, km: 900, rendimiento: 3 });
  assert.deepEqual(resumir([]), { cargas: 0, litros: 0, km: 0, rendimiento: null });
  assert.deepEqual(limitesDelMes('2026-12-21'), { desde: '2026-12-01', hasta: '2027-01-01' });
  assert.deepEqual(limitesDelMes('2027-02-05'), { desde: '2027-02-01', hasta: '2027-03-01' });
});

test('carga anterior, con el orden de la vista', () => {
  const filas = [
    { id: 3, fecha: '2026-12-15', km: 2000 },
    { id: 2, fecha: '2026-12-10', km: 1500 },
    { id: 1, fecha: '2026-12-01', km: 1000 },
  ];
  const ver = (carga) => {
    const { anterior, mayor } = compararCarga(filas, carga);
    return [anterior?.id ?? null, mayor?.id ?? null];
  };
  assert.deepEqual(ver({ fecha: '2026-12-20', km: 2500 }), [3, null]);
  assert.deepEqual(ver({ fecha: '2026-12-12', km: 1400 }), [2, 2]); // fecha anterior con más km
  assert.deepEqual(ver({ fecha: '2026-12-15', km: 1800 }), [2, 3]); // mismo día con más km
  assert.deepEqual(ver({ fecha: '2026-12-15', km: 2000 }), [3, 3]); // mismos km: la nueva va después
  assert.deepEqual(ver({ fecha: '2026-12-15', km: 2000, id: 3 }), [2, null]); // se edita: no se compara consigo
  assert.deepEqual(ver({ fecha: '2026-11-30', km: 900 }), [null, null]);
});

test('enlace de la planilla', () => {
  const bueno = 'https://docs.google.com/spreadsheets/d/abc/edit';
  assert.equal(enlaceValido(bueno), bueno);
  for (const malo of [null, '', 'javascript:alert(1)', 'https://docs.google.com.ejemplo.com/spreadsheets/', 'http://docs.google.com/spreadsheets/d/a']) {
    assert.equal(enlaceValido(malo), null);
  }
});

test('inactividad', () => {
  const ahora = 100 * 3600000;
  assert.equal(inactiva(ahora - 8 * 3600000, ahora), true);
  assert.equal(inactiva(ahora - 7 * 3600000, ahora), false);
  assert.equal(inactiva(0, ahora), false);
});
