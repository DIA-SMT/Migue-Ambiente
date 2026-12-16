// Arma el video: recorre escenas.html cuadro por cuadro, codifica con ffmpeg y
// le pone la narración.
//
//   node fuente/renderizar.mjs                  el video entero
//   node fuente/renderizar.mjs --desde 60 --hasta 95   un tramo, para revisar
//   node fuente/renderizar.mjs --cuadros 12,64.5,100   sólo esas fotos (PNG)
//   node fuente/renderizar.mjs --srt            sólo el archivo de subtítulos
//   node fuente/renderizar.mjs --servir         deja el servidor andando para
//                                               abrir escenas.html a mano
//
// Necesita antes `narrar.mjs` (salida/narracion.wav y salida/tiempos.json) y
// `grabar-chat.mjs` (salida/chat/). Deja en salida/:
//   migue-ambiente-como-funciona.mp4   con los subtítulos quemados
//   migue-ambiente-como-funciona.srt   los mismos subtítulos, aparte

import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");

const AQUI = dirname(fileURLToPath(import.meta.url));
const VIDEO = resolve(AQUI, "..");
const RAIZ = resolve(VIDEO, "../.."); // el repo: las escenas usan /marca y el logo del panel
const SALIDA = join(VIDEO, "salida");
const FPS = 30;
const NOMBRE = "migue-ambiente-como-funciona";

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(`--${n}`);
  return i < 0 ? undefined : args[i + 1];
};
const bandera = (n) => args.includes(`--${n}`);

// ---------------------------------------------------------------- servidor
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".woff2": "font/woff2", ".css": "text/css",
};
const servidor = createServer((req, res) => {
  const ruta = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  const archivo = join(RAIZ, ruta);
  if (!archivo.startsWith(RAIZ) || !existsSync(archivo) || statSync(archivo).isDirectory()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TIPOS[extname(archivo)] ?? "application/octet-stream" });
  createReadStream(archivo).pipe(res);
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const PAGINA = `http://127.0.0.1:${servidor.address().port}/docs/video/fuente/escenas.html`;

if (bandera("servir")) {
  console.log(`Abrí ${PAGINA}?t=0  (barra espaciadora: reproducir)`);
  await new Promise(() => {});
}

// ---------------------------------------------------------------- navegador
const navegador = await chromium.launch();
async function abrir(t, extra = "") {
  const pagina = await navegador.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  pagina.on("pageerror", (e) => console.error("Error en la página:", e.message));
  await pagina.goto(`${PAGINA}?t=${t}${extra}`);
  await pagina.waitForFunction(() => window.listo === true, null, { timeout: 60_000 });
  const fuentes = await pagina.evaluate(() =>
    ["800 64px Archivo", "600 30px Asap", "500 20px 'JetBrains Mono'"].filter((f) => !document.fonts.check(f)),
  );
  if (fuentes.length) throw new Error(`No cargaron las fuentes: ${fuentes.join(", ")}`);
  return pagina;
}
const dibujar = (pagina, t) => pagina.evaluate((t) => window.dibujar(t), t);

// ---------------------------------------------------------------- sólo subtítulos
if (bandera("srt")) {
  const pagina = await abrir(0);
  escribirSrt(await pagina.evaluate(() => window.SUBS));
  await navegador.close();
  servidor.close();
  console.log(join(SALIDA, `${NOMBRE}.srt`));
  process.exit(0);
}

// ---------------------------------------------------------------- sólo fotos
if (opcion("cuadros")) {
  const dir = join(SALIDA, "cuadros");
  mkdirSync(dir, { recursive: true });
  const pagina = await abrir(0, bandera("sinsubs") ? "&sinsubs" : "");
  for (const t of opcion("cuadros").split(",").map(Number)) {
    await dibujar(pagina, t);
    const archivo = join(dir, `t-${t.toFixed(2).padStart(6, "0")}.png`);
    await pagina.screenshot({ path: archivo });
    console.log(archivo);
  }
  await navegador.close();
  servidor.close();
  process.exit(0);
}

// ---------------------------------------------------------------- el video
const duracion = await (async () => {
  const p = await abrir(0);
  const d = await p.evaluate(() => window.DURACION);
  const subs = await p.evaluate(() => window.SUBS);
  await p.close();
  escribirSrt(subs);
  return d;
})();

const desde = Number(opcion("desde") ?? 0);
const hasta = Math.min(duracion, Number(opcion("hasta") ?? duracion));
const total = Math.round((hasta - desde) * FPS);
const partes = Math.max(1, Math.min(Number(opcion("hilos") ?? 3), availableParallelism()));
const TRAMOS = join(SALIDA, "tramos");
rmSync(TRAMOS, { recursive: true, force: true });
mkdirSync(TRAMOS, { recursive: true });

console.log(`${total} cuadros (${desde}–${hasta.toFixed(1)} s) en ${partes} tramos…`);
let hechos = 0;
const inicio = Date.now();
const avisar = setInterval(() => {
  const s = (Date.now() - inicio) / 1000;
  process.stdout.write(`\r  ${hechos}/${total} cuadros · ${s.toFixed(0)} s · faltan ~${(((total - hechos) * s) / Math.max(1, hechos)).toFixed(0)} s   `);
}, 2000);

async function tramo(k) {
  const a = Math.floor((total * k) / partes);
  const b = Math.floor((total * (k + 1)) / partes);
  const archivo = join(TRAMOS, `tramo-${k}.mp4`);
  const ffmpeg = spawn("ffmpeg", [
    "-y", "-loglevel", "error",
    "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
    "-r", String(FPS), archivo,
  ], { stdio: ["pipe", "inherit", "inherit"] });
  const terminado = new Promise((ok, mal) => ffmpeg.on("close", (c) => (c === 0 ? ok() : mal(new Error(`ffmpeg salió con ${c}`)))));
  const pagina = await abrir(desde + a / FPS);
  for (let n = a; n < b; n++) {
    await dibujar(pagina, desde + n / FPS);
    const cuadro = await pagina.screenshot({ type: "jpeg", quality: 95 });
    if (!ffmpeg.stdin.write(cuadro)) await new Promise((r) => ffmpeg.stdin.once("drain", r));
    hechos++;
  }
  ffmpeg.stdin.end();
  await terminado;
  await pagina.close();
  return archivo;
}

const archivos = await Promise.all([...Array(partes).keys()].map(tramo));
clearInterval(avisar);
console.log(`\n  listo en ${((Date.now() - inicio) / 1000).toFixed(0)} s`);
await navegador.close();
servidor.close();

writeFileSync(join(TRAMOS, "lista.txt"), archivos.map((a) => `file '${a}'`).join("\n") + "\n");
const final = join(SALIDA, desde === 0 && hasta === duracion ? `${NOMBRE}.mp4` : `prueba-${desde}-${hasta.toFixed(0)}.mp4`);
await correr("ffmpeg", [
  "-y", "-loglevel", "error",
  "-f", "concat", "-safe", "0", "-i", join(TRAMOS, "lista.txt"),
  "-ss", String(desde), "-t", String(hasta - desde), "-i", join(SALIDA, "narracion.wav"),
  "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
  "-movflags", "+faststart", "-shortest", final,
]);
rmSync(TRAMOS, { recursive: true, force: true });
console.log(final);

// ---------------------------------------------------------------- ayudas
function correr(cmd, argumentos) {
  return new Promise((ok, mal) =>
    spawn(cmd, argumentos, { stdio: "inherit" }).on("close", (c) => (c === 0 ? ok() : mal(new Error(`${cmd} salió con ${c}`)))),
  );
}

function escribirSrt(subs) {
  const hora = (s) => {
    const ms = Math.max(0, Math.round(s * 1000));
    const p = (n, l = 2) => String(n).padStart(l, "0");
    return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  const srt = subs.map((x, i) => `${i + 1}\n${hora(x.desde)} --> ${hora(x.hasta)}\n${x.texto}\n`).join("\n");
  writeFileSync(join(SALIDA, `${NOMBRE}.srt`), srt);
}
