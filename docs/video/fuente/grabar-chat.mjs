/**
 * Graba el chat web DE VERDAD para el video: `salida/chat/<toma>/` con un
 * cuadro por cada 1/30 s y `eventos.json` con el segundo en que pasó cada cosa.
 *
 * Necesita la demo levantada (sin credenciales, ver el README de la raíz):
 *
 *   cd platform/bots/migue-ambiente && pnpm demo:chat     # el bot, :3033
 *   cd platform/chat && pnpm dev                          # la página, :3034
 *   node docs/video/fuente/grabar-chat.mjs
 *
 * Por qué screencast y no `recordVideo` de Playwright: el video de Playwright
 * sale comprimido y a la resolución de la ventana; el screencast de Chromium
 * entrega cada cuadro que se pinta, nítido y al doble de densidad, con su hora.
 * Con esa hora se sincroniza después cada mensaje con la voz.
 */
import { createRequire } from "node:module";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Con require y no con import: así encuentra también un Playwright instalado
// globalmente, que es como viene en muchas máquinas con el navegador ya bajado.
const { chromium } = createRequire(import.meta.url)("playwright");

const aca = dirname(fileURLToPath(import.meta.url));
const destino = join(aca, "..", "salida", "chat");
const URL_CHAT = process.env.CHAT_DEMO_URL?.trim() || "http://localhost:3034/";
const ANCHO = 390;
const ALTO = 844;
const DENSIDAD = 2;
const FPS = 30;

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const navegador = await chromium.launch();

// La «foto» que manda el vecino: una ilustración, no una foto de nadie.
const foto = join(destino, "escombros.jpg");
mkdirSync(destino, { recursive: true });
{
  const p = await navegador.newPage({ viewport: { width: 1200, height: 900 } });
  await p.goto(`file://${join(aca, "escombros.svg")}`);
  await p.screenshot({ path: foto, type: "jpeg", quality: 90 });
  await p.close();
}

/** Abre una charla nueva, filma mientras corre `guion` y deja los cuadros. */
async function tomar(nombre, guion) {
  const carpeta = join(destino, nombre);
  rmSync(carpeta, { recursive: true, force: true });
  mkdirSync(carpeta, { recursive: true });

  const contexto = await navegador.newContext({
    viewport: { width: ANCHO, height: ALTO },
    deviceScaleFactor: DENSIDAD,
    locale: "es-AR",
    timezoneId: "America/Argentina/Tucuman",
  });
  const pagina = await contexto.newPage();
  await pagina.goto(URL_CHAT, { waitUntil: "networkidle" });
  await pagina.getByText("Ver opciones").waitFor();
  await espera(600);

  const cuadros = [];
  const cdp = await contexto.newCDPSession(pagina);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    cuadros.push({ t: metadata.timestamp, datos: Buffer.from(data, "base64") });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: ANCHO * DENSIDAD,
    maxHeight: ALTO * DENSIDAD,
  });
  const inicio = Date.now() / 1000;
  const eventos = {};
  const marcar = (evento) => (eventos[evento] = Number((Date.now() / 1000 - inicio).toFixed(3)));

  const escribir = async (texto, evento) => {
    // Se toca el campo antes de tipear, como hace cualquiera: después de mandar
    // una foto el foco queda donde estaba el diálogo, y sin el toque las teclas
    // no llegan.
    const campo = pagina.getByLabel("Escribí un mensaje");
    await campo.click();
    await campo.pressSequentially(texto, { delay: 55 });
    await espera(350);
    await pagina.getByLabel("Enviar", { exact: true }).click();
    marcar(evento);
  };
  const aparece = async (texto, evento) => {
    await pagina.getByText(texto).last().waitFor({ timeout: 20_000 });
    marcar(evento);
  };

  await espera(1200);
  await guion({ pagina, escribir, aparece, marcar });
  await espera(300);
  await cdp.send("Page.stopScreencast");
  const fin = Date.now() / 1000;
  await contexto.close();

  // El screencast manda un cuadro sólo cuando algo cambia. Para el video hace
  // falta uno cada 1/30 s: cada instante toma el último que se pintó.
  cuadros.sort((a, b) => a.t - b.t);
  const total = Math.floor((fin - inicio) * FPS);
  let j = 0;
  for (let n = 0; n < total; n++) {
    const t = inicio + n / FPS;
    while (j + 1 < cuadros.length && cuadros[j + 1].t <= t) j++;
    writeFileSync(join(carpeta, `${String(n).padStart(5, "0")}.jpg`), cuadros[j].datos);
  }
  writeFileSync(join(carpeta, "eventos.json"), JSON.stringify({ fps: FPS, cuadros: total, eventos }, null, 1));
  console.log(`${nombre}: ${(total / FPS).toFixed(1)} s, ${cuadros.length} cuadros pintados`, eventos);
}

await tomar("retiro", async ({ pagina, escribir, aparece, marcar }) => {
  await escribir("Hola! Quiero que me retiren unos escombros", "pide");
  await aparece("Para gestionar este pedido", "requisitos");
  await aparece("enviame ahora la foto", "pide_foto");
  await espera(1400);
  await pagina.locator('input[type="file"]').first().setInputFiles(foto);
  marcar("previa");
  await espera(1300);
  await pagina.getByLabel("Enviar la foto").click();
  marcar("foto");
  await aparece("Qué tipo de residuo", "pregunta_tipo");
  await espera(1500);
  await escribir("Son 4 bolsas de escombros", "cantidad");
  await aparece("Indicame la Dirección", "pide_direccion");
  await espera(1500);
  await escribir("Lamadrid 50, entre San Martín y Mendoza", "direccion");
  await aparece("Solicitud registrada", "confirmacion");
  await aparece("Te resultó fácil", "encuesta");
  await espera(2200);
  await pagina.getByText("Sí, fue fácil").last().click();
  marcar("voto");
  await espera(2500);
});

await tomar("gas", async ({ escribir, aparece }) => {
  await escribir("Hay olor a gas en la esquina de casa", "pide");
  await aparece("alejate del lugar", "deriva");
  await espera(3000);
});

await tomar("cubiertas", async ({ escribir, aparece }) => {
  await escribir("¿Dónde puedo dejar unas cubiertas viejas?", "pide");
  await aparece("neumáticos", "fija");
  await espera(3000);
});

await navegador.close();
