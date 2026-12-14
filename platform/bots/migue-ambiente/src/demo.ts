/**
 * El chat web sin credenciales de producción: `pnpm demo:chat`.
 *
 * Levanta el canal web de verdad —las mismas rutas, sesiones y enlaces que en
 * producción— sobre los puertos en memoria del dominio. Sirve para trabajar en
 * la página y para mostrarla. Los pedidos que se creen se imprimen acá.
 *
 * Con TELEGRAM_TOKEN_PRUEBA además enciende un bot de Telegram, para probar el
 * recorrido entero desde el teléfono: se le escribe, contesta con el botón y la
 * charla sigue en la página.
 */
import { networkInterfaces } from "node:os";
import { createLogger, installShutdownHandlers, int, onShutdown, startHttpServer, str } from "@bots/core";
import type { ClienteRedis } from "@migue/dominio";
import { puertosDemo } from "@migue/dominio/demo";
import { crearBot } from "./canal/telegram/adaptador.ts";
import { crearCanalWeb } from "./canal/web/adaptador.ts";
import { MAXIMO_BYTES_FOTO } from "./canal/web/fotos.ts";
import { crearSesiones } from "./canal/web/sesiones.ts";

const log = createLogger("demo");

const token = str("TELEGRAM_TOKEN_PRUEBA", "").trim();

// Telegram le entrega cada mensaje a UN solo proceso. Con el token de producción
// esta demo le sacaría los mensajes al bot que está atendiendo, y de paso
// descartaría los pendientes: se frena antes de conectarse.
if (token !== "" && token === process.env["TELEGRAM_BOT_TOKEN"]?.trim()) {
  log.fatal("TELEGRAM_TOKEN_PRUEBA es el token de producción: creá otro bot con @BotFather");
  process.exit(1);
}

/** La dirección de esta máquina en la red: «localhost», en el teléfono, es el teléfono. */
function enLaRed(): string {
  const placa = Object.values(networkInterfaces())
    .flat()
    .find((i) => i !== undefined && i.family === "IPv4" && !i.internal);
  return placa?.address ?? "localhost";
}

const memoria = new Map<string, string>();
const redis: ClienteRedis = {
  get: async (clave) => memoria.get(clave) ?? null,
  set: async (clave, valor) => void memoria.set(clave, valor),
  del: async (clave) => void memoria.delete(clave),
};

const puertos = puertosDemo((que, datos) => log.info(datos, `se habría guardado: ${que}`));
const url = str("CHAT_URL", "").trim() || `http://${token === "" ? "localhost" : enLaRed()}:3034`;

const canal = crearCanalWeb({
  url,
  puertos,
  redis,
  sesiones: crearSesiones(redis),
  // Las fotos se aceptan y se tiran: la demo no las mira ni las archiva.
  fotos: { guardar: async () => undefined },
});

await startHttpServer({
  port: int("CHAT_API_PUERTO", 3033),
  routes: canal.rutas,
  maxBodyBytes: MAXIMO_BYTES_FOTO,
});
onShutdown("chat web", () => canal.detener());

log.info(
  {
    enlace: await canal.enlacePara({
      origen: "demo:1",
      telefono: "5493810000000",
      nombre: "Vecino de prueba",
    }),
  },
  "así es el enlace que le llegaría a un vecino",
);

if (token === "") {
  installShutdownHandlers();
  log.info("Telegram apagado: cargá TELEGRAM_TOKEN_PRUEBA para probarlo");
} else {
  const bot = crearBot({ token, puertos, enlaceAlChat: canal.enlacePara });
  onShutdown("telegram", () => bot.stop());
  installShutdownHandlers();
  await bot.start({
    drop_pending_updates: true,
    onStart: (yo) => log.info({ bot: `https://t.me/${yo.username}`, chat: url }, "escribile a este bot"),
  });
}
