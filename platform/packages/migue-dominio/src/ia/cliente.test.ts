/**
 * Lo que se le manda a OpenRouter sobre el razonamiento.
 *
 * Existe porque la falla que evita es muda: un modelo que gasta el cupo pensando
 * devuelve un texto vacío, el bot cae a su respaldo y no queda ningún error. Se
 * prueba con un `fetch` falso, sin red ni clave.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { chat, ErrorDeIA } from "./cliente.ts";

interface Cuerpo {
  readonly model: string;
  readonly max_tokens: number;
  readonly reasoning?: { readonly effort: string };
}

const fetchReal = globalThis.fetch;
const claveReal = process.env["OPENROUTER_API_KEY"];
let pedidos: Cuerpo[] = [];

/** Contesta con `estado(pedido)`: 200 con texto, u otro código con un error. */
function openRouterFalso(estado: (cuerpo: Cuerpo) => number): void {
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const cuerpo = JSON.parse(String(init.body)) as Cuerpo;
    pedidos.push(cuerpo);
    const codigo = estado(cuerpo);
    return codigo === 200
      ? Response.json({ model: cuerpo.model, choices: [{ message: { content: "{}" } }] })
      : Response.json({ error: { message: "no se puede" } }, { status: codigo });
  }) as typeof fetch;
}

const MENSAJES = [{ role: "user", content: "hola" }] as const;

describe("chat: razonamiento", () => {
  beforeEach(() => {
    pedidos = [];
    process.env["OPENROUTER_API_KEY"] = "de-prueba";
  });
  afterEach(() => {
    globalThis.fetch = fetchReal;
    if (claveReal === undefined) delete process.env["OPENROUTER_API_KEY"];
    else process.env["OPENROUTER_API_KEY"] = claveReal;
  });

  it("manda el esfuerzo pedido y respeta el cupo", async () => {
    openRouterFalso(() => 200);
    await chat({ modelo: "a", mensajes: MENSAJES, maxTokens: 1000, razonamiento: "bajo" });
    await chat({ modelo: "a", mensajes: MENSAJES, maxTokens: 500, razonamiento: "ninguno" });
    assert.deepEqual(
      pedidos.map((p) => [p.reasoning?.effort, p.max_tokens]),
      [["low", 1000], ["none", 500]],
    );
  });

  it("sin pedirlo, no manda nada y decide el modelo", async () => {
    openRouterFalso(() => 200);
    await chat({ modelo: "a", mensajes: MENSAJES });
    assert.equal("reasoning" in pedidos[0]!, false);
  });

  it("si el modelo razona siempre, reintenta con poco y más cupo, y lo recuerda", async () => {
    openRouterFalso((c) => (c.reasoning?.effort === "none" ? 400 : 200));
    const opciones = { modelo: "razona-siempre", mensajes: MENSAJES, maxTokens: 500, razonamiento: "ninguno" } as const;
    await chat(opciones);
    await chat(opciones);
    assert.deepEqual(
      pedidos.map((p) => [p.reasoning?.effort, p.max_tokens]),
      // La segunda vez va directo: el rechazo no se paga en cada mensaje.
      [["none", 500], ["low", 1500], ["low", 1500]],
    );
  });

  it("un 400 por otro motivo sale como error, y no marca al modelo", async () => {
    openRouterFalso(() => 400);
    const opciones = { modelo: "no-existe", mensajes: MENSAJES, razonamiento: "ninguno" } as const;
    await assert.rejects(chat(opciones), (e) => e instanceof ErrorDeIA && e.estado === 400);
    await assert.rejects(chat(opciones));
    assert.deepEqual(pedidos.map((p) => p.reasoning?.effort), ["none", "low", "none", "low"]);
  });

  it("otro error no se confunde con ése: una clave inválida no se reintenta", async () => {
    openRouterFalso(() => 401);
    await assert.rejects(chat({ modelo: "a", mensajes: MENSAJES, razonamiento: "ninguno" }));
    assert.equal(pedidos.length, 1);
  });
});
