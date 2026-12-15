import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canalesQueInvitan } from "./invitacion.ts";

const LISTO = { chatEncendido: true, hayTexto: true };

describe("qué canales invitan al chat web", () => {
  it("sin pedirlo, ninguno: encender el chat no cambia los otros canales", () => {
    const { canales, avisos } = canalesQueInvitan([], LISTO);
    assert.equal(canales.size, 0);
    assert.equal(avisos.length, 0);
  });

  it("se puede empezar por uno solo", () => {
    const { canales, avisos } = canalesQueInvitan(["Telegram"], LISTO);
    assert.deepEqual([...canales], ["telegram"]);
    assert.equal(avisos.length, 0);
  });

  it("un nombre mal escrito avisa y no invita", () => {
    const { canales, avisos } = canalesQueInvitan(["telegran", "whatsapp"], LISTO);
    assert.deepEqual([...canales], ["whatsapp"]);
    assert.match(avisos[0]!, /telegran/);
  });

  it("no invita a un chat apagado ni con el texto sin cargar", () => {
    for (const falta of [{ chatEncendido: false }, { hayTexto: false }]) {
      const { canales, avisos } = canalesQueInvitan(["telegram"], { ...LISTO, ...falta });
      assert.equal(canales.size, 0);
      assert.equal(avisos.length, 1);
    }
  });
});
