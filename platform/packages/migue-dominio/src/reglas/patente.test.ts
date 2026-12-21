/**
 * Las patentes argentinas (punto 10 de las correcciones del área, 21/12/2026).
 * Importan las dos direcciones: que acepte las cuatro formas que nombró el
 * área, como las escribe la gente, y que no tome por patente lo que no lo es.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { patenteEn, patenteNombrada } from "./patente.ts";

describe("patenteEn", () => {
  it("las cuatro formas, con o sin espacios y guiones, como se leen en la chapa", () => {
    const casos: [string, string][] = [
      ["AB 123 CD", "AB 123 CD"],
      ["ab123cd", "AB 123 CD"],
      ["ab-123-cd", "AB 123 CD"],
      ["ABC 123", "ABC 123"],
      ["abc123", "ABC 123"],
      ["A 123 BCD", "A 123 BCD"],
      ["123 ABC", "123 ABC"],
    ];
    for (const [escrita, leida] of casos) assert.equal(patenteEn(escrita), leida, escrita);
  });

  // El caso de la prueba del área: «patente 21312321423» se registró.
  it("un número largo no es una patente", () => {
    for (const t of ["21312321423", "1234 ABC", "AB 1234 CD"]) assert.equal(patenteEn(t), null, t);
  });

  it("una frase común con un número no es una patente", () => {
    for (const t of ["en la 523 de Lamadrid", "la cuadra del 500", "no la vi"]) assert.equal(patenteEn(t), null, t);
  });
});

describe("patenteNombrada", () => {
  it("en un relato sólo cuenta después de la palabra «patente»", () => {
    assert.equal(patenteNombrada("una camioneta gris, la patente es AA 456 BB"), "AA 456 BB");
    assert.equal(patenteNombrada("una camioneta gris, AA 456 BB"), null);
  });
});
