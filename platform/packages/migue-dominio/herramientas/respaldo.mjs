/**
 * Se lleva TODO lo que hay en un proyecto de Supabase: tablas, archivos del
 * Storage y las cuentas del Auth.
 *
 *   node --env-file=../../../.env.local herramientas/respaldo.mjs
 *   node --env-file=../../../.env.local herramientas/respaldo.mjs --destino /otra/ruta
 *
 * No necesita el tablero de Supabase: le alcanza con SUPABASE_URL y la clave de
 * servicio. Eso es justamente para lo que existe -- el día que nadie encuentre
 * el proyecto en el dashboard, los datos se siguen pudiendo sacar.
 *
 * EL RESPALDO NO VA ADENTRO DEL REPO, a propósito. Trae nombres, teléfonos y
 * conversaciones de vecinos reales. Por defecto escribe en
 * `~/ambiente-respaldos/<fecha>`, fuera del árbol de git, para que ningún
 * `git add -A` distraído lo suba.
 *
 * Verifica lo que escribe: después de bajar cada tabla vuelve a contarla contra
 * la base y falla si no coincide. Un respaldo que miente es peor que no tener
 * respaldo, porque se descubre el día que hace falta.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL?.trim();
const clave = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !clave) {
  console.error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const i = process.argv.indexOf("--destino");
const RAIZ =
  i !== -1 && process.argv[i + 1]
    ? process.argv[i + 1]
    : path.join(
        process.env.USERPROFILE ?? process.env.HOME ?? ".",
        "ambiente-respaldos",
        new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"),
      );

const sb = createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false } });
const ref = url.replace(/^https?:\/\//, "").split(".")[0];

/** PostgREST publica su catálogo: no hay que mantener una lista a mano. */
async function tablasExpuestas() {
  const r = await fetch(url + "/rest/v1/", {
    headers: { apikey: clave, Authorization: "Bearer " + clave },
  });
  if (!r.ok) throw new Error("no pude leer el catálogo de PostgREST: " + r.status);
  const spec = await r.json();
  // Las `v_` son vistas: se derivan de las tablas, restaurarlas no tiene
  // sentido y encima fallaría porque no son escribibles.
  return Object.keys(spec.definitions ?? {})
    .filter((t) => !t.startsWith("v_"))
    .sort();
}

/** De a mil, porque PostgREST corta ahí y la falta no avisa. */
async function bajarTabla(tabla) {
  const filas = [];
  const PASO = 1000;
  for (let desde = 0; ; desde += PASO) {
    const { data, error } = await sb.from(tabla).select("*").range(desde, desde + PASO - 1);
    if (error) throw new Error(tabla + ": " + error.message);
    filas.push(...data);
    if (data.length < PASO) break;
  }
  return filas;
}

async function archivosDe(bucket, prefijo = "") {
  const encontrados = [];
  const { data, error } = await sb.storage.from(bucket).list(prefijo, { limit: 1000 });
  if (error) throw new Error(bucket + ": " + error.message);
  for (const f of data ?? []) {
    const ruta = prefijo ? prefijo + "/" + f.name : f.name;
    // Una "carpeta" en Storage viene sin id.
    if (f.id === null || f.id === undefined) encontrados.push(...(await archivosDe(bucket, ruta)));
    else encontrados.push({ ruta, bytes: f.metadata?.size ?? 0 });
  }
  return encontrados;
}

function escribir(relativo, contenido) {
  const completo = path.join(RAIZ, relativo);
  fs.mkdirSync(path.dirname(completo), { recursive: true });
  fs.writeFileSync(completo, contenido);
  return crypto.createHash("sha256").update(contenido).digest("hex");
}

const manifiesto = {
  origen: { url, ref },
  tomado_en: new Date().toISOString(),
  tablas: {},
  storage: {},
  auth: {},
  advertencias: [],
};

console.log("RESPALDO DE " + ref);
console.log("destino: " + RAIZ);
console.log("");

// ---------------------------------------------------------------------------
console.log("TABLAS");
const tablas = await tablasExpuestas();
let filasTotales = 0;
for (const tabla of tablas) {
  const filas = await bajarTabla(tabla);

  // Verificación: la base vuelve a contar y tiene que dar lo mismo. Esto es lo
  // que atrapa una paginación mal hecha o un permiso que recorta en silencio.
  const { count, error } = await sb.from(tabla).select("*", { count: "exact", head: true });
  if (error) throw new Error("no pude verificar " + tabla + ": " + error.message);
  if (count !== filas.length) {
    throw new Error(
      "RESPALDO INCOMPLETO en " + tabla + ": bajé " + filas.length + " y la base dice " + count,
    );
  }

  const hash = escribir("tablas/" + tabla + ".json", JSON.stringify(filas, null, 2));
  manifiesto.tablas[tabla] = { filas: filas.length, sha256: hash };
  filasTotales += filas.length;
  console.log("  " + tabla.padEnd(22) + String(filas.length).padStart(6) + " filas  ✓ verificada");
}

// ---------------------------------------------------------------------------
console.log("");
console.log("STORAGE");
const { data: buckets, error: eb } = await sb.storage.listBuckets();
if (eb) throw new Error("no pude listar los buckets: " + eb.message);

let archivosTotales = 0;
let bytesTotales = 0;
for (const b of buckets ?? []) {
  const archivos = await archivosDe(b.name);
  manifiesto.storage[b.name] = { publico: b.public, archivos: [] };
  for (const a of archivos) {
    const { data, error } = await sb.storage.from(b.name).download(a.ruta);
    if (error) {
      // Se anota y se sigue: un archivo que no baja no puede abortar el resto
      // del respaldo, pero TIENE que quedar escrito que falta.
      manifiesto.advertencias.push("no pude bajar " + b.name + "/" + a.ruta + ": " + error.message);
      console.log("  ✗ " + b.name + "/" + a.ruta + "  " + error.message);
      continue;
    }
    const buf = Buffer.from(await data.arrayBuffer());
    const hash = escribir("storage/" + b.name + "/" + a.ruta, buf);
    manifiesto.storage[b.name].archivos.push({ ruta: a.ruta, bytes: buf.length, sha256: hash });
    archivosTotales += 1;
    bytesTotales += buf.length;
    console.log("  " + (b.name + "/" + a.ruta).padEnd(50) + (buf.length / 1024).toFixed(0) + " KB");
  }
}

// ---------------------------------------------------------------------------
console.log("");
console.log("CUENTAS DEL PANEL (Auth)");
const { data: usuarios, error: eu } = await sb.auth.admin.listUsers();
if (eu) {
  manifiesto.advertencias.push("no pude listar el Auth: " + eu.message);
} else {
  // Las contraseñas NO se pueden exportar: la API de administración no las
  // devuelve, y es correcto que no lo haga. En el proyecto nuevo estas cuentas
  // se crean de nuevo y cada persona elige su contraseña.
  manifiesto.auth.usuarios = (usuarios.users ?? []).map((u) => ({
    id: u.id,
    correo: u.email ?? null,
    creado_en: u.created_at ?? null,
    ultimo_ingreso: u.last_sign_in_at ?? null,
  }));
  manifiesto.advertencias.push(
    "Las contraseñas del Auth no se exportan. Las " +
      manifiesto.auth.usuarios.length +
      " cuentas hay que volver a crearlas en el proyecto nuevo y relinkear personal_panel.usuario_id.",
  );
  for (const u of manifiesto.auth.usuarios) console.log("  " + u.correo);
}

escribir("manifiesto.json", JSON.stringify(manifiesto, null, 2));

console.log("");
console.log("=".repeat(60));
console.log(
  filasTotales + " filas en " + tablas.length + " tablas  ·  " +
  archivosTotales + " archivos (" + (bytesTotales / 1024 / 1024).toFixed(2) + " MB)",
);
for (const a of manifiesto.advertencias) console.log("  ! " + a);
console.log("");
console.log("quedó en: " + RAIZ);
