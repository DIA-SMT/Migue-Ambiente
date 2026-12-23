/**
 * Embolsado o suelto, leído de lo que el vecino escribió. Equivocarse para el
 * lado de «embolsado» manda el camión a algo que no puede cargar.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { llevaPresentacion, presentacionDicha } from "./presentacion.ts";

describe("presentacionDicha", () => {
  const casos: readonly [string, "embolsado" | "suelto" | null][] = [
    ["tengo 4 bolsas de escombros", "embolsado"],
    ["está todo embolsado", "embolsado"],
    ["son dos bolsones", "embolsado"],
    ["está suelto", "suelto"],
    ["los cascotes están sueltos", "suelto"],
    ["a granel", "suelto"],
    ["sin bolsas", "suelto"],
    ["me quedé sin bolsa", "suelto"],
    ["no está embolsado", "suelto"],
    ["no tengo bolsas", "suelto"],
    // De las dos: hay una parte que el bot no puede cargar solo.
    ["4 bolsas y el resto suelto", "suelto"],
    ["las dos cosas", "suelto"],
    ["parte y parte", "suelto"],
    // Pero sólo como respuesta: acá habla de otra cosa.
    ["son escombros de las dos veredas", null],
    ["no está suelto, está en bolsas", "embolsado"],
    ["escombros de una obra", null],
    ["", null],
  ];
  for (const [texto, esperado] of casos) {
    it(`«${texto}» → ${esperado ?? "no lo dice"}`, () =>
      assert.equal(presentacionDicha(texto, "escombros"), esperado));
  }

  it("un tronco en la poda es poda suelta, salvo que diga que no hay", () => {
    assert.equal(presentacionDicha("3 bolsas de ramas y un tronco", "poda"), "suelto");
    assert.equal(presentacionDicha("3 bolsas de ramas, sin troncos", "poda"), "embolsado");
    assert.equal(presentacionDicha("no hay troncos", "poda"), null);
    assert.equal(presentacionDicha("había un tronco abajo de los escombros", "escombros"), null);
  });

  it("se pregunta sólo en escombros y poda", () => {
    assert.deepEqual(
      (["escombros", "poda", "voluminosos", "otro"] as const).filter(llevaPresentacion),
      ["escombros", "poda"],
    );
  });
});
