/**
 * WhatsApp como puerta de entrada al chat web: contesta con un botón y no
 * conversa. El modo conversación sigue probado en `adaptador.test.ts`.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { puertosDemo } from "@migue/dominio/demo";
import { crearAdaptadorWhatsApp } from "./adaptador.ts";
import { cuerpoDeEnvio, type enviarMensaje } from "./cliente.ts";
import type { EnvioWhatsApp } from "./renderizar.ts";
import type { MensajeCrudo } from "./webhook.ts";

function texto(id: string, de = "5493810000001"): MensajeCrudo {
  return {
    id, de, telefono: de, tipo: "text", nombre: "Ana", timestamp: "1787000000",
    crudo: { id, from: de, type: "text", text: { body: "hola" } },
  };
}

function armar(fallan: (e: EnvioWhatsApp) => boolean = () => false) {
  const enviados: Array<{ a: string; envio: EnvioWhatsApp }> = [];
  const perfiles: unknown[] = [];
  const enviar: typeof enviarMensaje = async (_c, a, envio) => {
    if (fallan(envio)) throw new Error("Meta no quiso");
    enviados.push({ a, envio });
    return "wamid.out";
  };
  const adaptador = crearAdaptadorWhatsApp({
    config: { token: "t", numeroId: "1" },
    puertos: puertosDemo(() => undefined),
    enlaceAlChat: async (perfil) => {
      perfiles.push(perfil);
      return "https://chat.ejemplo.gob.ar/?c=abc";
    },
    enviar,
    marcarLeido: async () => undefined,
    procesar: async () => assert.fail("con el chat web encendido WhatsApp no conversa"),
  });
  const llega = (...mensajes: MensajeCrudo[]) => adaptador.alLlegar({ mensajes, estados: 0 }, {});
  return { adaptador, enviados, perfiles, llega };
}

describe("WhatsApp con el chat web encendido", () => {
  it("contesta con el botón y el enlace de ese vecino", async () => {
    const { adaptador, enviados, perfiles, llega } = armar();
    await llega(texto("w1"));
    adaptador.detener();

    assert.equal(enviados.length, 1);
    const { a, envio } = enviados[0]!;
    assert.equal(a, "5493810000001");
    assert.ok(envio.tipo === "enlace");
    assert.equal(envio.url, "https://chat.ejemplo.gob.ar/?c=abc");
    assert.ok([...envio.boton].length <= 20, "Meta rechaza un botón de más de 20");
    assert.match(envio.texto, /chat web/);
    assert.deepEqual(perfiles, [
      { origen: "whatsapp:5493810000001", telefono: "5493810000001", nombre: "Ana" },
    ]);
  });

  it("tres mensajes seguidos son una sola invitación, pero una por vecino", async () => {
    const { adaptador, enviados, llega } = armar();
    await llega(texto("w1"), texto("w2"), texto("w3"), texto("w4", "5493810000002"));
    adaptador.detener();
    assert.deepEqual(enviados.map((e) => e.a), ["5493810000001", "5493810000002"]);
  });

  it("si Meta rechaza el botón, manda el enlace escrito", async () => {
    const { adaptador, enviados, llega } = armar((e) => e.tipo === "enlace");
    await llega(texto("w1"));
    adaptador.detener();
    const { envio } = enviados[0]!;
    assert.ok(envio.tipo === "texto");
    assert.match(envio.texto, /https:\/\/chat\.ejemplo\.gob\.ar\/\?c=abc$/);
  });

  it("el cuerpo tiene la forma de un cta_url de la Cloud API", () => {
    const cuerpo = cuerpoDeEnvio("549381", { tipo: "enlace", texto: "Hola", boton: "Abrir", url: "https://x.ar" });
    assert.deepEqual(cuerpo["interactive"], {
      type: "cta_url",
      body: { text: "Hola" },
      action: { name: "cta_url", parameters: { display_text: "Abrir", url: "https://x.ar" } },
    });
  });
});
