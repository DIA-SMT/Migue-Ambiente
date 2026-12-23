/**
 * La entrega de lo que contesta un asesor. Lo que importa: que llegue una sola
 * vez, y que lo que el asesor ve en el panel sea lo que pasó.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GrammyError } from "grammy";
import type { Catalogo, MensajeSaliente, RespuestaPorEntregar } from "@migue/dominio";
import { puertosDemo } from "@migue/dominio/demo";
import { barrerRespuestas, type DatosDeRespuestas } from "./respuestasAsesor.ts";

const DIA = 24 * 60 * 60;

const respuesta = (parcial: Partial<RespuestaPorEntregar> = {}): RespuestaPorEntregar => ({
  id: "r-1",
  texto: "Pasamos el martes a la mañana.",
  canal: "telegram",
  canalUsuarioId: "987654",
  conversacionId: "c-1",
  ...parcial,
});

function escenario(pendientes: RespuestaPorEntregar[], alMandar?: () => never) {
  const mandados: { chat: string; texto: string }[] = [];
  const buzon: { usuario: string; texto: string; vida: number | undefined }[] = [];
  const anotadas = new Map<string, string | null>();
  const transcriptas: string[] = [];
  const tomadas = new Set<string>();
  const datos: DatosDeRespuestas = {
    pendientes: async () => pendientes,
    tomar: async (id) => !tomadas.has(id) && Boolean(tomadas.add(id)),
    anotar: async (id, motivo) => void anotadas.set(id, motivo),
    transcribir: async (_c, m) => (transcriptas.push(m.texto), "m-1"),
    catalogo: () => puertosDemo(() => undefined).obtenerCatalogo() as Promise<Catalogo>,
  };
  const bot = {
    api: {
      sendMessage: async (chat: string, texto: string) => {
        alMandar?.();
        mandados.push({ chat, texto });
      },
    },
  } as unknown as Parameters<typeof barrerRespuestas>[0];
  const web = {
    dejarEnBuzon: async (usuario: string, s: MensajeSaliente, vida?: number) =>
      void buzon.push({ usuario, texto: s.texto, vida }),
  };
  return { mandados, buzon, anotadas, transcriptas, tomadas, datos, bot, web };
}

describe("barrerRespuestas", () => {
  it("por Telegram la manda con el encabezado, la anota y la deja en la charla", async () => {
    const e = escenario([respuesta()]);
    assert.equal(await barrerRespuestas(e.bot, e.web, e.datos), 1);
    assert.equal(e.mandados[0]!.chat, "987654");
    assert.match(e.mandados[0]!.texto, /equipo de Ambiente[\s\S]*Pasamos el martes a la mañana\./);
    assert.doesNotMatch(e.mandados[0]!.texto, /\{respuesta\}/);
    assert.equal(e.anotadas.get("r-1"), null);
    assert.deepEqual(e.transcriptas, [e.mandados[0]!.texto]);
  });

  it("en el chat web queda en el buzón un mes", async () => {
    const e = escenario([respuesta({ canal: "web", canalUsuarioId: "web-abc" })]);
    await barrerRespuestas(e.bot, e.web, e.datos);
    assert.equal(e.buzon[0]!.usuario, "web-abc");
    assert.equal(e.buzon[0]!.vida, 30 * DIA);
    assert.equal(e.anotadas.get("r-1"), null);
  });

  it("dos barridos a la vez la mandan una sola vez", async () => {
    const e = escenario([respuesta()]);
    await Promise.all([barrerRespuestas(e.bot, e.web, e.datos), barrerRespuestas(e.bot, e.web, e.datos)]);
    assert.equal(e.mandados.length, 1);
  });

  it("si el vecino bloqueó al bot, el asesor lo lee en castellano y no queda en la charla", async () => {
    const e = escenario([respuesta()], () => {
      throw new GrammyError("x", { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, "sendMessage", {});
    });
    assert.equal(await barrerRespuestas(e.bot, e.web, e.datos), 0);
    assert.match(e.anotadas.get("r-1") ?? "", /bloqueó a Migue/);
    assert.deepEqual(e.transcriptas, []);
  });

  it("una que falla no frena a la que sigue", async () => {
    const e = escenario([respuesta({ canalUsuarioId: null, conversacionId: null }), respuesta({ id: "r-2" })]);
    assert.equal(await barrerRespuestas(e.bot, e.web, e.datos), 1);
    assert.match(e.anotadas.get("r-1") ?? "", /no hay a quién mandársela/);
    assert.equal(e.anotadas.get("r-2"), null);
  });

  it("con el chat web apagado, la respuesta espera y no se da por fallida", async () => {
    const e = escenario([respuesta({ canal: "web" })]);
    await barrerRespuestas(e.bot, null, e.datos);
    assert.equal(e.tomadas.size, 0);
    assert.equal(e.anotadas.size, 0);
  });

  it("por WhatsApp no se manda: queda como fallida, con el motivo", async () => {
    const e = escenario([respuesta({ canal: "whatsapp" })]);
    await barrerRespuestas(e.bot, e.web, e.datos);
    assert.match(e.anotadas.get("r-1") ?? "", /todavía no se puede responder/);
  });
});
