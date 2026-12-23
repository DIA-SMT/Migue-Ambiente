/**
 * Contar muebles. Lo que se mide es la diferencia entre 2, que se carga solo, y
 * 3, que va a un asesor: ahí un error de cuenta le cambia el trámite al vecino.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { interpretarMuebles } from "./muebles.ts";

const PROPIAS = ["mueble", "muebles", "sillon", "colchon", "heladera", "tarima", "chatarra", "fardo de ramas"];
const contar = (texto: string) => interpretarMuebles(texto, PROPIAS).valor;

describe("interpretarMuebles", () => {
  const casos: readonly [string, number | null][] = [
    // La lista se suma: «un sillón y dos sillas» daba 1.
    ["un sillón y dos sillas", 3],
    ["una heladera", 1],
    ["heladera y lavarropas", 2],
    ["2 colchones", 2],
    ["una mesa, 4 sillas y un ropero", 6],
    ["un par de sillas", 2],
    ["un mueble y una silla", 2],
    // El nombre general con número es el total de la lista que lo completa.
    ["3 muebles: un ropero, una cama y una mesa", 3],
    ["son 3 muebles", 3],
    ["muebles 2", 2],
    ["sillas 4", 4],
    ["2 muebles y una heladera", 3],
    // Lo que describe a otro no se cuenta.
    ["un mueble de cocina", 1],
    ["una mesa de luz", 1],
    ["un ropero de tres puertas", 1],
    ["un juego de 4 sillas", 4],
    // Ni lo que dice dónde está.
    ["dos colchones en la puerta de mi casa", 2],
    ["un sillón al aire libre", 1],
    ["un aire acondicionado", 1],
    // La altura de la calle no es una cuenta.
    ["Lamadrid 550, muebles", null],
    ["en Lamadrid 550 una heladera", 1],
    ["Lamadrid 550 heladera", 1],
    // Sin número no se inventa: se pregunta.
    ["unas sillas", null],
    ["unos muebles viejos", null],
    ["una mesa y sillas", null],
    ["un juego de sillas", null],
    ["", null],
    // La respuesta suelta a «¿cuántos son?».
    ["3", 3],
    ["dos", 2],
  ];
  for (const [texto, esperado] of casos) {
    it(`«${texto}» → ${esperado ?? "hay que preguntar"}`, () => assert.equal(contar(texto), esperado));
  }

  it("si reconoce muebles, la unidad es «unidades»", () => {
    assert.equal(interpretarMuebles("un sillón").unidad, "unidades");
  });
});
