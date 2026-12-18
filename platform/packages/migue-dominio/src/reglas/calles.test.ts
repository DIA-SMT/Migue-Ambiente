/**
 * Lo que se le pregunta al buscador de direcciones. Los nombres y alias vienen
 * de los reportes de calidad de CIMBA; las direcciones son inventadas.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calleParaBuscar, calleYAltura } from "./calles.ts";

describe("calleYAltura", () => {
  it("la calle y el primer número después de ella", () => {
    assert.deepEqual(calleYAltura("Lamadrid 550"), { calle: "Lamadrid", altura: 550 });
    assert.deepEqual(calleYAltura("Avenida Aconquija 1500 dpto 3"), { calle: "Avenida Aconquija", altura: 1500 });
    assert.deepEqual(calleYAltura("San Martín nro 800 piso 2"), { calle: "San Martín", altura: 800 });
    assert.deepEqual(calleYAltura("Lamadrid N° 550"), { calle: "Lamadrid", altura: 550 });
  });

  it("las calles con fecha no confunden la fecha con la altura", () => {
    assert.deepEqual(calleYAltura("9 de Julio 500"), { calle: "9 de Julio", altura: 500 });
    assert.deepEqual(calleYAltura("Pasaje 2 de Abril 300"), { calle: "Pasaje 2 de Abril", altura: 300 });
    assert.deepEqual(calleYAltura("24 de Septiembre 850"), { calle: "24 de Septiembre", altura: 850 });
  });

  it("lo de después de la coma no se busca", () => {
    assert.deepEqual(calleYAltura("Lamadrid 550, entre Salta y Corrientes"), { calle: "Lamadrid", altura: 550 });
    assert.deepEqual(calleYAltura("Bolívar 350, barrio Sur"), { calle: "Bolívar", altura: 350 });
  });

  it("sin altura, null", () => {
    assert.equal(calleYAltura("Lamadrid"), null);
    assert.equal(calleYAltura("9 de Julio"), null);
    assert.equal(calleYAltura("cerca de la plaza"), null);
    assert.equal(calleYAltura("550"), null);
  });
});

describe("calleParaBuscar", () => {
  it("expande las abreviaturas", () => {
    assert.equal(calleParaBuscar("Av. Mate de Luna"), "Avenida Mate de Luna");
    assert.equal(calleParaBuscar("Gral. Paz"), "General Paz");
    assert.equal(calleParaBuscar("Pje. Acevedo"), "Pasaje Acevedo");
    assert.equal(calleParaBuscar("Sgto Cabral"), "Sargento Cabral");
  });

  it("los nombres que ningún buscador reconoce, por el que sí", () => {
    assert.equal(calleParaBuscar("Cris Alvarez"), "Crisóstomo Álvarez");
    assert.equal(calleParaBuscar("F. Ameguino"), "Florentino Ameghino");
    assert.equal(calleParaBuscar("JJ Passo"), "Juan José Paso");
    assert.equal(calleParaBuscar("Marcos Avellaneda"), "Marco Avellaneda");
  });

  it("«Santiago» sólo cuando es la calle entera", () => {
    assert.equal(calleParaBuscar("calle Santiago"), "Santiago del Estero");
    assert.equal(calleParaBuscar("Santiago del Estero"), "Santiago del Estero");
    assert.equal(calleParaBuscar("Santiago Gallo"), "Santiago Gallo");
  });

  it("una calle que no necesita nada queda igual", () => {
    assert.equal(calleParaBuscar("Lamadrid"), "Lamadrid");
    assert.equal(calleParaBuscar("  Avenida   Aconquija "), "Avenida Aconquija");
  });
});
