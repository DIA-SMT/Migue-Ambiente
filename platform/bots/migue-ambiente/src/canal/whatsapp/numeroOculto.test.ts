/**
 * El vecino que usa un nombre de usuario y no muestra su número.
 *
 * Meta no manda su teléfono: ni `from` en el mensaje ni `wa_id` en el contacto.
 * En su lugar llega un identificador, y se le contesta con `recipient` en vez de
 * `to`. Antes ese mensaje se descartaba por no tener remitente, y el vecino no
 * recibía nada.
 *
 * Los sobres están armados con la forma que documenta Meta («Business-scoped
 * user IDs»). El identificador es inventado.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { puertosDemo } from "@migue/dominio/demo";
import type { MensajeEntrante, procesarMensaje } from "@migue/dominio";
import { crearAdaptadorWhatsApp } from "./adaptador.ts";
import { cuerpoDeEnvio } from "./cliente.ts";
import { normalizarMensaje } from "./normalizar.ts";
import type { EnvioWhatsApp } from "./renderizar.ts";
import { abrirEntrega } from "./webhook.ts";

const ID = "AR.10000000000000000001";

function sobre(mensajes: unknown[], contactos: unknown[]): unknown {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: { contacts: contactos, messages: mensajes } }] }],
  };
}

const OCULTO = sobre(
  [{ from_user_id: ID, id: "wamid.OCULTO", timestamp: "1787000000", type: "text", text: { body: "hola" } }],
  [{ profile: { name: "Ana", username: "ana.prueba" }, user_id: ID }],
);

describe("el vecino con el número oculto", () => {
  it("se lo reconoce por su identificador, con nombre y sin teléfono", () => {
    const [crudo] = abrirEntrega(OCULTO).mensajes;
    assert.equal(crudo?.de, ID);
    assert.equal(crudo?.telefono, null);
    assert.equal(crudo?.nombre, "Ana");

    const e = normalizarMensaje(crudo!);
    assert.equal(e?.canalUsuarioId, ID);
    assert.equal(e?.telefono, null, "el identificador no es un teléfono y no se guarda como tal");
    assert.equal(e?.texto, "hola");
  });

  it("si llegan los dos datos, vale el teléfono", () => {
    const [crudo] = abrirEntrega(
      sobre(
        [{ from: "5493810000001", from_user_id: ID, id: "wamid.DOS", type: "text", text: { body: "hola" } }],
        [{ profile: { name: "Ana" }, wa_id: "5493810000001", user_id: ID }],
      ),
    ).mensajes;
    assert.equal(crudo?.de, "5493810000001");
    assert.equal(crudo?.telefono, "5493810000001");
    assert.equal(crudo?.nombre, "Ana");
  });

  it("Migue conversa con él, y le contesta a él", async () => {
    const enviados: Array<{ a: string; envio: EnvioWhatsApp }> = [];
    const vistos: MensajeEntrante[] = [];
    const procesar: typeof procesarMensaje = async (entrante) => {
      vistos.push(entrante);
      return {
        salientes: [{ texto: "¡Hola!" }],
        conversacionId: "conv-1",
        origenRespuesta: "flujo" as const,
        flujoActivo: null,
        efectos: [],
        quitarBotones: false,
      };
    };
    const adaptador = crearAdaptadorWhatsApp({
      config: { token: "t", numeroId: "1" },
      puertos: puertosDemo(() => undefined),
      enviar: async (_c, a, envio) => {
        enviados.push({ a, envio });
        return "wamid.out";
      },
      marcarLeido: async () => undefined,
      procesar,
    });
    await adaptador.alLlegar(abrirEntrega(OCULTO), {});
    adaptador.detener();

    assert.equal(vistos.length, 1, "el mensaje no se descarta");
    assert.equal(vistos[0]?.telefono, null);
    assert.deepEqual(enviados.map((e) => e.a), [ID]);
  });

  it("también recibe la invitación al chat web, sin teléfono en el perfil", async () => {
    const enviados: string[] = [];
    const perfiles: unknown[] = [];
    const adaptador = crearAdaptadorWhatsApp({
      config: { token: "t", numeroId: "1" },
      puertos: puertosDemo(() => undefined),
      enlaceAlChat: async (perfil) => {
        perfiles.push(perfil);
        return "https://chat.ejemplo.gob.ar/?c=abc";
      },
      enviar: async (_c, a, envio) => {
        enviados.push(`${a} ${envio.tipo}`);
        return "wamid.out";
      },
      marcarLeido: async () => undefined,
      procesar: async () => assert.fail("con el chat web encendido WhatsApp no conversa"),
    });
    await adaptador.alLlegar(abrirEntrega(OCULTO), {});
    adaptador.detener();

    assert.deepEqual(enviados, [`${ID} enlace`]);
    assert.deepEqual(perfiles, [{ origen: `whatsapp:${ID}`, telefono: null, nombre: "Ana" }]);
  });
});

describe("a quién se le manda", () => {
  const envios: EnvioWhatsApp[] = [
    { tipo: "texto", texto: "hola" },
    { tipo: "botones", texto: "¿?", botones: [{ id: "a", titulo: "Sí" }] },
    { tipo: "enlace", texto: "Entrá", boton: "Abrir el chat", url: "https://chat.ejemplo.gob.ar" },
    { tipo: "lista", texto: "Elegí", boton: "Ver", filas: [{ id: "a", titulo: "Uno", descripcion: null }] },
  ];

  for (const envio of envios) {
    it(`${envio.tipo}: el identificador va en «recipient» y el teléfono en «to»`, () => {
      const oculto = cuerpoDeEnvio(ID, envio);
      assert.equal(oculto["recipient"], ID);
      assert.equal("to" in oculto, false, "Meta no acepta el identificador en «to»");

      const conNumero = cuerpoDeEnvio("5493810000001", envio);
      assert.equal(conNumero["to"], "5493810000001");
      assert.equal("recipient" in conNumero, false);
    });
  }
});
