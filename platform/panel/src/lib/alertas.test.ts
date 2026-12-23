import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cantidadDelPedido,
  comoLeLlega,
  entregaLegible,
  porQueNoSePuedeResponder,
  queQuiereRetirar,
  resumenDeRespuestas,
} from "./alertas.ts";
import type { AlertaAsesor, RespuestaAsesor } from "./tipos.ts";

const alerta = (parcial: Partial<AlertaAsesor> = {}): AlertaAsesor => ({
  id: "a1",
  conversacion_id: "c1",
  canal: "telegram",
  nombre_usuario: "Vecino de prueba",
  telefono: null,
  motivo: null,
  estado: "pendiente",
  atendida_por: null,
  atendida_en: null,
  notas: null,
  creado_en: "2026-12-23T12:00:00Z",
  actualizado_en: "2026-12-23T12:00:00Z",
  ...parcial,
});

const respuesta = (parcial: Partial<RespuestaAsesor> = {}): RespuestaAsesor => ({
  id: "r1",
  alerta_id: "a1",
  texto: "Pasamos el martes.",
  escrita_por: "u1",
  creada_en: "2026-12-23T12:00:00Z",
  entrega: "pendiente",
  entregada_en: null,
  error_entrega: null,
  ...parcial,
});

const AHORA = new Date("2026-12-23T12:01:00Z").getTime();

describe("queQuiereRetirar", () => {
  it("cuenta el retiro en una línea", () => {
    assert.equal(
      queQuiereRetirar(
        alerta({ origen: "retiro", tipo_residuo: "poda", presentacion: "embolsado", cantidad_valor: 12, cantidad_unidad: "bolsas" }),
      ),
      "Poda · embolsado · 12 bolsas",
    );
  });

  it("si es suelto usa las palabras del vecino", () => {
    assert.equal(
      queQuiereRetirar(
        alerta({ origen: "retiro", tipo_residuo: "escombros", presentacion: "suelto", cantidad_dicha: "media camioneta" }),
      ),
      "Escombros · suelto · «media camioneta»",
    );
  });

  it("un pedido de hablar con una persona no es un retiro, ni con la 051 ni sin ella", () => {
    assert.equal(queQuiereRetirar(alerta({ origen: "pedido" })), null);
    assert.equal(queQuiereRetirar(alerta()), null);
  });
});

describe("cantidadDelPedido", () => {
  it("dice una bolsa en singular y los decimales con coma", () => {
    assert.equal(cantidadDelPedido({ cantidad_valor: 1, cantidad_unidad: "bolsas" }), "1 bolsa");
    assert.equal(cantidadDelPedido({ cantidad_valor: 3, cantidad_unidad: "unidades" }), "3 unidades");
    assert.equal(cantidadDelPedido({ cantidad_valor: 1.5, cantidad_unidad: "m3" }), "1,5 m³");
    assert.equal(cantidadDelPedido({}), null);
  });
});

describe("porQueNoSePuedeResponder", () => {
  it("por Telegram y por el chat web se puede", () => {
    assert.equal(porQueNoSePuedeResponder(alerta(), true), null);
    assert.equal(porQueNoSePuedeResponder(alerta({ canal: "web" }), true), null);
  });

  it("dice por qué no cuando no", () => {
    assert.match(porQueNoSePuedeResponder(alerta({ canal: "whatsapp" }), true)!, /WhatsApp/);
    assert.match(porQueNoSePuedeResponder(alerta({ conversacion_id: null }), true)!, /ya no está/);
    assert.match(porQueNoSePuedeResponder(alerta(), false)!, /051/);
  });
});

describe("entregaLegible", () => {
  it("en el chat web no dice «entregada»: quedó esperando a que vuelva", () => {
    const r = respuesta({ entrega: "entregada" });
    assert.equal(entregaLegible(r, "telegram", AHORA).etiqueta, "entregada");
    assert.equal(entregaLegible(r, "web", AHORA).etiqueta, "quedó en el chat");
  });

  it("si falló muestra el motivo que anotó el bot", () => {
    const e = entregaLegible(respuesta({ entrega: "fallida", error_entrega: "El vecino bloqueó a Migue." }), "telegram", AHORA);
    assert.equal(e.tono, "alerta");
    assert.equal(e.detalle, "El vecino bloqueó a Migue.");
  });

  it("una que lleva más de cinco minutos sin salir avisa que el bot puede no andar", () => {
    assert.equal(entregaLegible(respuesta(), "telegram", AHORA).tono, "curso");
    assert.equal(entregaLegible(respuesta(), "telegram", null).tono, "curso");
    assert.match(entregaLegible(respuesta(), "telegram", AHORA + 6 * 60_000).detalle!, /no esté andando/);
  });
});

describe("resumenDeRespuestas", () => {
  it("manda la última: si se volvió a mandar y llegó, está respondida", () => {
    const fallo = respuesta({ entrega: "fallida", error_entrega: "x" });
    assert.equal(resumenDeRespuestas([], "telegram", AHORA), null);
    assert.equal(resumenDeRespuestas([fallo], "telegram", AHORA)!.tono, "alerta");
    assert.equal(
      resumenDeRespuestas([fallo, respuesta({ id: "r2", entrega: "entregada" })], "telegram", AHORA)!.etiqueta,
      "respondida",
    );
  });
});

describe("comoLeLlega", () => {
  it("no promete lo mismo en los dos canales", () => {
    assert.match(comoLeLlega("web"), /30 días/);
    assert.match(comoLeLlega("telegram"), /menos de un minuto/);
  });
});
