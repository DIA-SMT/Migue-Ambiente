/**
 * Telegram como puerta de entrada al chat web, de punta a punta: el vecino
 * escribe en Telegram, recibe el botón, lo abre y sigue la charla en la página.
 *
 * El bot y el canal web son los de verdad. Lo único falso es la API de Telegram,
 * que se intercepta antes de salir a la red.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Update, UserFromGetMe } from "grammy/types";
import { startHttpServer } from "@bots/core";
import type { ClienteRedis, MensajeEntrante } from "@migue/dominio";
import { puertosDemo } from "@migue/dominio/demo";
import { crearCanalWeb, type CanalWeb } from "../web/adaptador.ts";
import { MAXIMO_BYTES_FOTO } from "../web/fotos.ts";
import { crearSesiones } from "../web/sesiones.ts";
import { crearBot, type OpcionesAdaptador } from "./adaptador.ts";

const puertos = puertosDemo(() => undefined);

interface Envio {
  readonly chat_id: number;
  readonly text: string;
  readonly reply_markup?: { inline_keyboard: Array<Array<{ text: string; url?: string }>> };
}

function armar(
  enlaceAlChat: OpcionesAdaptador["enlaceAlChat"],
  falla: (envio: Envio) => boolean = () => false,
) {
  const enviados: Envio[] = [];
  const bot = crearBot({ token: "1:prueba", puertos, enlaceAlChat });
  bot.botInfo = { id: 1, is_bot: true, first_name: "Migue", username: "MigueBot" } as UserFromGetMe;
  bot.api.config.use(async (_anterior, metodo, datos) => {
    if (metodo === "sendMessage") {
      const envio = datos as unknown as Envio;
      if (falla(envio)) {
        return { ok: false, error_code: 400, description: "Bad Request: BUTTON_URL_INVALID" };
      }
      enviados.push(envio);
    }
    return { ok: true, result: true } as never;
  });

  let n = 0;
  const escribe = (text: string, quien = 987654, nombre = "Ana") =>
    bot.handleUpdate({
      update_id: ++n,
      message: {
        message_id: n,
        date: 1_787_000_000,
        text,
        chat: { id: quien, type: "private", first_name: nombre },
        from: { id: quien, is_bot: false, first_name: nombre },
      },
    } as Update);
  return { enviados, escribe };
}

const botonDe = (envio: Envio | undefined) => envio?.reply_markup?.inline_keyboard[0]?.[0];

describe("Telegram con el chat web encendido", () => {
  let servidor: Server;
  let canal: CanalWeb;
  let base = "";
  const atendidos: MensajeEntrante[] = [];

  before(async () => {
    const mapa = new Map<string, string>();
    const redis: ClienteRedis = {
      get: async (c) => mapa.get(c) ?? null,
      set: async (c, v) => void mapa.set(c, v),
      del: async (c) => void mapa.delete(c),
    };
    const { procesarMensaje } = await import("@migue/dominio");
    canal = crearCanalWeb({
      url: "https://chat.ejemplo.gob.ar",
      puertos,
      redis,
      sesiones: crearSesiones(redis),
      fotos: { guardar: async () => undefined },
      procesar: async (entrante, p) => {
        atendidos.push(entrante);
        return procesarMensaje(entrante, p);
      },
    });
    servidor = (await startHttpServer({
      port: 0,
      routes: canal.rutas,
      maxBodyBytes: MAXIMO_BYTES_FOTO,
    })) as Server;
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/chat`;
  });

  after(() => {
    canal.detener();
    servidor.close();
    servidor.closeAllConnections();
  });

  async function abrir(url: string, cookie = "") {
    const r = await fetch(`${base}/sesion`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ enlace: new URL(url).searchParams.get("c") }),
    });
    return {
      cookie: (r.headers.get("set-cookie") ?? "").split(";")[0]!,
      datos: (await r.json()) as { nueva: boolean; saludo: unknown[] },
    };
  }

  it("contesta con el botón, y al abrirlo la charla sigue en la página", async () => {
    const { enviados, escribe } = armar(canal.enlacePara);
    await escribe("/start");

    assert.equal(enviados.length, 1, "un solo mensaje: la invitación");
    assert.equal(enviados[0]!.chat_id, 987654);
    const boton = botonDe(enviados[0]);
    assert.equal(boton?.text, "Abrir el chat");
    assert.match(boton?.url ?? "", /^https:\/\/chat\.ejemplo\.gob\.ar\/\?c=[\w-]{16}$/);
    assert.equal(atendidos.length, 0, "en Telegram no se conversa");

    const { cookie, datos } = await abrir(boton!.url!);
    assert.equal(datos.nueva, true);
    assert.equal(datos.saludo.length, 2);

    const r = await fetch(`${base}/mensaje`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ id: "desde-telegram", seleccion: "retiro_no_habitual" }),
    });
    assert.equal(r.status, 200);
    assert.equal(atendidos[0]?.canal, "web");
    assert.equal(atendidos[0]?.nombreUsuario, "Ana");
  });

  it("dos vecinos de Telegram en la misma compu no comparten la charla", async () => {
    const { enviados, escribe } = armar(canal.enlacePara);
    await escribe("hola", 1, "Ana");
    await escribe("hola", 2, "Beto");
    const ana = await abrir(botonDe(enviados[0])!.url!);
    const beto = await abrir(botonDe(enviados[1])!.url!, ana.cookie);
    assert.equal(beto.datos.nueva, true);
    assert.notEqual(beto.cookie, ana.cookie);
  });

  it("volver a pedir el enlace sigue la misma charla", async () => {
    const uno = armar(canal.enlacePara);
    await uno.escribe("hola", 5);
    const antes = await abrir(botonDe(uno.enviados[0])!.url!);
    const otro = armar(canal.enlacePara); // Pasó la pausa.
    await otro.escribe("hola", 5);
    const despues = await abrir(botonDe(otro.enviados[0])!.url!, antes.cookie);
    assert.equal(despues.datos.nueva, false);
  });

  it("tres mensajes seguidos son una sola invitación", async () => {
    const { enviados, escribe } = armar(canal.enlacePara);
    await escribe("hola");
    await escribe("buenas");
    await escribe("una consulta");
    assert.equal(enviados.length, 1);
  });

  it("si Telegram rechaza el botón, manda el enlace escrito", async () => {
    const { enviados, escribe } = armar(canal.enlacePara, (e) => e.reply_markup !== undefined);
    await escribe("hola");
    assert.equal(enviados.length, 1);
    assert.match(enviados[0]!.text, /\n\nhttps:\/\/chat\.ejemplo\.gob\.ar\/\?c=[\w-]{16}$/);
  });

  it("si no se puede armar el enlace, se disculpa en vez de callarse", async () => {
    const { enviados, escribe } = armar(async () => {
      throw new Error("Redis no contesta");
    });
    await escribe("hola");
    assert.match(enviados[0]!.text, /^Tuve un problema/);
  });

  it("apagado, Telegram conversa como siempre", async () => {
    const { enviados, escribe } = armar(undefined);
    await escribe("hola");
    assert.ok(enviados.length >= 2);
    assert.ok(enviados.every((e) => botonDe(e)?.url === undefined));
  });
});
