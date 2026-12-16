/**
 * La narración del video: `guion.json` → `salida/narracion.wav` + `salida/tiempos.json`.
 *
 *   OPENROUTER_API_KEY=… node narrar.mjs            # pide sólo las escenas que faltan
 *   OPENROUTER_API_KEY=… node narrar.mjs --rehacer  # las pide todas de nuevo
 *
 * LA VOZ. Se usa Fish Audio S3 Pro, el modelo de voz más natural de los que
 * OpenRouter ofrece gratis. No tiene voces con nombre: sin referencia, elige
 * una distinta en cada pedido, y el video cambiaba de narrador entre escenas.
 * Por eso cada pedido lleva `voz-de-referencia.mp3` —una muestra que generó el
 * mismo modelo, no la grabación de ninguna persona— y el modelo la imita.
 *
 * UN PEDIDO POR ESCENA, y no el guion entero de una vez: con todo el texto
 * junto, Fish tarda tanto en devolver los tiempos por palabra que OpenRouter
 * corta con un 504. Escena por escena tarda unos segundos cada una.
 *
 * Los tiempos por palabra sirven para dos cosas: los subtítulos, y que cada
 * animación aparezca cuando la voz nombra lo que muestra.
 *
 * Variables opcionales: MODELO (por defecto fish-audio/s3-pro:free).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aca = dirname(fileURLToPath(import.meta.url));
const salida = join(aca, "..", "salida");
const crudas = join(salida, "voz");
mkdirSync(crudas, { recursive: true });

const guion = JSON.parse(readFileSync(join(aca, "..", "guion.json"), "utf8"));
const MODELO = process.env.MODELO?.trim() || "fish-audio/s3-pro:free";
const REHACER = process.argv.includes("--rehacer");

/** Lo que dice `voz-de-referencia.mp3`, palabra por palabra: el modelo lo necesita. */
const DICHO_EN_LA_REFERENCIA =
  "Cuando un vecino de San Miguel de Tucumán le escribe a Migue, por Telegram, por WhatsApp o desde el " +
  "chat web, todo llega al mismo lugar. Primero se fija si el tema es de otro organismo, como el gas o el " +
  "agua. Y si es nuestro, en un par de minutos te deja pedido el retiro de escombros, con foto y todo.";

/** Aire antes de que hable la voz en cada escena, y después de que termina. */
const AIRE_ANTES = 0.8;
const AIRE_DESPUES = 1.0;
const MUESTREO = 48000;

const duracionDe = (archivo) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", archivo]).toString());

// ---------------------------------------------------------------------------
// 1. Pedir cada escena
// ---------------------------------------------------------------------------

const referencia = `data:audio/mpeg;base64,${readFileSync(join(aca, "voz-de-referencia.mp3")).toString("base64")}`;

async function pedir(escena) {
  const clave = process.env.OPENROUTER_API_KEY?.trim();
  if (!clave) throw new Error("Falta OPENROUTER_API_KEY");
  for (let intento = 1; ; intento++) {
    const r = await fetch("https://openrouter.ai/api/v1/audio/speech", {
      method: "POST",
      // `x-api-key` además de Authorization: OpenRouter acepta las dos, y hay
      // proxies que reescriben Authorization.
      headers: { Authorization: `Bearer ${clave}`, "x-api-key": clave, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODELO,
        input: escena.narracion,
        response_format: "mp3",
        timestamp_granularities: ["word"],
        input_references: [
          { type: "input_audio", input_audio: { data: referencia } },
          { type: "text", text: DICHO_EN_LA_REFERENCIA },
        ],
      }),
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (r.ok) {
      const cuerpo = await r.json();
      if (!Array.isArray(cuerpo.words)) throw new Error(`${escena.id}: la respuesta no trae tiempos por palabra`);
      return cuerpo;
    }
    const error = (await r.text()).slice(0, 300);
    // Los modelos gratuitos tienen límite por minuto: se espera y se reintenta.
    if (intento < 4 && (r.status === 429 || r.status >= 500)) {
      console.warn(`  ${escena.id}: ${r.status}, reintento en ${10 * intento} s`);
      await new Promise((ok) => setTimeout(ok, 10_000 * intento));
      continue;
    }
    throw new Error(`${escena.id}: OpenRouter respondió ${r.status}: ${error}`);
  }
}

for (const escena of guion.escenas) {
  const audio = join(crudas, `${escena.id}.mp3`);
  const palabras = join(crudas, `${escena.id}.palabras.json`);
  if (!REHACER && existsSync(audio) && existsSync(palabras)) continue;
  const cuerpo = await pedir(escena);
  writeFileSync(audio, Buffer.from(cuerpo.audio, "base64"));
  writeFileSync(palabras, JSON.stringify(cuerpo.words, null, 1));
  console.log(`  ${escena.id}: ${cuerpo.words.length} palabras, ${duracionDe(audio).toFixed(1)} s`);
}

// ---------------------------------------------------------------------------
// 2. Cada palabra del guion, con su tiempo
// ---------------------------------------------------------------------------

/** Para comparar palabras: sin tildes, sin signos, en minúscula. */
const limpiar = (s) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Los subtítulos muestran el texto del guion, con sus signos; los tiempos son
 * los del modelo, que devuelve las palabras peladas y a veces partidas. Se
 * recorre el guion y se busca cada palabra un poco más adelante en lo dicho.
 */
function alinear(narracion, dichas) {
  const utiles = dichas.filter((p) => limpiar(p.text) !== "");
  let cursor = 0;
  const halladas = [];
  for (const palabra of narracion.split(/\s+/).filter((p) => limpiar(p) !== "")) {
    const buscada = limpiar(palabra).slice(0, 3);
    let i = cursor;
    while (i < Math.min(utiles.length, cursor + 6) && !limpiar(utiles[i].text).startsWith(buscada)) i++;
    if (i < utiles.length && i < cursor + 6) {
      halladas.push({ texto: palabra, inicio: utiles[i].start, fin: utiles[i].end });
      cursor = i + 1;
    } else {
      const previa = halladas.at(-1);
      halladas.push({ texto: palabra, inicio: previa?.fin ?? 0, fin: previa?.fin ?? 0, perdida: true });
    }
  }
  return halladas;
}

// ---------------------------------------------------------------------------
// 3. Recortar, sumar aire y pegar
// ---------------------------------------------------------------------------

const partes = [];
const tiempos = [];
let reloj = 0;
for (const [n, escena] of guion.escenas.entries()) {
  const audio = join(crudas, `${escena.id}.mp3`);
  const palabras = alinear(escena.narracion, JSON.parse(readFileSync(join(crudas, `${escena.id}.palabras.json`), "utf8")));
  const perdidas = palabras.filter((p) => p.perdida).length;
  if (perdidas > 0) console.warn(`  ${escena.id}: ${perdidas} palabra(s) sin tiempo propio`);

  // Se recorta el silencio que el modelo deja en las puntas, sin comerse la
  // cola de la última palabra.
  const desde = Math.max(0, palabras[0].inicio - 0.06);
  const hasta = Math.min(duracionDe(audio), palabras.at(-1).fin + 0.3);
  const parte = join(salida, `parte-${String(n).padStart(2, "0")}.wav`);
  execFileSync("ffmpeg", [
    // -ss y -to ANTES de -i: recortan la entrada. Después de -i recortarían la
    // salida, que ya tiene el aire sumado, y se comían el final de la voz.
    "-loglevel", "error", "-y", "-ss", desde.toFixed(3), "-to", hasta.toFixed(3), "-i", audio,
    // Fundidos cortísimos: evitan el «clic» de cortar una onda en cualquier lado.
    "-af", `afade=t=in:d=0.02,afade=t=out:st=${(hasta - desde - 0.08).toFixed(3)}:d=0.08,` +
      `adelay=${Math.round(AIRE_ANTES * 1000)}:all=1,apad=pad_dur=${AIRE_DESPUES}`,
    "-ar", String(MUESTREO), "-ac", "1", parte,
  ]);
  partes.push(parte);

  const duracion = duracionDe(parte);
  const corrimiento = reloj + AIRE_ANTES - desde;
  tiempos.push({
    id: escena.id,
    inicio: Number(reloj.toFixed(3)),
    fin: Number((reloj + duracion).toFixed(3)),
    palabras: palabras.map((p) => ({
      texto: p.texto,
      inicio: Number((p.inicio + corrimiento).toFixed(3)),
      fin: Number((p.fin + corrimiento).toFixed(3)),
    })),
  });
  reloj += duracion;
}

const lista = join(salida, "partes.txt");
writeFileSync(lista, partes.map((p) => `file '${p}'`).join("\n"));
// Nivel para web: -16 LUFS integrados, picos a -1,5 dB.
execFileSync("ffmpeg", [
  "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lista,
  "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", String(MUESTREO), "-ac", "1",
  join(salida, "narracion.wav"),
]);

writeFileSync(join(salida, "tiempos.json"), JSON.stringify({ duracion: reloj, escenas: tiempos }, null, 1));
for (const t of tiempos) console.log(`  ${t.id.padEnd(16)} ${t.inicio.toFixed(1).padStart(6)} → ${t.fin.toFixed(1)} s`);
console.log(`Narración: ${reloj.toFixed(1)} s en salida/narracion.wav`);
