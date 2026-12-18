/**
 * El horario de los asesores: lunes a viernes de 8 a 13 h, como el bot de
 * WhatsApp del área (045). Fuera de horario el pedido se toma igual; lo que
 * cambia es lo que se le promete al vecino.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { describirHorario, estaEnHorario, HORARIO_POR_DEFECTO } from "./horario.ts";

const HORARIO = { ...HORARIO_POR_DEFECTO, feriados: [] as string[] };

/** Una hora de Tucumán (UTC−3) como instante. */
function enTucuman(iso: string): Date {
  return new Date(`${iso}-03:00`);
}

describe("estaEnHorario", () => {
  it("un jueves a las 10 hay atención", () => {
    assert.equal(estaEnHorario(enTucuman("2026-08-20T10:00:00"), HORARIO), true);
  });

  it("a las 8 en punto ya hay, a las 13 en punto ya no", () => {
    assert.equal(estaEnHorario(enTucuman("2026-08-20T08:00:00"), HORARIO), true);
    assert.equal(estaEnHorario(enTucuman("2026-08-20T12:59:00"), HORARIO), true);
    assert.equal(estaEnHorario(enTucuman("2026-08-20T13:00:00"), HORARIO), false);
  });

  it("el sábado y el domingo no hay", () => {
    assert.equal(estaEnHorario(enTucuman("2026-08-22T10:00:00"), HORARIO), false);
    assert.equal(estaEnHorario(enTucuman("2026-08-23T10:00:00"), HORARIO), false);
  });

  it("un feriado tampoco, aunque sea día de semana", () => {
    const conFeriado = { ...HORARIO, feriados: ["2026-08-20"] };
    assert.equal(estaEnHorario(enTucuman("2026-08-20T10:00:00"), conFeriado), false);
  });

  it("los días se comparan sin acento", () => {
    const miercoles = { ...HORARIO, dias: ["Miércoles"] };
    assert.equal(estaEnHorario(enTucuman("2026-08-19T10:00:00"), miercoles), true);
  });
});

describe("describirHorario", () => {
  it("días corridos se dicen como rango", () => {
    assert.equal(describirHorario(HORARIO_POR_DEFECTO), "lunes a viernes de 8 a 13 h");
  });

  it("días sueltos, como lista", () => {
    assert.equal(describirHorario({ dias: ["miercoles", "lunes"], desde: 9, hasta: 12 }), "lunes y miércoles de 9 a 12 h");
  });
});
