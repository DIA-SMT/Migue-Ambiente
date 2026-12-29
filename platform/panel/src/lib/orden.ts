/**
 * La orden del día: las tareas que tiene que hacer la cuadrilla un día dado,
 * para pasárselas en Word, en papel o en una planilla.
 *
 * POR QUÉ EXISTE. Desde la 045 cada retiro guarda su zona y el día en que
 * entra en la orden, pero el panel sólo los mostraba de a uno, en la ficha.
 * Para armar la orden de servicio el área tenía que abrir pedido por pedido.
 * El pedido llegó en diciembre de 2026: «un documento con los pedidos por
 * zona».
 *
 * EL MODELO ES LA ORDEN DE SERVICIO DEL ÁREA, que llegó el 28/12/2026: una
 * lista numerada de corrido con el servicio, la ubicación y dos casilleros,
 * «Cumplió: Sí / No», que la cuadrilla marca a mano. `COLUMNAS_HOJA` la sigue,
 * y de ahí salen la pantalla, la hoja impresa y el Word (`ordenWord.ts`).
 *
 * QUÉ ENTRA, según lo que definió el área el 29/12/2026:
 *   · los retiros, el día que les calculó el bot y, si no se hicieron, en las
 *     órdenes siguientes, marcados como atrasados;
 *   · TODOS los basurales, volcaderos y faltas de recolección pendientes, en
 *     todas las órdenes hasta que alguien los marque como resueltos. No tienen
 *     día asignado, y si entraran una sola vez, el que no se hizo ese día se
 *     perdería.
 * No entran el barrido ni la limpieza de cestos: el bot no los toma, y el área
 * decidió no avanzar con eso por ahora. Tampoco quien arroja basura, que es una
 * multa y no una tarea de la cuadrilla.
 *
 * Lo que vive acá es puro —sin base ni React— para que la pantalla, el Word, la
 * planilla y las pruebas usen los mismos pedidos, en el mismo orden y leídos
 * con las mismas funciones. Si cada uno armara sus filas por su lado, la
 * cuadrilla podría tener en la mano una lista distinta de la que ve el área.
 *
 * NO VA EL TELÉFONO, aunque el modelo lo lleva: el área lo define más adelante
 * (ver db/README.md, pendientes). El pedido no guarda uno; en WhatsApp el
 * identificador del chat es el número, pero en Telegram y en el chat web no, y
 * una columna que a veces es un teléfono y a veces un código confunde más de lo
 * que ayuda.
 */
import { estaCerrado, loQueSeVe, type Ticket } from "./tipos.ts";

/** El tipo de ticket que tiene día de la orden: el retiro no habitual. */
export const TIPO_RETIRO = "Pedido No Habitual";

/** Los que no tienen día de la orden: van en todas, mientras estén pendientes. */
export const TIPO_BASURAL = "Basural o Volcadero";
export const TIPO_FALTA = "Falta de Recolección";
export const TIPOS_PENDIENTES = [TIPO_BASURAL, TIPO_FALTA] as const;

/** Valor del filtro de zona para los pedidos que el bot no pudo ubicar. */
export const SIN_ZONA = "sin_zona";

export const CANALES = ["telegram", "whatsapp", "web"] as const;
export type CanalOrden = (typeof CANALES)[number];

export const CANAL_LEGIBLE: Record<CanalOrden, string> = {
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  web: "Chat web",
};

export interface FiltroOrden {
  /** YYYY-MM-DD, el día de la orden. */
  readonly dia: string;
  /** El nombre de una zona, `SIN_ZONA`, o null para todas. */
  readonly zona: string | null;
  /** Un canal, o null para todos. Qué canales entran lo tiene que decidir el área. */
  readonly canal: CanalOrden | null;
  /**
   * Con false, sólo los En Proceso: lo que la cuadrilla todavía tiene que ir a
   * buscar. Con true se suman los retiros de ese día ya resueltos o derivados;
   * los basurales y las faltas van siempre pendientes, porque no tienen día y
   * «todos» sería la historia completa.
   */
  readonly todos: boolean;
  /**
   * El «Nº» de la orden de servicio, o null. La numeración la lleva el área y el
   * panel no la conoce: se escribe acá para que salga en todas las hojas, y si
   * no se escribe queda el renglón para completarlo a mano.
   */
  readonly numero: string | null;
}

/**
 * Hoy, en Tucumán, como YYYY-MM-DD. El mismo offset fijo que usa el bot
 * (`reglas/sla.ts`): si el panel mirara otro reloj, a las 22 h el área vería
 * la orden de mañana como si fuera la de hoy.
 */
export function hoyEnTucuman(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * El instante en que termina un día en Tucumán. Un aviso que entró después no
 * estaba en la orden de ese día, aunque se la mire una semana más tarde.
 */
export function finDelDia(dia: string): Date {
  return new Date(Date.parse(`${dia}T03:00:00Z`) + 86_400_000);
}

const DIA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function uno(valor: string | string[] | undefined): string | null {
  const v = Array.isArray(valor) ? valor[0] : valor;
  return v === undefined || v.trim() === "" ? null : v.trim();
}

/**
 * Los parámetros de la URL, ya validados. La URL la escribe cualquiera: un día
 * mal escrito vuelve a hoy y una zona rarísima no llega entera a la consulta.
 */
export function leerFiltro(
  params: Readonly<Record<string, string | string[] | undefined>>,
  hoy: string,
): FiltroOrden {
  const dia = uno(params["dia"]);
  const zona = uno(params["zona"]);
  const canal = uno(params["canal"]);
  // Sale impreso en un documento oficial: sólo lo que puede tener un número de orden.
  const numero = uno(params["numero"])?.replace(/[^\p{L}\p{N} ./-]/gu, "").trim().slice(0, 20);
  return {
    dia: dia !== null && DIA_ISO.test(dia) && !Number.isNaN(Date.parse(dia)) ? dia : hoy,
    zona: zona === null ? null : zona.slice(0, 60),
    canal: (CANALES as readonly string[]).includes(canal ?? "") ? (canal as CanalOrden) : null,
    todos: uno(params["todos"]) === "1",
    numero: numero || null,
  };
}

/** Los parámetros de vuelta a la URL, para las descargas y los enlaces de días. */
export function aParametros(f: FiltroOrden): string {
  const p = new URLSearchParams({ dia: f.dia });
  if (f.zona !== null) p.set("zona", f.zona);
  if (f.canal !== null) p.set("canal", f.canal);
  if (f.todos) p.set("todos", "1");
  if (f.numero !== null) p.set("numero", f.numero);
  return p.toString();
}

const MES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

const DIA_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** «lunes 22/12»: el día de la orden es una fecha sin hora. */
export function diaCorto(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dia = DIA_SEMANA[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
  return `${dia} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

/** «martes 22 de diciembre de 2026», para el título del documento. */
export function diaLargo(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${diaCorto(iso).split(" ")[0]} ${d} de ${MES[m - 1]} de ${a}`;
}

/**
 * «22/12 14:05», en hora de Tucumán, para las fechas con hora del pedido. Con el
 * offset fijo da lo mismo en el servidor y en el navegador: `fechaLegible` usa el
 * reloj de cada uno, y en una lista React avisaría de la diferencia.
 */
export function fechaYHora(iso: string | null): string {
  if (!iso) return "";
  const local = new Date(new Date(iso).getTime() - 3 * 3_600_000).toISOString();
  return `${local.slice(8, 10)}/${local.slice(5, 7)} ${local.slice(11, 16)}`;
}

export const RESIDUO_LEGIBLE: Record<string, string> = {
  escombros: "Escombros",
  poda: "Poda",
  voluminosos: "Voluminosos",
  otro: "Otro",
};

const VEREDICTO_LEGIBLE: Record<string, string> = {
  valida: "verificada",
  dudosa: "dudosa",
  no_corresponde: "no muestra residuos",
  no_evaluada: "sin evaluar",
};

/**
 * ¿Entra este RETIRO en la orden con este filtro? Lo mismo para las dos listas
 * —la del día y la de sin zona— y para la pantalla, el Word y la planilla.
 */
export function entraEnLaOrden(t: Ticket, f: FiltroOrden): boolean {
  if (t.ticket_type !== TIPO_RETIRO) return false;
  if (f.canal !== null && t.channel !== f.canal) return false;
  if (!f.todos && !estaPendiente(t)) return false;
  return true;
}

/** ¿Entra este basural, volcadero o falta de recolección? Sólo si sigue pendiente. */
export function entraComoPendiente(t: Ticket, f: FiltroOrden): boolean {
  if (!(TIPOS_PENDIENTES as readonly string[]).includes(t.ticket_type)) return false;
  if (f.canal !== null && t.channel !== f.canal) return false;
  if (new Date(t.created_at) >= finDelDia(f.dia)) return false;
  return estaPendiente(t);
}

/**
 * Hasta qué día, sin contarlo, un retiro cuenta como atrasado en una orden.
 *
 * No es sólo «antes del día de la orden»: el martes se arma la del miércoles, y
 * a esa hora los retiros del martes todavía se están haciendo. Si entraran,
 * mañana iría a buscarlos otra cuadrilla. Atrasado es el de un día que ya pasó.
 */
export function corteDeAtrasados(dia: string, hoy: string): string {
  return dia < hoy ? dia : hoy;
}

/** ¿Es un retiro de un día anterior que sigue sin hacerse? */
export function entraComoAtrasado(t: Ticket, f: FiltroOrden): boolean {
  if (t.ticket_type !== TIPO_RETIRO) return false;
  if (f.canal !== null && t.channel !== f.canal) return false;
  return !!t.pickup_date && t.pickup_date < f.dia && estaPendiente(t);
}

/**
 * «Derivado» no está cerrado para la bandeja —sigue esperando algo—, pero no lo
 * va a buscar esta cuadrilla. Por eso el criterio es «En Proceso» y no
 * `!estaCerrado`.
 */
function estaPendiente(t: Ticket): boolean {
  return t.status === "En Proceso" && !estaCerrado(t);
}

/** Un grupo de la orden: una zona, o los que no tienen. */
export interface GrupoOrden {
  /** El nombre de la zona, o null para «sin zona». */
  readonly zona: string | null;
  readonly pedidos: readonly Ticket[];
}

/**
 * Por barrio y después por dirección: es lo más parecido a un recorrido que se
 * puede armar sin un mapa, y deja juntos los pedidos de la misma cuadra.
 */
function compararParaRecorrido(a: Ticket, b: Ticket): number {
  const porBarrio = (a.neighborhood ?? "\uffff").localeCompare(b.neighborhood ?? "\uffff", "es");
  if (porBarrio !== 0) return porBarrio;
  return (a.address ?? "").localeCompare(b.address ?? "", "es", { numeric: true });
}

/** Lo que se leyó de la base para armar la orden (`app/orden/consulta.ts`). */
export interface ListasDeLaOrden {
  /** Los retiros del día elegido. */
  readonly delDia: readonly Ticket[];
  /** Los retiros de días que ya pasaron y siguen sin hacerse. */
  readonly atrasados: readonly Ticket[];
  /** Los retiros sin zona, que por eso tampoco tienen día. */
  readonly sinZona: readonly Ticket[];
  /** Los basurales, volcaderos y faltas de recolección sin resolver. */
  readonly pendientes: readonly Ticket[];
}

/**
 * Arma los grupos: una por zona, en el orden en que vienen las zonas, y al
 * final «sin zona». Dentro de cada zona, los retiros y los pendientes van
 * mezclados por barrio y dirección: a la cuadrilla le sirve la cuadra, no el
 * tipo de tarea.
 *
 * Un pedido con una zona que ya no existe en Reglas (la renombraron) no se
 * pierde: forma su propio grupo con el nombre que tenía.
 *
 * Los `sinZona` van aparte porque no tienen día: el bot no supo dónde caían
 * —una esquina, un pin impreciso, una dirección que el mapa no encontró— y por
 * lo tanto tampoco les dijo un día. Alguien del área tiene que ubicarlos a mano,
 * y por eso salen en todas las órdenes hasta que alguien los mueva.
 */
export function agruparOrden(
  listas: ListasDeLaOrden,
  nombresDeZonas: readonly string[],
  f: FiltroOrden,
): GrupoOrden[] {
  const grupos: GrupoOrden[] = [];
  const pendientes = listas.pendientes.filter((t) => entraComoPendiente(t, f));

  if (f.zona !== SIN_ZONA) {
    const propios = [
      ...listas.delDia.filter((t) => entraEnLaOrden(t, f) && t.pickup_date === f.dia),
      ...listas.atrasados.filter((t) => entraComoAtrasado(t, f)),
      ...pendientes,
    ];
    const zonas = [...nombresDeZonas];
    for (const t of propios) {
      if (t.zone && !zonas.includes(t.zone)) zonas.push(t.zone);
    }
    for (const zona of zonas) {
      if (f.zona !== null && zona !== f.zona) continue;
      const pedidos = propios.filter((t) => t.zone === zona).sort(compararParaRecorrido);
      if (pedidos.length > 0) grupos.push({ zona, pedidos });
    }
  }

  if (f.zona === null || f.zona === SIN_ZONA) {
    const pedidos = [...listas.sinZona.filter((t) => entraEnLaOrden(t, f)), ...pendientes]
      .filter((t) => !t.zone)
      // Los más viejos primero: son los que más esperan que alguien los ubique.
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (pedidos.length > 0) grupos.push({ zona: null, pedidos });
  }

  return grupos;
}

/**
 * Una zona, dicha una sola vez: «Zona Norte».
 *
 * El nombre se escribe a mano en Reglas, y ahí las zonas ya se llaman «Zona
 * Norte». Las pantallas le agregaban «Zona» adelante y se leía «Zona Zona Norte».
 * Se agrega sólo si falta, por si alguien carga una como «Norte».
 */
export function nombreDeZona(zona: string): string {
  return /^zona\b/i.test(zona) ? zona : `Zona ${zona}`;
}

/** Cómo se titula un grupo en la pantalla, en el papel y en el Word. */
export function tituloDeGrupo(g: GrupoOrden): string {
  return g.zona === null ? "Sin zona" : nombreDeZona(g.zona);
}

/** Una tarea con su número en la orden. */
export interface Tarea {
  readonly numero: string;
  readonly pedido: Ticket;
}

/**
 * Las tareas numeradas DE CORRIDO en toda la orden, como en el modelo del área:
 * «la 34» tiene que ser una sola, aunque cada zona vaya en su hoja.
 */
export function numerar(grupos: readonly GrupoOrden[]): (GrupoOrden & { readonly tareas: readonly Tarea[] })[] {
  let n = 0;
  return grupos.map((g) => ({
    ...g,
    tareas: g.pedidos.map((pedido) => ({ numero: String(++n).padStart(2, "0"), pedido })),
  }));
}

// Cada dato, una vez. La planilla y la hoja los combinan distinto, pero leen
// lo mismo: si la hoja dijera «retiro parcial» y la planilla no, la cuadrilla
// y el área estarían mirando pedidos distintos.

/** Los primeros ocho caracteres: alcanzan para encontrarlo en el buscador de «Pedidos y reclamos». */
const codigo = (t: Ticket) => t.id.slice(0, 8);

/** De qué es la tarea. Es lo que se cuenta en el resumen de la orden. */
export type ClaseDeTarea = "rnh" | "basural" | "volcadero" | "basural_o_volcadero" | "falta";

/** El orden es el del resumen. */
export const CLASE_LEGIBLE: Readonly<Record<ClaseDeTarea, string>> = {
  rnh: "RNH",
  falta: "Falta de recolección",
  basural: "Basural",
  volcadero: "Volcadero",
  // La visión no pudo decir cuál de los dos es, o el vecino no mandó foto.
  basural_o_volcadero: "Basural o volcadero",
};

export function claseDeTarea(t: Ticket): ClaseDeTarea {
  if (t.ticket_type === TIPO_FALTA) return "falta";
  if (t.ticket_type !== TIPO_BASURAL) return "rnh";
  return t.waste_type === "basural" || t.waste_type === "volcadero" ? t.waste_type : "basural_o_volcadero";
}

/** Cuántas tareas hay de cada clase, sin las que no tienen ninguna. */
export function resumirOrden(
  grupos: readonly GrupoOrden[],
): { readonly clase: ClaseDeTarea; readonly cantidad: number }[] {
  const clases = grupos.flatMap((g) => g.pedidos.map(claseDeTarea));
  return (Object.keys(CLASE_LEGIBLE) as ClaseDeTarea[])
    .map((clase) => ({ clase, cantidad: clases.filter((c) => c === clase).length }))
    .filter((r) => r.cantidad > 0);
}
/**
 * El servicio, con las palabras del modelo: «RNH escombros · 3 bolsas»,
 * «Volcadero», «Falta de recolección · hace 3 días».
 */
function servicio(t: Ticket): string {
  const clase = claseDeTarea(t);
  if (clase === "rnh") {
    // «RNH otro» no dice nada: el tipo sin nombre queda como RNH a secas.
    const que = t.waste_type === "otro" ? null : residuo(t)?.toLowerCase();
    return [["RNH", que].filter(Boolean).join(" "), t.quantity].filter(Boolean).join(" · ");
  }
  const dias = clase === "falta" ? t.days_without_service : null;
  return dias ? `${CLASE_LEGIBLE.falta} · hace ${dias} día${dias === 1 ? "" : "s"}` : CLASE_LEGIBLE[clase];
}

const residuo = (t: Ticket) => (t.waste_type ? (RESIDUO_LEGIBLE[t.waste_type] ?? t.waste_type) : null);
const parcial = (t: Ticket) => (t.partial_pickup || t.exceeds_limit ? "sí, excede el límite" : null);
const canal = (t: Ticket) => (t.channel ? (CANAL_LEGIBLE[t.channel as CanalOrden] ?? t.channel) : null);
const foto = (t: Ticket) =>
  !t.photo_url && !t.photo_ref
    ? "no"
    : `sí${t.photo_verdict ? `, ${VEREDICTO_LEGIBLE[t.photo_verdict] ?? t.photo_verdict}` : ""}`;

/** Cómo se nombra en todo el panel la dirección que el mapa no encontró. */
export const SIN_VERIFICAR = "sin verificar en el mapa";

const sinVerificar = (t: Ticket) => (t.address_unverified ? SIN_VERIFICAR : null);

/**
 * La corrección de la dirección, si el vecino la corrigió (052): cuándo, y cuál
 * tenía el pedido. Va también en la orden porque puede haber una impresa con la
 * dirección vieja, y la cuadrilla tiene que darse cuenta de cuál vale.
 */
export function direccionCorregida(t: Ticket): { readonly cuando: string; readonly antes: string } | null {
  if (!t.address_corrected_at || !t.previous_address) return null;
  return { cuando: fechaYHora(t.address_corrected_at).replace(" ", " a las "), antes: t.previous_address };
}

/** «Lavalle 523 · Ubicación compartida: https://…» → «Lavalle 523»: en una línea de papel, el enlace no entra. */
function sinEnlace(direccion: string): string {
  return direccion.replace(/\s*·?\s*Ubicación compartida:\s*\S+/i, "").trim() || "una ubicación del mapa";
}

const corregida = (t: Ticket) => {
  const c = direccionCorregida(t);
  return c && `corregida el ${c.cuando}, antes: ${sinEnlace(c.antes)}`;
};

/** Una columna de la planilla: un dato por columna, para poder filtrar y ordenar en Excel. */
export interface Columna {
  readonly titulo: string;
  readonly valor: (t: Ticket) => string | number | null;
}

export const COLUMNAS: readonly Columna[] = [
  { titulo: "Código", valor: codigo },
  { titulo: "Zona", valor: (t) => t.zone ?? "sin zona" },
  { titulo: "Día de la orden", valor: (t) => (t.pickup_date ? diaCorto(t.pickup_date) : "") },
  { titulo: "Dirección", valor: (t) => t.address },
  { titulo: "Barrio", valor: (t) => t.neighborhood ?? null },
  { titulo: "Distrito", valor: (t) => t.district ?? null },
  { titulo: "Revisar la dirección", valor: sinVerificar },
  { titulo: "Dirección corregida", valor: (t) => direccionCorregida(t)?.cuando ?? null },
  { titulo: "Dirección anterior", valor: (t) => t.previous_address ?? null },
  { titulo: "Servicio", valor: (t) => CLASE_LEGIBLE[claseDeTarea(t)] },
  { titulo: "Residuo", valor: residuo },
  { titulo: "Cantidad", valor: (t) => t.quantity },
  { titulo: "Días sin servicio", valor: (t) => t.days_without_service },
  { titulo: "Retiro parcial", valor: parcial },
  { titulo: "Vecino", valor: (t) => t.user_name },
  { titulo: "Canal", valor: canal },
  { titulo: "Foto", valor: foto },
  { titulo: "Se ve en la foto", valor: (t) => loQueSeVe(t) },
  { titulo: "La foto no coincide", valor: (t) => t.photo_mismatch ?? null },
  { titulo: "Entró", valor: (t) => fechaYHora(t.created_at) },
  { titulo: "Vence", valor: (t) => fechaYHora(t.sla_deadline) },
  { titulo: "Estado", valor: (t) => t.status },
  { titulo: "Notas", valor: (t) => t.notes },
  // Para quien arma el recorrido en una computadora; en papel no le sirven a nadie.
  { titulo: "Latitud", valor: (t) => t.latitude ?? null },
  { titulo: "Longitud", valor: (t) => t.longitude ?? null },
  { titulo: "Id", valor: (t) => t.id },
];

/**
 * Las notas, como entran en un renglón de papel: sin lo que ya dice la marca del
 * retiro parcial y sin el relato entero del vecino, que puede tener 600
 * caracteres. Completas están en la ficha y en la planilla.
 */
const TOPE_NOTAS = 160;
function notasCortas(t: Ticket): string | null {
  const limpias = (t.notes ?? "").replace(/^Retiro parcial:[^.]*\.\s*/, "").replace(/\s+/g, " ").trim();
  if (limpias === "") return null;
  return limpias.length <= TOPE_NOTAS ? limpias : `${limpias.slice(0, TOPE_NOTAS - 1).trimEnd()}…`;
}

/** Por dónde entró, con la abreviatura del modelo: «Wsp, España 1881». */
const CANAL_EN_LA_HOJA: Record<CanalOrden, string> = { whatsapp: "Wsp", telegram: "Telegram", web: "Chat web" };
const origen = (t: Ticket) => (t.channel ? (CANAL_EN_LA_HOJA[t.channel as CanalOrden] ?? t.channel) : null);

/**
 * Las siglas del pie, las cuatro del modelo. A.C. y CMA no salen del bot, pero
 * el área completa el Word con las tareas que le llegan por esos lados.
 */
export const REFERENCIAS: readonly (readonly [string, string])[] = [
  ["RNH", "residuos no habituales"],
  ["Wsp", "WhatsApp"],
  ["A.C.", "Atención Ciudadana"],
  ["CMA", "Centro de Monitoreo Ambiental"],
];

/**
 * Una columna de la hoja: un dato principal y, debajo, lo que lo completa.
 *
 * Son las dos del modelo; el número y los casilleros de «Cumplió» no salen del
 * pedido y los dibuja cada uno. Lo que el modelo no lleva —el nombre del vecino,
 * la foto, el vencimiento— queda en la planilla: es un papel que anda en la
 * calle, y no hace falta que diga quién lo pidió. Lo que sí va aunque el modelo
 * no lo tenga es lo que cambia la salida: que la dirección esté sin verificar o
 * corregida, que haya más de lo que entra, y las notas.
 */
export interface ColumnaHoja {
  readonly titulo: string;
  /** Va adelante del principal, en gris: por dónde entró. */
  readonly antes?: (t: Ticket) => string | null;
  readonly principal: (t: Ticket) => string | null;
  /**
   * Lo que hay que ver antes de salir: va en negrita, también en el papel. Recibe
   * el día de la orden porque «atrasado» depende de cuál se está mirando.
   */
  readonly marca: (t: Ticket, dia: string) => string | null;
  readonly secundario?: (t: Ticket) => string | null;
  /** En su propio renglón: pegadas al código y al barrio, nadie las lee. */
  readonly notas?: (t: Ticket) => string | null;
  /** El dato principal es una dirección, que puede traer el enlace de un mapa. */
  readonly esDireccion?: boolean;
}

const juntar = (partes: readonly (string | null | undefined)[]) => partes.filter(Boolean).join(" · ") || null;

export const COLUMNAS_HOJA: readonly ColumnaHoja[] = [
  {
    titulo: "Deficiencia detectada: servicio",
    principal: servicio,
    marca: (t, dia) =>
      juntar([
        t.pickup_date && t.pickup_date < dia ? `atrasado: era para el ${diaCorto(t.pickup_date)}` : null,
        t.status !== "En Proceso" ? t.status.toLowerCase() : null,
        parcial(t) ? "retiro parcial: excede el límite" : null,
        // Puede encontrar más de lo que entra, o escombro suelto (049).
        t.photo_mismatch,
      ]),
  },
  {
    titulo: "Ubicación de la falta de servicio",
    antes: origen,
    principal: (t) => t.address || "Sin ubicación",
    marca: (t) => juntar([sinVerificar(t), corregida(t)]),
    secundario: (t) =>
      juntar([
        t.neighborhood,
        t.district != null ? `distrito ${t.district}` : null,
        `entró el ${fechaYHora(t.created_at).slice(0, 5)}`,
        // Con el código se vuelve del papel al pedido, para marcarlo resuelto.
        `cód. ${codigo(t)}`,
      ]),
    notas: notasCortas,
    esDireccion: true,
  },
];

/**
 * Una celda de texto que Excel no pueda tomar como fórmula.
 *
 * La dirección y las notas las escribe el vecino, y una planilla se abre con
 * Excel: una celda que empieza con `=`, `+`, `-` o `@` se evalúa como fórmula
 * (es la «inyección de CSV»). Un apóstrofo adelante la deja como texto, que es
 * lo que recomienda OWASP. Sólo a los textos: un número negativo —la latitud—
 * es un número y tiene que seguir siéndolo.
 */
function celda(valor: string | number | null): string {
  if (valor === null) return "";
  let texto = typeof valor === "number" ? String(valor) : valor;
  if (typeof valor === "string" && /^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[";\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/**
 * La planilla en CSV, lista para abrir con doble clic.
 *
 * Tres decisiones por cómo la va a abrir el área, que es con Excel en español:
 *   · punto y coma, porque con coma decimal Excel usa `;` para separar
 *     columnas y con `,` mete toda la fila en una sola celda;
 *   · la marca BOM adelante, sin la cual Excel lee el UTF-8 como Latin-1 y
 *     «Córdoba» sale «CÃ³rdoba»;
 *   · fin de línea CRLF, el de Windows.
 * Google Sheets y LibreOffice la abren igual de bien.
 */
export function planillaCsv(grupos: readonly GrupoOrden[]): string {
  const encabezado = COLUMNAS.map((c) => celda(c.titulo)).join(";");
  const filas = grupos.flatMap((g) =>
    g.pedidos.map((t) => COLUMNAS.map((c) => celda(c.valor(t))).join(";")),
  );
  return `\uFEFF${[encabezado, ...filas].join("\r\n")}\r\n`;
}

/** «orden-2026-12-22-zona-norte.docx»: que se entienda qué es sin abrirlo. */
export function nombreDeArchivo(f: FiltroOrden, extension: "csv" | "docx"): string {
  const zona =
    f.zona === null
      ? "todas"
      : f.zona === SIN_ZONA
        ? "sin-zona"
        : f.zona
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "zona";
  return `orden-${f.dia}-${zona}${f.canal ? `-${f.canal}` : ""}.${extension}`;
}

/** Los días que tienen retiros en curso, con cuántos por zona: para saltar a uno. */
export interface DiaConPedidos {
  readonly dia: string;
  readonly porZona: readonly { readonly zona: string; readonly cantidad: number }[];
}

export function diasConPedidos(
  filas: readonly Pick<Ticket, "pickup_date" | "zone">[],
): DiaConPedidos[] {
  const mapa = new Map<string, Map<string, number>>();
  for (const f of filas) {
    if (!f.pickup_date || !f.zone) continue;
    const delDia = mapa.get(f.pickup_date) ?? new Map<string, number>();
    delDia.set(f.zone, (delDia.get(f.zone) ?? 0) + 1);
    mapa.set(f.pickup_date, delDia);
  }
  return [...mapa.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dia, zonas]) => ({
      dia,
      porZona: [...zonas.entries()]
        .sort(([a], [b]) => a.localeCompare(b, "es"))
        .map(([zona, cantidad]) => ({ zona, cantidad })),
    }));
}
