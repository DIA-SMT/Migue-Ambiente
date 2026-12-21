import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluarFoto,
  instruccionesDeVision,
  parsearVeredicto,
  VEREDICTO_NO_EVALUADO,
} from "./vision.ts";
import { catalogoPrueba } from "../flujos/_fixtures.ts";
import type { chat, RespuestaChat } from "./cliente.ts";

const IMAGEN = { datos: new Uint8Array([1, 2, 3]), mime: "image/jpeg" };
const CTX = { flujo: "retiro_no_habitual" } as const;

/** Un `chat` falso que devuelve el texto dado, o lanza. */
function llamadaFalsa(texto: string | Error): typeof chat {
  return async (): Promise<RespuestaChat> => {
    if (texto instanceof Error) throw texto;
    return { texto, modelo: "falso", tokensEntrada: 1, tokensSalida: 1, costoUsd: 0, latenciaMs: 1 };
  };
}

describe("parsearVeredicto", () => {
  it("acepta el contrato completo", () => {
    const v = parsearVeredicto(
      '{"veredicto":"valida","categoria":"rnh","detalle":"bolsas de escombro frente a una casa"}',
    );
    assert.deepEqual(v, {
      veredicto: "valida",
      categoria: "rnh",
      detalle: "bolsas de escombro frente a una casa",
    });
  });

  it("una categoría inventada degrada a null sin tirar el veredicto", () => {
    const v = parsearVeredicto('{"veredicto":"dudosa","categoria":"cosas","detalle":"x"}');
    assert.equal(v.veredicto, "dudosa");
    assert.equal(v.categoria, null);
  });

  it("un veredicto inventado degrada a no_evaluada", () => {
    assert.deepEqual(
      parsearVeredicto('{"veredicto":"aprobadisima","categoria":"rnh","detalle":"x"}'),
      VEREDICTO_NO_EVALUADO,
    );
  });

  it("el modelo no puede decir no_evaluada: es NUESTRO estado de fallo", () => {
    assert.deepEqual(
      parsearVeredicto('{"veredicto":"no_evaluada","categoria":null,"detalle":"x"}'),
      VEREDICTO_NO_EVALUADO,
    );
  });

  it("JSON roto degrada a no_evaluada, nunca lanza", () => {
    assert.deepEqual(parsearVeredicto("esto no es json {"), VEREDICTO_NO_EVALUADO);
  });

  it("el detalle se recorta", () => {
    const v = parsearVeredicto(
      `{"veredicto":"valida","categoria":"rnh","detalle":"${"x".repeat(500)}"}`,
    );
    assert.ok((v.detalle ?? "").length <= 300);
  });
});

describe("parsearVeredicto: cuánto y cómo, en el retiro", () => {
  it("lee la cantidad estimada y si está embolsado o suelto", () => {
    const v = parsearVeredicto(
      '{"veredicto":"valida","categoria":"rnh","detalle":"bolsas","cantidad":{"valor":12,"unidad":"bolsas"},"embolsado":"embolsado"}',
    );
    assert.deepEqual(v.cantidad, { valor: 12, unidad: "bolsas" });
    assert.equal(v.embolsado, "embolsado");
  });

  it("acepta el número escrito como texto, con coma decimal", () => {
    const v = parsearVeredicto(
      '{"veredicto":"valida","categoria":"rnh","detalle":"x","cantidad":{"valor":"1,5","unidad":"m3"},"embolsado":"suelto"}',
    );
    assert.deepEqual(v.cantidad, { valor: 1.5, unidad: "m3" });
  });

  // Un dato que llega mal se pierde solo: el veredicto, que es lo que decide
  // la repregunta, no se toca.
  it("una cantidad que no cumple el contrato queda en null sin tirar el veredicto", () => {
    for (const cantidad of [
      '{"valor":0,"unidad":"bolsas"}',
      '{"valor":-3,"unidad":"bolsas"}',
      '{"valor":5000,"unidad":"bolsas"}',
      '{"valor":3,"unidad":"camiones"}',
      '"muchas"',
    ]) {
      const v = parsearVeredicto(
        `{"veredicto":"valida","categoria":"rnh","detalle":"x","cantidad":${cantidad},"embolsado":"a granel"}`,
      );
      assert.equal(v.veredicto, "valida", cantidad);
      assert.equal(v.cantidad, null, cantidad);
      assert.equal(v.embolsado, null);
    }
  });

  it("si la foto no muestra residuos, no hay cantidad que estimar", () => {
    const v = parsearVeredicto(
      '{"veredicto":"no_corresponde","categoria":null,"detalle":"una selfie","cantidad":{"valor":2,"unidad":"bolsas"},"embolsado":"embolsado"}',
    );
    assert.equal(v.cantidad, null);
    assert.equal(v.embolsado, null);
  });

  it("un veredicto sin esos campos queda como siempre, sin claves de más", () => {
    const v = parsearVeredicto('{"veredicto":"valida","categoria":"rnh","detalle":"x"}');
    assert.ok(!("cantidad" in v));
    assert.ok(!("embolsado" in v));
  });
});

describe("instruccionesDeVision", () => {
  // Es la misma llamada: el retiro pide dos datos más, los otros trámites no
  // gastan tokens en algo que no usan.
  it("sólo el retiro pide la cantidad y si está embolsado o suelto", () => {
    const retiro = instruccionesDeVision(CTX);
    assert.match(retiro, /"cantidad"/);
    assert.match(retiro, /"embolsado"/);
    for (const flujo of ["reclamo_recoleccion", "reclamo_basural", "reclamo_arrojo"] as const) {
      const otro = instruccionesDeVision({ flujo });
      assert.doesNotMatch(otro, /"embolsado"/, flujo);
    }
  });

  it("tiene las seis categorías y el contrato JSON", () => {
    const p = instruccionesDeVision(CTX);
    for (const c of ["basural", "volcadero", "rnh", "barrido", "limpieza_cestos", "otros"]) {
      assert.ok(p.includes(c), `falta la categoría ${c}`);
    }
    assert.ok(p.includes('"veredicto"'), "falta el contrato JSON");
  });

  it("nombra el trámite que corresponde", () => {
    assert.match(instruccionesDeVision(CTX), /retiro de residuos no habituales/);
    assert.match(
      instruccionesDeVision({ flujo: "reclamo_recoleccion" }),
      /falta de recolección/,
    );
  });
});

describe("evaluarFoto", () => {
  it("con el modelo caído devuelve no_evaluada, no lanza", async () => {
    const v = await evaluarFoto(IMAGEN, CTX, catalogoPrueba(), llamadaFalsa(new Error("502")));
    assert.deepEqual(v, VEREDICTO_NO_EVALUADO);
  });

  it("con modelo_vision vacío NO llama a nada: es el interruptor del panel", async () => {
    const config = new Map(catalogoPrueba().configuracion);
    config.set("modelo_vision", "");
    let llamadas = 0;
    const espia: typeof chat = async () => {
      llamadas++;
      throw new Error("no debería llamarse");
    };
    const v = await evaluarFoto(IMAGEN, CTX, catalogoPrueba({ configuracion: config }), espia);
    assert.deepEqual(v, VEREDICTO_NO_EVALUADO);
    assert.equal(llamadas, 0);
  });

  it("una imagen absurda de grande no se manda", async () => {
    let llamadas = 0;
    const espia: typeof chat = async () => {
      llamadas++;
      throw new Error("no debería llamarse");
    };
    const gigante = { datos: new Uint8Array(9 * 1024 * 1024), mime: "image/jpeg" };
    const v = await evaluarFoto(gigante, CTX, catalogoPrueba(), espia);
    assert.deepEqual(v, VEREDICTO_NO_EVALUADO);
    assert.equal(llamadas, 0);
  });

  it("el camino feliz devuelve lo que el modelo vio", async () => {
    const v = await evaluarFoto(
      IMAGEN,
      CTX,
      catalogoPrueba(),
      llamadaFalsa('{"veredicto":"no_corresponde","categoria":null,"detalle":"es una selfie"}'),
    );
    assert.equal(v.veredicto, "no_corresponde");
    assert.equal(v.detalle, "es una selfie");
  });
});
