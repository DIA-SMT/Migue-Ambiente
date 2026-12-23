/**
 * Puertos en memoria para levantar un canal sin credenciales.
 *
 * Con esto se puede abrir el chat en la máquina de uno sin Supabase, sin Redis y
 * sin clave de modelos. Los flujos, los textos y las reglas son los REALES: lo
 * único simulado es dónde se guarda y quién clasifica.
 *
 * NO VA A PRODUCCIÓN. Los tickets que se crean acá se imprimen y se pierden.
 */
import { randomUUID } from "node:crypto";
import { buscarRespuestaFija } from "./conocimiento/buscar.ts";
import { interpolar, normalizar } from "./texto.ts";
import { valoresDeRespuestaFija } from "./datos/catalogo.ts";
import { catalogoPrueba } from "./flujos/_fixtures.ts";
import { porAtajo, type Intencion } from "./ia/router.ts";
import { almacenEnMemoria } from "./nucleo/almacen.ts";
import type { Puertos } from "./nucleo/orquestador.ts";

/**
 * El reemplazo del modelo: raíces de palabras, y nada más inteligente que eso.
 *
 * El orden importa: «no pasó el camión a llevarse la poda» es un reclamo, y
 * «tiran escombros en la esquina» es un basural, no un retiro. Si dice QUIÉN
 * tira —«una camioneta tira escombros»—, es el reclamo por alguien que tira
 * basura, como en la instrucción del router de producción. «camion» va con
 * límite de palabra: sin él, «camioneta» contaba como el camión que no pasó.
 */
const PISTAS: ReadonlyArray<readonly [RegExp, Intencion]> = [
  [
    /\b(auto|camioneta|moto|carro|vehiculo|patente|vecino|vecina|persona|alguien|tipo|senora|senor)\b.*\b(tira|tiro|tiran|tiraron|tirando|arroja|arrojo|arrojan|vuelca|volco)\b/,
    "reclamo_arrojo",
  ],
  [/basural|volcadero|tiran (basura|escombros)|dejan (basura|residuos)/, "reclamo_basural"],
  [/no (paso|pasa|pasaron|vino|vinieron|levant|retir|junt)|\bcamion\b/, "reclamo_recoleccion"],
  [/escombro|poda|ramas?\b|mueble|colchon|heladera|chatarra|cascote/, "retiro_no_habitual"],
  [/mural/, "programa_transforma"],
  [/taller|charla|escuela|colegio/, "programa_educa"],
];

function clasificarPorPistas(texto: string): Intencion {
  const atajo = porAtajo(texto);
  if (atajo !== null) return atajo;
  const limpio = normalizar(texto);
  return PISTAS.find(([pista]) => pista.test(limpio))?.[1] ?? "consulta_libre";
}

export function puertosDemo(avisar: (que: string, datos: unknown) => void): Puertos {
  const catalogo = catalogoPrueba();
  const conversaciones = new Map<string, string>();
  const ultimoOrigen = new Map<string, string | null>();
  const vistos = new Set<string>();
  const votados = new Set<string>();

  const sinCosto = { modelo: "demo", tokensEntrada: 0, tokensSalida: 0, costoUsd: 0, latenciaMs: 0 };

  return {
    almacen: almacenEnMemoria(),
    obtenerCatalogo: async () => catalogo,
    ahora: () => new Date(),
    analizarFoto: async () => null,

    async clasificar(texto) {
      // La espera es a propósito: sin ella el «escribiendo…» no se llega a ver y
      // no se puede probar.
      await new Promise((r) => setTimeout(r, 900));
      return { intencion: clasificarPorPistas(texto), confianza: 1, porAtajo: true, ...sinCosto };
    },

    async responder(consulta) {
      const traza = { ...sinCosto, consultaExpandida: null, confianza: 1 };
      const fija = buscarRespuestaFija(consulta, catalogo);
      if (fija !== null) {
        return {
          tipo: "fija",
          texto: interpolar(fija.respuesta, valoresDeRespuestaFija(catalogo)),
          respuestaFijaId: fija.id,
          traza,
        };
      }
      return {
        tipo: "sin_respuesta",
        texto:
          "(Modo demostración) Las consultas libres necesitan la base de conocimiento y el modelo, " +
          "que acá no están conectados. Probá con un pedido de retiro o un reclamo.",
        motivo: "sin_coincidencia",
        traza,
      };
    },

    persistencia: {
      async abrirConversacion({ canal, canalUsuarioId }) {
        const quien = `${canal}:${canalUsuarioId}`;
        const id = conversaciones.get(quien);
        if (id !== undefined) return { id, esNueva: false };
        const nueva = randomUUID();
        conversaciones.set(quien, nueva);
        return { id: nueva, esNueva: true };
      },
      async registrarEntrante(conversacionId, entrante) {
        const clave = `${conversacionId}:${entrante.canalMensajeId ?? randomUUID()}`;
        if (vistos.has(clave)) return { id: null, duplicado: true };
        vistos.add(clave);
        return { id: randomUUID(), duplicado: false };
      },
      async registrarSaliente(conversacionId, _saliente, traza) {
        ultimoOrigen.set(conversacionId, traza.origenRespuesta ?? null);
        return randomUUID();
      },
      ultimoOrigenSaliente: async (id) => ultimoOrigen.get(id) ?? null,
      actualizarFlujo: async () => undefined,
      cerrarConversacion: async () => undefined,
      async aplicarEfectos(efectos, procedencia) {
        return efectos.map((efecto) => {
          if (efecto.tipo !== "cerrar_conversacion") avisar(efecto.tipo, { ...efecto, procedencia });
          return { efecto: efecto.tipo, ok: true, id: randomUUID() };
        });
      },
      registrarSinRespuesta: async () => undefined,
      async registrarVoto(conversacionId, voto, mensajeId) {
        const clave = mensajeId ?? conversacionId;
        const yaHabiaVotado = votados.has(clave);
        votados.add(clave);
        if (!yaHabiaVotado) avisar("voto", { voto });
        return { id: clave, yaHabiaVotado };
      },
      comentarVoto: async () => false,
      // La demo no guarda tickets: nadie tiene un pedido en curso.
      pedidoAbierto: async () => null,
      retiroParaCorregir: async () => null,
    },
  };
}
