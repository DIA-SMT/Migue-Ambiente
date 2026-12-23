/**
 * Corregir la dirección de un retiro en curso (punto 17 de las correcciones del
 * área). Lo que decide el área es una sola cosa: el día de la orden y el plazo
 * cambian si, y sólo si, cambia la zona. Lo demás es que el vecino nunca crea que
 * cambió algo que no cambió, ni que perdió el pedido.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoCorregirDireccion as flujo } from "./corregirDireccion.ts";
import type { ResumenPedido } from "./pedidoActivo.ts";
import {
  catalogoPrueba,
  contextoPrueba,
  dijo,
  efectoDe,
  entrante,
  PUNTO_FUERA,
  PUNTO_NORTE,
  PUNTO_SIN_ZONA,
  PUNTO_SUR,
  simular,
  type Turno,
} from "./_fixtures.ts";

/** AHORA es el jueves 20/8 a las 10. Zona Norte: entra el viernes 21. */
const PEDIDO: ResumenPedido = {
  id: "t-1",
  tipo: "Pedido No Habitual",
  residuo: "escombros",
  direccion: "Lavalle 523",
  zona: "Zona Norte",
  diaCarga: "2026-08-21",
  vencimiento: "2026-08-25T19:00:00.000Z",
  creadoEn: "2026-08-19T13:00:00.000Z",
  esperaRespuesta: false,
};

function corregir(turnos: Turno[], pedido: Partial<ResumenPedido> = {}, primero?: Turno) {
  const s = simular(flujo, turnos, contextoPrueba(), primero, { pedido: { ...PEDIDO, ...pedido } });
  return { ...s, cambio: efectoDe(s.efectos, "corregir_direccion") };
}
const en = (punto: { lat: number; lon: number }, texto = "Lamadrid 550"): Turno => ({ texto, geo: punto });

describe("corregir la dirección", () => {
  it("pregunta cuál es la correcta, nombrando la que tiene", () => {
    const { dichos, estado } = corregir([]);
    assert.ok(dijo(dichos, "tiene esta dirección: Lavalle 523"));
    assert.equal(estado?.paso, "direccion");
  });

  it("en la misma zona cambia la dirección, y no el día ni el plazo", () => {
    const { cambio, dichos, estado } = corregir([en(PUNTO_NORTE)]);
    assert.equal(estado, null);
    assert.equal(cambio?.ticketId, "t-1");
    assert.equal(cambio?.datos.direccion, "Lamadrid 550");
    assert.equal(cambio?.datos.anterior, "Lavalle 523");
    assert.deepEqual(cambio?.datos.punto, { ...PUNTO_NORTE });
    assert.equal(cambio?.datos.zonaNueva, null);
    assert.ok(dijo(dichos, "Sigue en la orden del viernes 21 de agosto"));
  });

  it("en otra zona recalcula el día y el plazo, y se lo dice", () => {
    const { cambio, dichos } = corregir([en(PUNTO_SUR)]);
    assert.equal(cambio?.datos.zonaNueva?.zona, "Zona Sur");
    const dia = cambio?.datos.zonaNueva?.diaCarga;
    assert.ok(dia && dia !== PEDIDO.diaCarga, `cambió el día: ${dia}`);
    assert.ok(cambio?.datos.zonaNueva?.vencimiento instanceof Date);
    assert.ok(dijo(dichos, "Lamadrid 550 está en Zona Sur"));
    assert.ok(dijo(dichos, "Ahora tu pedido entra en la orden del"));
    assert.doesNotMatch(dichos.at(-1)!, /\{\w+\}/);
  });

  it("si el pedido no tenía zona y ahora se sabe, entra en la orden de esa zona", () => {
    const { cambio } = corregir([en(PUNTO_NORTE)], { zona: null, diaCarga: null });
    assert.equal(cambio?.datos.zonaNueva?.zona, "Zona Norte");
    assert.equal(cambio?.datos.zonaNueva?.diaCarga, "2026-08-21");
  });

  it("si no se sabe la zona nueva, queda en la orden que tenía y no promete el día", () => {
    for (const turnos of [
      [en(PUNTO_SIN_ZONA)],
      [{ texto: "Lamadrid 550", geo: { noEsta: true as const } }, { seleccion: "sin_ubicacion" }],
      [{ texto: "Lamadrid 550" }],
    ]) {
      const { cambio, dichos } = corregir(turnos);
      assert.equal(cambio?.datos.zonaNueva, null);
      assert.ok(dijo(dichos, "corregí la dirección"));
      assert.ok(!dijo(dichos, "orden del"), dichos.at(-1));
    }
  });

  it("pasa por el mapa: pide la ubicación, y con «No puedo» queda sin verificar", () => {
    const { cambio, dichos } = corregir([
      { texto: "Lamadrid 550", geo: { noEsta: true } },
      { texto: "no quiero" },
    ]);
    assert.ok(dijo(dichos, "No encontré esa dirección en el mapa"));
    assert.equal(cambio?.datos.sinVerificar, true);
  });

  it("una altura redonda pide el número exacto", () => {
    const { cambio, dichos, estado } = corregir([{ texto: "Jujuy al 4000" }]);
    assert.equal(cambio, undefined);
    assert.equal(estado?.paso, "direccion");
    assert.ok(dijo(dichos, "número de la casa"));
  });

  it("una de otro municipio no se carga, y el pedido sigue como estaba", () => {
    const { cambio, dichos, estado } = corregir([{ ubicacion: `${PUNTO_FUERA.lat},${PUNTO_FUERA.lon}` }]);
    assert.equal(cambio, undefined);
    assert.equal(estado, null);
    assert.ok(dijo(dichos, "no pertenece a San Miguel de Tucumán"));
    assert.ok(dijo(dichos, "sigue en curso, con la dirección que tenía: Lavalle 523"));
  });

  it("la misma dirección no cambia nada, tampoco si llevaba la ubicación al lado", () => {
    const conPin = "Lavalle 523 · Ubicación compartida: https://www.google.com/maps?q=-26.81,-65.21";
    for (const direccion of ["Lavalle 523", conPin]) {
      const { cambio, dichos } = corregir([en(PUNTO_NORTE, "lavalle 523")], { direccion });
      assert.equal(cambio, undefined);
      assert.ok(dijo(dichos, "con la dirección que tenía: Lavalle 523."));
    }
  });

  it("no poder decir la nueva avisa a una persona y no toca el pedido", () => {
    const no = { texto: "no sé la dirección, la calle no tiene nombre" };
    const { cambio, efectos, dichos } = corregir([no, no, no, no]);
    assert.equal(cambio, undefined);
    assert.match(efectoDe(efectos, "crear_alerta_asesor")?.datos.motivo ?? "", /corregir la dirección.*Lavalle 523/);
    assert.ok(dijo(dichos, "sigue en curso"));
  });

  it("cancelar o agotar los intentos dice que el pedido sigue en pie", () => {
    const salida = flujo.siNoSeCompleta!(contextoPrueba(), { pedido: PEDIDO });
    assert.match(salida.texto, /sigue en curso, con la dirección que tenía: Lavalle 523/);
  });
});

describe("la dirección dicha al pedir la corrección", () => {
  it("«puse mal la dirección, es Lamadrid 550» no se pregunta de nuevo", () => {
    const { cambio, estado } = corregir([], {}, {
      texto: "puse mal la dirección, es Lamadrid 550",
      geo: { ...PUNTO_NORTE, consulta: "Lamadrid 550" },
    });
    assert.equal(estado, null);
    assert.equal(cambio?.datos.direccion, "Lamadrid 550");
  });

  it("lo que sale al mapa es la nueva, y nada más", () => {
    const lugar = flujo.lugarParaElMapa!(
      null,
      { pedido: PEDIDO },
      entrante({ texto: "puse mal la dirección, es Lamadrid 550" }),
    );
    assert.deepEqual(lugar, { texto: "Lamadrid 550", buscable: true });
  });

  it("si sólo nombra la que ya tiene, pregunta cuál es la buena", () => {
    const { cambio, dichos, estado } = corregir([], {}, { texto: "la dirección no es Lavalle 523" });
    assert.equal(cambio, undefined);
    assert.equal(estado?.paso, "direccion");
    assert.ok(dijo(dichos, "¿Cuál es la correcta?"));
  });

  it("si el mapa no la encuentra, abre pidiendo la ubicación", () => {
    const { dichos, estado } = corregir([], {}, {
      texto: "puse mal la dirección, es Lamadrid 550",
      geo: { noEsta: true, consulta: "Lamadrid 550" },
    });
    assert.equal(estado?.paso, "direccion");
    assert.equal(dichos.length, 1);
    assert.ok(dijo(dichos, "No encontré esa dirección en el mapa: Lamadrid 550"));
  });
});

it("sin los textos de la 052 usa los de respaldo, sin marcadores ni «[falta texto]»", () => {
  const textos = new Map([...catalogoPrueba().textos].filter(([clave]) => !clave.startsWith("correccion_")));
  const ctx = contextoPrueba(catalogoPrueba({ textos }));
  for (const turnos of [[], [en(PUNTO_NORTE)], [en(PUNTO_SUR)], [en(PUNTO_NORTE, "Lavalle 523")]]) {
    const { dichos } = simular(flujo, turnos, ctx, undefined, { pedido: PEDIDO });
    for (const d of dichos) assert.doesNotMatch(d, /\{\w+\}|falta texto/, d);
  }
});
