/**
 * La orden del día: los retiros que entran en el recorrido de cada zona un día
 * dado, para pasárselos a la cuadrilla en una planilla o en papel.
 *
 * POR QUÉ EXISTE. Desde la 045 cada retiro guarda su zona y el día en que
 * entra en la orden, pero el panel sólo los mostraba de a uno, en la ficha.
 * Para armar la orden de servicio el área tenía que abrir pedido por pedido.
 * El pedido llegó en diciembre de 2026: «un documento con los pedidos por
 * zona».
 *
 * Lo que vive acá es puro —sin base ni React— para que la pantalla, la
 * planilla y las pruebas usen los mismos pedidos, en el mismo orden y leídos
 * con las mismas funciones. Si la pantalla y el CSV armaran sus filas cada uno
 * por su lado, la cuadrilla podría tener en la mano una lista distinta de la
 * que ve el área.
 *
 * LAS COLUMNAS SON PROVISORIAS. El área todavía no mandó el modelo de su orden
 * de servicio (ver db/README.md, pendientes). Hasta entonces van los datos que
 * el pedido ya guarda y que sirven para ir a buscarlo: dónde, qué, cuánto y a
 * quién preguntar. Cuando llegue el modelo, se cambian `COLUMNAS` (la
 * planilla) y `COLUMNAS_HOJA` (lo que se imprime) y nada más.
 *
 * No va el teléfono: el pedido no guarda uno. En WhatsApp el identificador del
 * chat es el número, pero en Telegram y en el chat web no, y una columna que a
 * veces es un teléfono y a veces un código confunde más de lo que ayuda.
 */
import { estaCerrado, loQueSeVe, type Ticket } from "./tipos.ts";

/** El tipo de ticket que tiene día de la orden: el retiro no habitual. */
export const TIPO_RETIRO = "Pedido No Habitual";

/** Valor del filtro de zona para los retiros que el bot no pudo ubicar. */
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
  /** Con false, sólo los En Proceso: lo que la cuadrilla todavía tiene que ir a buscar. */
  readonly todos: boolean;
}

/**
 * Hoy, en Tucumán, como YYYY-MM-DD. El mismo offset fijo que usa el bot
 * (`reglas/sla.ts`): si el panel mirara otro reloj, a las 22 h el área vería
 * la orden de mañana como si fuera la de hoy.
 */
export function hoyEnTucuman(ahora: Date = new Date()): string {
  return new Date(ahora.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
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
  return {
    dia: dia !== null && DIA_ISO.test(dia) && !Number.isNaN(Date.parse(dia)) ? dia : hoy,
    zona: zona === null ? null : zona.slice(0, 60),
    canal: (CANALES as readonly string[]).includes(canal ?? "") ? (canal as CanalOrden) : null,
    todos: uno(params["todos"]) === "1",
  };
}

/** Los parámetros de vuelta a la URL, para la planilla y los enlaces de días. */
export function aParametros(f: FiltroOrden): string {
  const p = new URLSearchParams({ dia: f.dia });
  if (f.zona !== null) p.set("zona", f.zona);
  if (f.canal !== null) p.set("canal", f.canal);
  if (f.todos) p.set("todos", "1");
  return p.toString();
}

const DIA_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** «lunes 22/12»: el día de la orden es una fecha sin hora. */
export function diaCorto(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const dia = DIA_SEMANA[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
  return `${dia} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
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
 * ¿Entra en la orden con este filtro? Lo mismo para las dos listas —la del día
 * y la de sin zona— y para la pantalla y la planilla.
 */
export function entraEnLaOrden(t: Ticket, f: FiltroOrden): boolean {
  if (t.ticket_type !== TIPO_RETIRO) return false;
  if (f.canal !== null && t.channel !== f.canal) return false;
  // «Derivado» no está cerrado para la bandeja —sigue esperando algo—, pero no
  // lo va a buscar esta cuadrilla. Por eso el criterio es «En Proceso» y no
  // `!estaCerrado`.
  if (!f.todos && (t.status !== "En Proceso" || estaCerrado(t))) return false;
  return true;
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

/**
 * Arma los grupos: una por zona, en el orden en que vienen las zonas, y al
 * final «sin zona».
 *
 * Un pedido del día con una zona que ya no existe en Reglas (la renombraron)
 * no se pierde: forma su propio grupo con el nombre que tenía.
 *
 * `sinZona` va aparte porque no tiene día: el bot no supo dónde caía —una
 * esquina, un pin impreciso, una dirección que el mapa no encontró— y por lo
 * tanto tampoco le dijo un día. Alguien del área tiene que ubicarlos a mano, y
 * por eso salen en todas las órdenes hasta que alguien los mueva.
 */
export function agruparOrden(
  delDia: readonly Ticket[],
  sinZona: readonly Ticket[],
  nombresDeZonas: readonly string[],
  f: FiltroOrden,
): GrupoOrden[] {
  const grupos: GrupoOrden[] = [];

  if (f.zona !== SIN_ZONA) {
    const propios = delDia.filter((t) => entraEnLaOrden(t, f) && t.pickup_date === f.dia);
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
    const pedidos = sinZona
      .filter((t) => entraEnLaOrden(t, f) && !t.zone)
      // Los más viejos primero: son los que más esperan que alguien los ubique.
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (pedidos.length > 0) grupos.push({ zona: null, pedidos });
  }

  return grupos;
}

// Cada dato, una vez. La planilla y la hoja los combinan distinto, pero leen
// lo mismo: si la hoja dijera «retiro parcial» y la planilla no, la cuadrilla
// y el área estarían mirando pedidos distintos.

/** Los primeros ocho caracteres: alcanzan para encontrarlo en el buscador de «Pedidos y reclamos». */
const codigo = (t: Ticket) => t.id.slice(0, 8);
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
  { titulo: "Residuo", valor: residuo },
  { titulo: "Cantidad", valor: (t) => t.quantity },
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
 * Una columna de la hoja —la pantalla y lo que se imprime—: un dato principal
 * y, debajo, otro que lo completa.
 *
 * La hoja junta de a dos lo que la planilla separa: con una columna por dato
 * eran diecisiete, y en una A4 apaisada quedaban tan angostas que una
 * dirección ocupaba cuatro renglones. Lo que sobra en papel —la zona y el día,
 * que van en el título del grupo; las coordenadas; cuándo entró— queda sólo en
 * la planilla.
 */
export interface ColumnaHoja {
  readonly titulo: string;
  readonly principal: (t: Ticket) => string | null;
  readonly secundario?: (t: Ticket) => string | null;
  /** Lo que hay que ver antes de salir: va en negrita, también en el papel. */
  readonly marca?: (t: Ticket) => string | null;
  /** El dato principal es una dirección, que puede traer el enlace de un mapa. */
  readonly esDireccion?: boolean;
  /** Sólo cuando se piden también los cerrados: si no, dice «En Proceso» en todas las filas. */
  readonly soloConTodos?: boolean;
}

export const COLUMNAS_HOJA: readonly ColumnaHoja[] = [
  { titulo: "Código", principal: codigo },
  {
    titulo: "Dirección",
    principal: (t) => t.address,
    secundario: (t) =>
      [t.neighborhood, t.district != null ? `distrito ${t.district}` : null].filter(Boolean).join(" · ") || null,
    marca: (t) => [sinVerificar(t), corregida(t)].filter(Boolean).join(" · ") || null,
    esDireccion: true,
  },
  {
    titulo: "Qué",
    principal: (t) => [residuo(t), t.quantity].filter(Boolean).join(" · ") || null,
    secundario: (t) => (parcial(t) ? "excede el límite: retiro parcial" : null),
  },
  { titulo: "Vecino", principal: (t) => t.user_name, secundario: canal },
  { titulo: "Foto", principal: foto, secundario: (t) => loQueSeVe(t) },
  // Va también en papel: es lo que la cuadrilla tiene que saber antes de
  // llegar —que puede encontrar más de lo que entra, o escombro suelto—.
  { titulo: "La foto no coincide", principal: (t) => t.photo_mismatch ?? null },
  { titulo: "Vence", principal: (t) => fechaYHora(t.sla_deadline) || null },
  { titulo: "Estado", principal: (t) => t.status, soloConTodos: true },
  { titulo: "Notas", principal: (t) => t.notes },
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

/** «orden-2026-12-22-zona-norte.csv»: que se entienda qué es sin abrirlo. */
export function nombreDePlanilla(f: FiltroOrden): string {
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
  return `orden-${f.dia}-${zona}${f.canal ? `-${f.canal}` : ""}.csv`;
}

/** Los días que tienen pedidos en curso, con cuántos por zona: para saltar a uno. */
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
