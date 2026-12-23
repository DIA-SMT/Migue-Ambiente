/**
 * Reconocer cuándo pasó importa por los dos lados: lo que se toma de más le
 * saca una seña a la dirección, y lo que se toma de menos la ensucia.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diceCuando } from "./cuando.ts";
import { leerUbicacion } from "./ubicacion.ts";

const lugar = (texto: string) => leerUbicacion({ texto, media: null }).ubicacion?.texto ?? null;

describe("diceCuando", () => {
  it("reconoce cómo se cuenta", () => {
    for (const t of [
      "anoche", "ayer a las 20", "hoy a la mañana", "recién", "a eso de las 3", "antes de ayer",
      "fue el 22/12", "el 22 de diciembre", "a la madrugada", "al mediodía",
    ]) {
      assert.ok(diceCuando(t), t);
    }
  });

  it("no confunde una calle ni una seña", () => {
    for (const t of [
      "25 de Mayo 300", "9 de Julio y Matheu", "24 de Septiembre 1200", "Hoyos 300", "Ayacucho 200",
      "a la vuelta de la plaza", "a las vías", "frente a la plaza", "a la derecha",
    ]) {
      assert.ok(!diceCuando(t), t);
    }
  });
});

describe("la dirección sin el cuándo", () => {
  it("REGRESIÓN · «Lamadrid 550, ayer a la noche» es Lamadrid 550", () => {
    for (const t of [
      "Lamadrid 550, ayer a la noche", "Lamadrid 550 ayer a la noche", "Lamadrid 550, anoche",
      "Lamadrid 550 a las 20 hs", "Lamadrid 550, fue el 22/12 a las 10", "ayer a las 20 en Lamadrid 550",
    ]) {
      assert.equal(lugar(t), "Lamadrid 550", t);
    }
    assert.equal(lugar("9 de Julio y Matheu ayer a la tarde"), "Esquina 9 de Julio y Matheu");
  });

  it("las señas del lugar se quedan", () => {
    assert.equal(lugar("Lamadrid 550, frente a la plaza"), "Lamadrid 550, frente a la plaza");
    assert.equal(lugar("Lavalle 523 a la vuelta de la plaza"), "Lavalle 523", "y la «a» no es la puerta A");
    assert.equal(lugar("Lavalle 523 A"), "Lavalle 523 A");
  });
});
