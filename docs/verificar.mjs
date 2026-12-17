#!/usr/bin/env node
/**
 * Revisa que la documentación no esté rota.
 *
 *   node docs/verificar.mjs
 *
 * Desde la raíz del repo. No necesita instalar nada ni credenciales, y no sale a
 * internet. Termina con código 1 si encuentra algo, así que sirve igual a mano
 * que en un chequeo automático el día que haya uno.
 *
 * QUÉ MIRA:
 *
 *   1 · Enlaces entre documentos. Que el archivo exista y, si el enlace lleva
 *       `#ancla`, que el título exista en ese archivo. Un archivo renombrado o
 *       un título cambiado rompe enlaces en otros documentos sin que nadie lo
 *       note: es la forma más común en que la documentación envejece.
 *
 *   2 · Que cada migración tenga su línea en la tabla de `db/README.md`. La
 *       tabla es el índice de las migraciones y ya pasó que se quedara en la
 *       008 cuando había 44.
 *
 * QUÉ NO MIRA: si lo que dice un documento es cierto. Eso no lo puede saber un
 * script; es lo que pide la regla de CLAUDE.md de revisar el mapa en cada cambio.
 *
 * Los enlaces a internet no se prueban: dependerían de la red y de sitios
 * ajenos, y un falso positivo enseña a ignorar el chequeo.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SALTEAR = new Set(["node_modules", ".next", ".git", ".turbo", "dist"]);

function documentos(carpeta = RAIZ) {
  const hallados = [];
  for (const nombre of readdirSync(carpeta)) {
    if (SALTEAR.has(nombre)) continue;
    const ruta = join(carpeta, nombre);
    if (statSync(ruta).isDirectory()) hallados.push(...documentos(ruta));
    else if (nombre.endsWith(".md")) hallados.push(ruta);
  }
  return hallados;
}

/** Las líneas del documento, con las de bloques de código vaciadas. */
function lineasSinCodigo(texto) {
  let dentro = false;
  return texto.split("\n").map((linea) => {
    if (/^\s*(```|~~~)/.test(linea)) {
      dentro = !dentro;
      return "";
    }
    return dentro ? "" : linea.replace(/`[^`]*`/g, (c) => (c.includes("](") ? "" : c));
  });
}

/**
 * El ancla que GitHub le da a un título: minúsculas, sin puntuación, espacios
 * por guiones. «A1 · Un supervisor» da «a1--un-supervisor»: el «·» se va y
 * quedan los dos espacios. Los repetidos llevan -1, -2…
 */
function anclasDe(archivo) {
  const vistas = new Map();
  const anclas = new Set();
  for (const linea of lineasSinCodigo(readFileSync(archivo, "utf8"))) {
    const titulo = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(linea)?.[1];
    if (titulo === undefined) continue;
    const base = titulo
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
      .replace(/ /g, "-");
    const veces = vistas.get(base) ?? 0;
    vistas.set(base, veces + 1);
    anclas.add(veces === 0 ? base : `${base}-${veces}`);
  }
  return anclas;
}

const problemas = [];
const cacheAnclas = new Map();
const anclas = (archivo) => {
  if (!cacheAnclas.has(archivo)) cacheAnclas.set(archivo, anclasDe(archivo));
  return cacheAnclas.get(archivo);
};

// -------------------------------------------------------------------------
// 1 · Enlaces
// -------------------------------------------------------------------------
const todos = documentos();
for (const archivo of todos) {
  const lineas = lineasSinCodigo(readFileSync(archivo, "utf8"));
  lineas.forEach((linea, i) => {
    for (const [, crudo] of linea.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^[a-z]+:/i.test(crudo)) continue; // http:, https:, mailto:
      const destino = decodeURI(crudo);
      const [ruta, ancla] = destino.split("#");
      // `archivo.ts:42` es una referencia a una línea, como las que escribe Claude Code.
      const sinLinea = ruta.replace(/:\d+(-\d+)?$/, "");
      const apuntado = sinLinea === "" ? archivo : resolve(dirname(archivo), sinLinea);
      const donde = `${relative(RAIZ, archivo)}:${i + 1}`;

      if (!existsSync(apuntado)) {
        problemas.push(`${donde} → no existe ${crudo}`);
        continue;
      }
      if (ancla && apuntado.endsWith(".md") && !anclas(apuntado).has(ancla)) {
        problemas.push(`${donde} → ${relative(RAIZ, apuntado)} no tiene el título #${ancla}`);
      }
    }
  });
}

// -------------------------------------------------------------------------
// 2 · Migraciones en el índice
// -------------------------------------------------------------------------
const indice = readFileSync(join(RAIZ, "db/README.md"), "utf8");
for (const migracion of readdirSync(join(RAIZ, "db/migraciones")).filter((n) => n.endsWith(".sql"))) {
  if (!indice.includes(`\`${migracion}\``)) {
    problemas.push(`db/README.md → falta la línea de ${migracion} en la tabla de migraciones`);
  }
}

if (problemas.length > 0) {
  console.error(`La documentación tiene ${problemas.length} problema(s):\n`);
  for (const p of problemas) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`Documentación revisada: ${todos.length} archivos, sin problemas.`);
