/**
 * «Ya pasaron» y el sí o no del seguimiento.
 *
 * Las dos trampas del bot de WhatsApp del área están probadas acá a propósito:
 * «ok» cerraba el pedido y una negación con la palabra justa también.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diceQueSeCumplio, respuestaSiNo } from "./cumplimiento.ts";

describe("diceQueSeCumplio", () => {
  for (const frase of ["listo", "Listo, gracias", "ya pasaron", "Ya se lo llevaron!", "quedó limpio", "lo retiraron hoy"]) {
    it(`«${frase}» avisa que se hizo`, () => {
      assert.equal(diceQueSeCumplio(frase), true);
    });
  }

  for (const frase of ["ok", "dale", "gracias", "perfecto"]) {
    it(`«${frase}» NO cierra el pedido: es acusar recibo`, () => {
      assert.equal(diceQueSeCumplio(frase), false);
    });
  }

  for (const frase of ["todavía no pasaron", "no se lo llevaron", "aún no lo retiraron", "siguen sin pasar", "¿ya pasaron?"]) {
    it(`«${frase}» no cuenta: niega o pregunta`, () => {
      assert.equal(diceQueSeCumplio(frase), false);
    });
  }

  it("un relato largo no se lee como aviso: lo lee el router", () => {
    assert.equal(
      diceQueSeCumplio(
        "ayer a la tarde ya pasaron por la esquina pero dejaron todo tirado y ahora hay más basura que antes en la vereda",
      ),
      false,
    );
  });

  it("«listo» en el medio de otra cosa no basta", () => {
    assert.equal(diceQueSeCumplio("listo el mate, ahora te cuento"), false);
  });
});

describe("respuestaSiNo", () => {
  it("sí, no y sus variantes", () => {
    assert.equal(respuestaSiNo("Sí"), "si");
    assert.equal(respuestaSiNo("si, gracias"), "si");
    assert.equal(respuestaSiNo("ya pasaron"), "si");
    assert.equal(respuestaSiNo("no"), "no");
    assert.equal(respuestaSiNo("Todavía no"), "no");
    assert.equal(respuestaSiNo("no pasaron"), "no");
  });

  it("lo que no es ni sí ni no es null", () => {
    assert.equal(respuestaSiNo("hola"), null);
    assert.equal(respuestaSiNo("cuándo pasa el camión"), null);
    assert.equal(respuestaSiNo(""), null);
  });
});
