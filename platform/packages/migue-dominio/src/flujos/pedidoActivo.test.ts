/**
 * El menú de quien saluda con un pedido en curso (045), y el aviso de fuera de
 * horario de los asesores. Las dos cosas las hacía el bot de WhatsApp del área.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoPedidoActivo, OPCIONES_PEDIDO_ACTIVO, type ResumenPedido } from "./pedidoActivo.ts";
import { mensajeDeAsesor } from "./asesor.ts";
import { AHORA, catalogoPrueba, contextoPrueba, dijo, efectoDe, simular } from "./_fixtures.ts";
import { iniciarFlujo } from "./motor.ts";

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

function abrir(pedido: ResumenPedido = PEDIDO) {
  return iniciarFlujo(flujoPedidoActivo, contextoPrueba(), { pedido });
}

describe("pedido en curso", () => {
  it("nombra el pedido y ofrece las tres salidas", () => {
    const inicio = abrir();
    const [menu] = inicio.salientes;
    assert.match(menu!.texto, /Pedido No Habitual en Lamadrid 550/);
    assert.deepEqual(
      (menu!.opciones ?? []).map((o) => o.id),
      OPCIONES_PEDIDO_ACTIVO.map((o) => o.id),
    );
  });

  it("«Ver mi pedido» muestra la orden y el plazo, sin marcadores", () => {
    const s = simular(flujoPedidoActivo, [{ seleccion: "pedido_ver" }], contextoPrueba(), undefined, { pedido: PEDIDO });
    const detalle = s.dichos.at(-1)!;
    assert.ok(dijo([detalle], "viernes 21 de agosto"));
    assert.ok(dijo([detalle], "Zona Norte"));
    assert.ok(dijo([detalle], "martes 25 de agosto a las 16:00"));
    assert.doesNotMatch(detalle, /\{\w+\}/);
  });

  it("sin día de orden, la línea no aparece en vez de quedar vacía", () => {
    const s = simular(flujoPedidoActivo, [{ seleccion: "pedido_ver" }], contextoPrueba(), undefined, {
      pedido: { ...PEDIDO, zona: null, diaCarga: null },
    });
    assert.ok(!dijo([s.dichos.at(-1)!], "orden del"));
  });

  it("«Hablar con un asesor» deja el pedido de asesor con el pedido en el motivo", () => {
    const s = simular(flujoPedidoActivo, [{ seleccion: "pedido_asesor" }], contextoPrueba(), undefined, { pedido: PEDIDO });
    const alerta = efectoDe(s.efectos, "crear_alerta_asesor");
    assert.ok(alerta);
    assert.match(alerta!.datos.motivo ?? "", /Lamadrid 550/);
  });

  it("«Hacer otro pedido» vuelve al menú principal", () => {
    const s = simular(flujoPedidoActivo, [{ seleccion: "pedido_nuevo" }], contextoPrueba(), undefined, { pedido: PEDIDO });
    assert.equal(s.estado, null);
    assert.ok(dijo(s.dichos, "Con qué necesitás que te ayude"));
  });
});

describe("el horario de los asesores", () => {
  it("en horario confirma como siempre", () => {
    // AHORA es jueves a las 10.
    const m = mensajeDeAsesor(catalogoPrueba(), AHORA);
    assert.match(m.texto, /ya le avisé al equipo/);
  });

  it("fuera de horario avisa que quedó registrado, con el horario de Reglas", () => {
    const sabado = new Date("2026-08-22T13:00:00.000Z");
    const m = mensajeDeAsesor(catalogoPrueba(), sabado);
    assert.match(m.texto, /fuera del horario/);
    assert.match(m.texto, /lunes a viernes de 8 a 13 h/);
  });

  it("vaciar el aviso desde el panel apaga la distinción", () => {
    const textos = new Map(catalogoPrueba().textos);
    textos.set("asesor_fuera_de_horario", "");
    const m = mensajeDeAsesor(catalogoPrueba({ textos }), new Date("2026-08-22T13:00:00.000Z"));
    assert.match(m.texto, /ya le avisé al equipo/);
  });

  it("el horario se cambia desde Reglas", () => {
    const configuracion = new Map(catalogoPrueba().configuracion);
    configuracion.set("asesor_hasta", 9);
    const m = mensajeDeAsesor(catalogoPrueba({ configuracion }), AHORA);
    assert.match(m.texto, /de 8 a 9 h/);
  });
});
