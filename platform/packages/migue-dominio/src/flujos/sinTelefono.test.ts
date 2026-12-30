/**
 * Un pedido sin teléfono es un pedido completo.
 *
 * Decidido el 30/12/2026: el teléfono se usa cuando llega solo —en WhatsApp— y
 * si no llega queda vacío. No se le pide al vecino ni frena el pedido. Telegram
 * no lo da, el chat web abierto directo tampoco, y en WhatsApp se puede ocultar.
 *
 * No vale para las solicitudes de programas (`programas.ts`): Separá Fuera de
 * Avenidas pide un teléfono de contacto entre sus datos.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flujoReclamoBasural } from "./reclamoBasural.ts";
import { flujoReclamoRecoleccion } from "./reclamoRecoleccion.ts";
import { flujoRetiroNoHabitual } from "./retiroNoHabitual.ts";
import { efectoDe, simular, type Turno } from "./_fixtures.ts";

const TRAMITES = [
  {
    nombre: "un retiro",
    flujo: flujoRetiroNoHabitual,
    turnos: [
      { imagen: "foto-1" },
      { texto: "4 bolsas de escombros" },
      { texto: "Lamadrid 50 entre Salta y Corrientes" },
    ],
  },
  { nombre: "una falta de recolección", flujo: flujoReclamoRecoleccion, turnos: [{ texto: "Lavalle al 523" }] },
  {
    nombre: "un basural",
    flujo: flujoReclamoBasural,
    turnos: [{ texto: "Lavalle 523" }, { texto: "no tengo foto" }],
  },
] as const;

describe("sin teléfono el pedido se carga igual, y no se pide", () => {
  for (const { nombre, flujo, turnos } of TRAMITES) {
    for (const canal of ["telegram", "whatsapp", "web"] as const) {
      it(`${nombre}, por ${canal}`, () => {
        // Los mensajes de `simular` no traen teléfono: es el caso a probar.
        const s = simular(flujo, turnos.map((t): Turno => ({ ...t, canal })));
        assert.equal(s.estado, null, "el trámite terminó");
        assert.ok(efectoDe(s.efectos, "crear_ticket"), "y quedó cargado");
        for (const dicho of s.dichos) assert.doesNotMatch(dicho, /tel[eé]fono|celular/i);
      });
    }
  }
});
