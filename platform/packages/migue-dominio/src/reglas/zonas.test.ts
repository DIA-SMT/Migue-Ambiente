/**
 * La zona de un punto y el día de la orden.
 *
 * Son las reglas del bot de WhatsApp del área (045): hora de corte 12:50, el
 * plazo corre desde las 16 h del día de carga, sin domingos ni feriados. Un
 * error acá no se ve como un error: se ve como un vecino que saca los residuos
 * el día equivocado.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  diaDeCarga,
  diaLegible,
  fechaYHoraLegible,
  leerGeometria,
  leerHora,
  vencimientoDesdeCarga,
  zonaDelPunto,
} from "./zonas.ts";
import { calcularVencimiento, instanteLocal } from "./sla.ts";
import { AHORA, catalogoPrueba, PUNTO_FUERA, PUNTO_NORTE, PUNTO_SUR } from "../flujos/_fixtures.ts";
import { configSla, reglasDeCarga } from "../datos/catalogo.ts";

const CUADRADO = [
  [-65.2, -26.8],
  [-65.1, -26.8],
  [-65.1, -26.7],
  [-65.2, -26.7],
  [-65.2, -26.8],
];

describe("leerGeometria", () => {
  it("lee un Polygon, un MultiPolygon y un Feature", () => {
    assert.equal(leerGeometria({ type: "Polygon", coordinates: [CUADRADO] })?.length, 1);
    assert.equal(leerGeometria({ type: "MultiPolygon", coordinates: [[CUADRADO], [CUADRADO]] })?.length, 2);
    assert.equal(
      leerGeometria({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [CUADRADO] } })
        ?.length,
      1,
    );
  });

  it("cualquier otra cosa es null, no una excepción: la zona queda sin forma", () => {
    assert.equal(leerGeometria(null), null);
    assert.equal(leerGeometria("no es geojson"), null);
    assert.equal(leerGeometria({ type: "Point", coordinates: [-65.2, -26.8] }), null);
    assert.equal(leerGeometria({ type: "Polygon", coordinates: [[[-65.2, -26.8]]] }), null);
  });
});

describe("zonaDelPunto", () => {
  const zonas = catalogoPrueba().zonas;

  it("un punto de cada zona cae en la suya", () => {
    assert.equal(zonaDelPunto(PUNTO_NORTE, zonas)?.nombre, "Zona Norte");
    assert.equal(zonaDelPunto(PUNTO_SUR, zonas)?.nombre, "Zona Sur");
  });

  it("fuera de todas las zonas no adivina", () => {
    assert.equal(zonaDelPunto(PUNTO_FUERA, zonas), null);
  });

  it("una zona sin forma no atrapa a nadie", () => {
    const sinForma = zonas.map((z) => ({ ...z, poligonos: null }));
    assert.equal(zonaDelPunto(PUNTO_NORTE, sinForma), null);
  });
});

describe("leerHora", () => {
  it("lee «12:50» y rechaza lo que no es una hora", () => {
    assert.deepEqual(leerHora("12:50"), { hora: 12, minuto: 50 });
    assert.equal(leerHora("25:00"), null);
    assert.equal(leerHora(""), null);
    assert.equal(leerHora(1250), null);
  });
});

describe("diaDeCarga", () => {
  const reglas = { corte: { hora: 12, minuto: 50 }, plazoDesdeHora: 16 };
  // AHORA es el jueves 20/08/2026 a las 10:00 de Tucumán.

  it("antes del corte, si hoy es día de carga de la zona, entra hoy", () => {
    assert.equal(diaDeCarga(AHORA, ["martes", "jueves", "sabado"], [], reglas), "2026-08-20");
  });

  it("si hoy no es día de la zona, el próximo que sí", () => {
    assert.equal(diaDeCarga(AHORA, ["lunes", "miercoles", "viernes"], [], reglas), "2026-08-21");
  });

  it("después del corte, ya no entra hoy", () => {
    const trasElCorte = new Date("2026-08-20T16:00:00.000Z"); // 13:00 de Tucumán
    assert.equal(diaDeCarga(trasElCorte, ["martes", "jueves", "sabado"], [], reglas), "2026-08-22");
  });

  it("un feriado no es día de carga", () => {
    assert.equal(diaDeCarga(AHORA, ["lunes", "miercoles", "viernes"], ["2026-08-21"], reglas), "2026-08-24");
  });

  it("una zona sin días no tiene orden", () => {
    assert.equal(diaDeCarga(AHORA, [], [], reglas), null);
  });
});

describe("vencimientoDesdeCarga", () => {
  it("el plazo corre desde las 16 h del día de carga, no desde el pedido", () => {
    const catalogo = catalogoPrueba();
    const sla = configSla(catalogo);
    const reglas = reglasDeCarga(catalogo);
    assert.equal(reglas.plazoDesdeHora, 16);
    assert.deepEqual(
      vencimientoDesdeCarga("2026-08-21", reglas, sla),
      calcularVencimiento(instanteLocal("2026-08-21", 16), sla),
    );
  });

  it("tres días hábiles desde el viernes a las 16 vencen el martes a las 16 (con sábado hábil)", () => {
    const catalogo = catalogoPrueba();
    const vence = vencimientoDesdeCarga("2026-08-21", reglasDeCarga(catalogo), configSla(catalogo));
    assert.equal(fechaYHoraLegible(vence), "martes 25 de agosto a las 16:00");
  });
});

describe("cómo se le dice al vecino", () => {
  it("el día y la fecha, en castellano y con la hora de Tucumán", () => {
    assert.equal(diaLegible("2026-08-21"), "viernes 21 de agosto");
    assert.equal(fechaYHoraLegible(new Date("2026-08-25T19:00:00.000Z")), "martes 25 de agosto a las 16:00");
  });
});
