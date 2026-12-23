/**
 * La foto contra lo declarado. Lo que importa es que marque lo que le cambia
 * el día a la cuadrilla —más de lo que entra, escombro suelto— y que no marque
 * por la imprecisión normal de contar bolsas en una foto.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cantidadLegible, diferenciaConLaFoto, type ComparacionFoto } from "./fotoYDeclarado.ts";
import { limiteDe } from "./volumen.ts";
import { LIMITES_PRUEBA } from "../flujos/_fixtures.ts";

const ESCOMBROS = limiteDe("escombros", LIMITES_PRUEBA)!;
const VOLUMINOSOS = limiteDe("voluminosos", LIMITES_PRUEBA)!;

function comparar(parcial: Partial<ComparacionFoto>): string | null {
  return diferenciaConLaFoto({
    categoria: "escombros",
    declaradoValor: 4,
    declaradoUnidad: "bolsas",
    excedeLimite: false,
    vista: null,
    embolsado: null,
    limite: ESCOMBROS,
    ...parcial,
  });
}

describe("diferenciaConLaFoto", () => {
  it("sin nada que comparar no marca", () => {
    assert.equal(comparar({}), null);
  });

  it("lo que se ve coincide con lo declarado: no marca", () => {
    assert.equal(comparar({ vista: { valor: 4, unidad: "bolsas" }, embolsado: "embolsado" }), null);
  });

  // La imprecisión normal: cuatro bolsas declaradas que en la foto parecen
  // cinco no es un pedido para mirar.
  it("una diferencia chica dentro del límite no marca", () => {
    assert.equal(comparar({ vista: { valor: 5, unidad: "bolsas" } }), null);
  });

  // El caso del área: «unas bolsitas» que en la foto son cincuenta.
  it("la foto pasa el límite y lo declarado no: marca, con los números", () => {
    const m = comparar({ vista: { valor: 50, unidad: "bolsas" } });
    assert.equal(m, "en la foto se ven unas 50 bolsas, más que el límite de 7 bolsas (el vecino declaró 4 bolsas)");
  });

  it("compara en la unidad del límite: un montón de 1,5 m³ son más de 7 bolsas", () => {
    const m = comparar({ vista: { valor: 1.5, unidad: "m3" } });
    assert.match(m ?? "", /unas 1,5 m³, más que el límite de 7 bolsas/);
  });

  // Ya se sabía que excedía —es un retiro parcial—, pero la foto muestra mucho
  // más de lo que dijo: alguien tiene que mirarlo.
  it("si ya excedía, marca sólo si la foto muestra el triple o más", () => {
    const base = { declaradoValor: 8, excedeLimite: true };
    assert.equal(comparar({ ...base, vista: { valor: 12, unidad: "bolsas" } }), null);
    assert.match(
      comparar({ ...base, vista: { valor: 50, unidad: "bolsas" } }) ?? "",
      /bastante más de lo que declaró el vecino \(8 bolsas\)/,
    );
  });

  it("el escombro suelto se marca aunque la cantidad cierre", () => {
    assert.equal(comparar({ embolsado: "suelto" }), "en la foto el escombro se ve suelto, sin bolsas");
    assert.match(comparar({ embolsado: "mixto" }) ?? "", /parte del escombro se ve suelto/);
  });

  it("junta los dos motivos cuando hay dos", () => {
    const m = comparar({ embolsado: "suelto", vista: { valor: 2, unidad: "m3" } });
    assert.match(m ?? "", /suelto, sin bolsas; en la foto se ven unas 2 m³/);
  });

  // Las dos categorías en que se pregunta si está embolsado. Un sillón no va en
  // bolsa, y verlo «suelto» no contradice nada.
  it("la poda suelta también se marca, y los muebles no", () => {
    assert.equal(
      comparar({ categoria: "poda", limite: limiteDe("poda", LIMITES_PRUEBA), embolsado: "suelto" }),
      "en la foto la poda se ve suelta, sin bolsas",
    );
    assert.equal(comparar({ categoria: "voluminosos", limite: VOLUMINOSOS, embolsado: "suelto" }), null);
  });

  it("si el vecino ya dijo que está suelto, no hay nada que contradecir", () => {
    assert.equal(
      comparar({ presentacion: "suelto", embolsado: "suelto", vista: { valor: 3, unidad: "m3" } }),
      null,
    );
  });

  // No hay una equivalencia honesta entre «dos sillones» y un metro cúbico.
  it("lo que no se puede convertir no se compara", () => {
    assert.equal(
      comparar({
        categoria: "voluminosos",
        limite: VOLUMINOSOS,
        declaradoValor: 2,
        declaradoUnidad: "unidades",
        vista: { valor: 6, unidad: "m3" },
      }),
      null,
    );
  });

  it("sin límite cargado para la categoría no compara cantidades", () => {
    assert.equal(comparar({ limite: null, vista: { valor: 50, unidad: "bolsas" } }), null);
  });
});

describe("cantidadLegible", () => {
  it("dice la unidad como se lee, con coma decimal", () => {
    assert.equal(cantidadLegible(1, "bolsas"), "1 bolsa");
    assert.equal(cantidadLegible(12, "bolsas"), "12 bolsas");
    assert.equal(cantidadLegible(1.5, "m3"), "1,5 m³");
    assert.equal(cantidadLegible(1, "unidades"), "1 unidad");
  });
});
