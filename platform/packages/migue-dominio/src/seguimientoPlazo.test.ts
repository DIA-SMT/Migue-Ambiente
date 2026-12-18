/**
 * La pregunta del vencimiento del plazo (045): que diga de qué pedido habla,
 * que no le devuelva al vecino un enlace crudo, y que el área la pueda apagar
 * desde el panel.
 *
 * `prepararSeguimiento` no se prueba acá porque escribe la transcripción en la
 * base; lo que decide —el texto y los botones— está en las funciones puras.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { seguimientoEncendido, textoDeSeguimiento } from "./seguimientoPlazo.ts";
import { cumplimientoDe, opcionesDeCumplimiento } from "./flujos/opciones.ts";
import { catalogoPrueba } from "./flujos/_fixtures.ts";
import type { ResumenPedido } from "./flujos/pedidoActivo.ts";

const PEDIDO: ResumenPedido = {
  id: "t-1",
  tipo: "Pedido No Habitual",
  direccion: "Lamadrid 550",
  zona: "Zona Norte",
  diaCarga: "2026-08-21",
  vencimiento: "2026-08-25T19:00:00.000Z",
  creadoEn: "2026-08-19T13:00:00.000Z",
  esperaRespuesta: false,
};

describe("la pregunta", () => {
  it("nombra el pedido y cuándo venció, sin marcadores", () => {
    const texto = textoDeSeguimiento(PEDIDO, catalogoPrueba());
    assert.match(texto, /Pedido No Habitual en Lamadrid 550/);
    assert.match(texto, /martes 25 de agosto a las 16:00/);
    assert.doesNotMatch(texto, /\{\w+\}/);
  });

  it("si la dirección es un pin, no le devuelve el enlace", () => {
    const texto = textoDeSeguimiento(
      { ...PEDIDO, direccion: "Ubicación compartida: https://www.google.com/maps?q=-26.81,-65.21" },
      catalogoPrueba(),
    );
    assert.doesNotMatch(texto, /google\.com/);
    assert.match(texto, /la ubicación que mandaste/);
  });

  it("sin la 045 cargada usa el respaldo", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.delete("seguimiento_plazo_pregunta");
    const catalogo = catalogoPrueba({ textos });
    assert.equal(seguimientoEncendido(catalogo), true);
    assert.match(textoDeSeguimiento(PEDIDO, catalogo), /Lamadrid 550/);
  });

  it("vaciar el texto desde el panel lo apaga", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("seguimiento_plazo_pregunta", "");
    assert.equal(seguimientoEncendido(catalogoPrueba({ textos })), false);
  });
});

describe("los botones", () => {
  it("llevan el id del ticket, y se leen de vuelta", () => {
    const [si, no] = opcionesDeCumplimiento("t-1");
    assert.equal(si!.id, "cumplido_si:t-1");
    assert.deepEqual(cumplimientoDe({ seleccion: si!.id }), { ticketId: "t-1", cumplido: true });
    assert.deepEqual(cumplimientoDe({ seleccion: no!.id }), { ticketId: "t-1", cumplido: false });
  });

  it("cualquier otro botón no es una respuesta al seguimiento", () => {
    assert.equal(cumplimientoDe({ seleccion: "retiro_no_habitual" }), null);
    assert.equal(cumplimientoDe({ seleccion: null }), null);
  });
});
