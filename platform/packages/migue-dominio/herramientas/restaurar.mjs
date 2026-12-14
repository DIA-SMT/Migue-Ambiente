/**
 * Mete un respaldo de `respaldo.mjs` adentro de OTRO proyecto de Supabase.
 *
 *   # 1. En el proyecto nuevo, primero pegar db/aplicar_todo.sql en el SQL Editor.
 *   # 2. Después:
 *   DESTINO_URL=https://xxxx.supabase.co DESTINO_SERVICE_KEY=eyJ... \
 *     node herramientas/restaurar.mjs ~/ambiente-respaldos/2026-12-14-12-51-11
 *   #    (eso es un ensayo; agregar --aplicar para que escriba)
 *
 * Por qué el destino va por variables propias y no por SUPABASE_URL: para que
 * sea IMPOSIBLE restaurar encima del origen por tener el .env equivocado
 * cargado. Además compara los dos `ref` y se niega si son el mismo.
 *
 * Lo que este script NO hace, a propósito: crear las cuentas del panel. Las
 * contraseñas no se pueden exportar, así que las cuentas se crean en el tablero
 * del proyecto nuevo y cada persona elige la suya. El script las busca por
 * correo, arma el mapa de uid viejo -> uid nuevo, y si falta alguna te lo dice
 * y no toca `personal_panel`.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const aplicar = process.argv.includes("--aplicar");
const RAIZ = process.argv[2];
if (!RAIZ || RAIZ.startsWith("--")) {
  console.error("Falta la carpeta del respaldo.\n  node herramientas/restaurar.mjs <carpeta> [--aplicar]");
  process.exit(1);
}

const url = process.env.DESTINO_URL?.trim();
const clave = process.env.DESTINO_SERVICE_KEY?.trim();
if (!url || !clave) {
  console.error("Faltan DESTINO_URL o DESTINO_SERVICE_KEY (los del proyecto NUEVO).");
  process.exit(1);
}

const manifiesto = JSON.parse(fs.readFileSync(path.join(RAIZ, "manifiesto.json"), "utf-8"));
const refDestino = url.replace(/^https?:\/\//, "").split(".")[0];
if (refDestino === manifiesto.origen.ref) {
  console.error("El destino es EL MISMO proyecto del que salió el respaldo (" + refDestino + ").");
  process.exit(1);
}

const sb = createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false } });

/**
 * El orden importa y no es alfabético: una fila no puede entrar antes que
 * aquello a lo que apunta. Si alguna vez se agrega una tabla y nadie toca esta
 * lista, el script avisa en lugar de saltearla en silencio.
 */
const ORDEN = [
  // Sin dependencias. Las siembran las migraciones, así que van por upsert: lo
  // del respaldo pisa a la semilla, porque son los valores que el área afinó.
  "configuracion", "textos_bot", "faqs", "respuestas_fijas", "reglas_exclusion",
  "limites_volumen", "puntos_verdes", "zonas_recoleccion",
  // El documento antes que sus fragmentos.
  "documentos", "fragmentos",
  // La charla antes que todo lo que cuelga de ella.
  "conversaciones", "mensajes", "valoraciones", "alertas_asesor", "tickets",
  // Apunta a faqs y a respuestas_fijas, que ya están arriba.
  "sin_respuesta",
  "program_requests", "trabajos",
  // Última: necesita que las cuentas existan en el Auth del proyecto nuevo.
  "personal_panel",
];

const leer = (t) => JSON.parse(fs.readFileSync(path.join(RAIZ, "tablas", t + ".json"), "utf-8"));

console.log(aplicar ? "RESTAURANDO (en serio)" : "ENSAYO · no escribe nada. Agregá --aplicar.");
console.log("  desde: " + RAIZ);
console.log("  hacia: " + refDestino);
console.log("");

// ---------------------------------------------------------------------------
// El esquema tiene que estar aplicado antes. Se comprueba en lugar de suponerlo.
// ---------------------------------------------------------------------------
const { error: ePrueba } = await sb.from("configuracion").select("clave", { head: true, count: "exact" });
if (ePrueba) {
  console.error("El proyecto nuevo todavía no tiene el esquema.");
  console.error("Pegá db/aplicar_todo.sql en su SQL Editor y volvé a correr esto.");
  console.error("  (" + ePrueba.message + ")");
  process.exit(1);
}
console.log("✓ el esquema está aplicado en el destino");

// ---------------------------------------------------------------------------
// Mapa de uid viejo -> uid nuevo, por correo.
// ---------------------------------------------------------------------------
const mapaUid = new Map();
let faltanCuentas = [];
const viejos = manifiesto.auth?.usuarios ?? [];
if (viejos.length > 0) {
  const { data, error } = await sb.auth.admin.listUsers();
  if (error) {
    console.error("no pude leer el Auth del destino: " + error.message);
    process.exit(1);
  }
  const porCorreo = new Map((data.users ?? []).map((u) => [u.email, u.id]));
  for (const v of viejos) {
    const nuevo = porCorreo.get(v.correo);
    if (nuevo) mapaUid.set(v.id, nuevo);
    else faltanCuentas.push(v.correo);
  }
  console.log("✓ cuentas encontradas en el destino: " + mapaUid.size + " de " + viejos.length);
  for (const f of faltanCuentas) console.log("  ! falta crear en el tablero: " + f);
}

/** Cambia los uid viejos por los nuevos, allí donde una fila guarde uno. */
const COLUMNAS_UID = {
  personal_panel: ["usuario_id", "creado_por"],
  alertas_asesor: ["atendida_por"],
  sin_respuesta: ["revisada_por"],
  documentos: ["subido_por"],
};
function remapear(tabla, filas) {
  const cols = COLUMNAS_UID[tabla];
  if (!cols) return { filas, cambios: 0, huerfanos: 0 };
  let cambios = 0, huerfanos = 0;
  const salida = filas.map((f) => {
    const copia = { ...f };
    for (const c of cols) {
      const v = copia[c];
      if (!v) continue;
      if (mapaUid.has(v)) { copia[c] = mapaUid.get(v); cambios++; }
      else {
        // Un uid sin equivalente se deja en null en vez de apuntar a nadie: una
        // llave foránea rota corta la restauración entera, y un dato que miente
        // sobre quién hizo algo es peor que un dato ausente.
        copia[c] = null; huerfanos++;
      }
    }
    return copia;
  });
  return { filas: salida, cambios, huerfanos };
}

// ---------------------------------------------------------------------------
console.log("");
console.log("TABLAS");
const enManifiesto = Object.keys(manifiesto.tablas);
const sinOrden = enManifiesto.filter((t) => !ORDEN.includes(t));
if (sinOrden.length > 0) {
  console.log("  ! tablas del respaldo que no están en el orden definido: " + sinOrden.join(", "));
  console.log("    van al final; revisá si alguna necesita ir antes por llave foránea.");
}

let total = 0;
for (const tabla of [...ORDEN.filter((t) => enManifiesto.includes(t)), ...sinOrden]) {
  const crudas = leer(tabla);
  if (crudas.length === 0) { console.log("  " + tabla.padEnd(22) + "vacía"); continue; }

  if (tabla === "personal_panel" && faltanCuentas.length > 0) {
    console.log("  " + tabla.padEnd(22) + "SALTEADA — primero creá las cuentas que faltan");
    continue;
  }

  const { filas, cambios, huerfanos } = remapear(tabla, crudas);
  const nota = cambios > 0 || huerfanos > 0 ? "  (uid: " + cambios + " remapeados, " + huerfanos + " a null)" : "";

  if (!aplicar) {
    console.log("  " + tabla.padEnd(22) + String(filas.length).padStart(5) + " filas" + nota);
    total += filas.length;
    continue;
  }

  // De a 500: un lote enorme puede pasarse del tamaño de petición y el error
  // que devuelve no dice cuál fue la fila.
  for (let i = 0; i < filas.length; i += 500) {
    const lote = filas.slice(i, i + 500);
    const { error } = await sb.from(tabla).upsert(lote, { defaultToNull: false });
    if (error) {
      console.error("  ✗ " + tabla + " (filas " + i + "-" + (i + lote.length) + "): " + error.message);
      process.exit(1);
    }
  }
  const { count } = await sb.from(tabla).select("*", { head: true, count: "exact" });
  const ok = count >= filas.length;
  console.log("  " + (ok ? "✓ " : "✗ ") + tabla.padEnd(20) + String(filas.length).padStart(5) + " filas → la base dice " + count + nota);
  total += filas.length;
}

// ---------------------------------------------------------------------------
console.log("");
console.log("STORAGE");
for (const [bucket, info] of Object.entries(manifiesto.storage ?? {})) {
  if (aplicar) {
    const { error } = await sb.storage.createBucket(bucket, { public: info.publico });
    if (error && !/already exists/i.test(error.message)) {
      console.error("  ✗ no pude crear el bucket " + bucket + ": " + error.message);
      process.exit(1);
    }
  }
  console.log("  bucket " + bucket + " (privado=" + !info.publico + ") · " + info.archivos.length + " archivos");
  for (const a of info.archivos) {
    const completo = path.join(RAIZ, "storage", bucket, ...a.ruta.split("/"));
    if (!fs.existsSync(completo)) { console.error("  ✗ falta en el respaldo: " + a.ruta); process.exit(1); }
    if (!aplicar) { console.log("    · " + a.ruta.slice(0, 60)); continue; }
    const { error } = await sb.storage.from(bucket).upload(a.ruta, fs.readFileSync(completo), { upsert: true });
    if (error) { console.error("    ✗ " + a.ruta + ": " + error.message); process.exit(1); }
    console.log("    ✓ " + a.ruta.slice(0, 60));
  }
}

console.log("");
console.log("=".repeat(60));
console.log((aplicar ? "restauradas " : "se restaurarían ") + total + " filas");
if (faltanCuentas.length > 0) {
  console.log("");
  console.log("PENDIENTE: creá estas cuentas en Authentication → Users del proyecto nuevo,");
  console.log("y volvé a correr esto para que entre personal_panel:");
  for (const f of faltanCuentas) console.log("  · " + f);
}
