/**
 * La orden de servicio en Word (.docx).
 *
 * POR QUÉ EXISTE. El área arma su orden de servicio en Word: una lista numerada
 * con el servicio, la ubicación y los casilleros de «Cumplió». El 28/12/2026
 * pidió que el sistema la saque «en un formato lo más parecido a eso». Va en
 * Word y no en PDF porque la siguen completando a mano: más de la mitad de sus
 * tareas las carga gente del área y no llegan por el bot.
 *
 * QUÉ SE PARECE Y QUÉ NO. Las columnas, la numeración de corrido, las hojas
 * numeradas y las siglas del pie son las del modelo. El dibujo es propio, a
 * pedido: el encabezado oficial en todas las hojas, un resumen de cuántas
 * tareas hay de cada tipo —con qué equipo hay que salir— y un color por tipo al
 * borde de cada fila. El color NUNCA dice algo que el texto no diga: la mayoría
 * se imprime en blanco y negro.
 *
 * SIN LIBRERÍA. Un .docx es un ZIP con XML adentro, y este documento usa muy
 * poco: párrafos, tablas y una imagen. Es la misma decisión que tomó el
 * extractor (`ingesta/docx.ts` del dominio), con el mismo `fflate`.
 *
 * LO QUE ESCRIBIÓ EL VECINO PASA POR `x()`. Una dirección con «&» o con un
 * carácter de control dentro del XML no se ve mal: hace que Word diga que el
 * archivo está dañado y no abra la orden entera.
 *
 * La letra es Calibri porque está en cualquier computadora con Word y es la
 * familia que usa el modelo. Las medidas están en las unidades de Word: `dxa` es
 * 1/20 de punto (567 = 1 cm), y el tamaño de letra va en medios puntos.
 */
import { strToU8, zipSync } from "fflate";
import { partirDireccion } from "./direccion.ts";
import {
  CANAL_LEGIBLE,
  CLASE_LEGIBLE,
  claseDeTarea,
  COLUMNAS_HOJA,
  diaLargo,
  numerar,
  REFERENCIAS,
  resumirOrden,
  tituloDeGrupo,
  type ClaseDeTarea,
  type FiltroOrden,
  type GrupoOrden,
  type Tarea,
} from "./orden.ts";

export interface OpcionesWord {
  /** El encabezado oficial: `public/marca/secretaria.png`. */
  readonly logo: Uint8Array;
  readonly armada: Date;
}

const AZUL = "0066FF";
const CELESTE = "2EB1FF";
const AMARILLO = "F4DC00";
const TINTA = "333333";
const GRIS = "5F6B7A";
const LINEA = "D5DCE6";
const ALERTA = "9A3412";

/** Los cuatro colores del logo, uno por tipo de tarea. */
const COLOR: Readonly<Record<ClaseDeTarea, string>> = {
  rnh: AZUL,
  falta: CELESTE,
  basural: AMARILLO,
  volcadero: TINTA,
  basural_o_volcadero: "9AA5B1",
};

/** A4 vertical, como el modelo. */
const ANCHO_HOJA = 11906;
const MARGEN = 900;
const ANCHO = ANCHO_HOJA - 2 * MARGEN;
/** Nº, servicio, ubicación, Sí, No. La ubicación se queda con lo que sobra. */
const COLUMNAS = [640, 3300, ANCHO - 640 - 3300 - 2 * 620, 620, 620] as const;
/** Lo que mide `secretaria.png` en píxeles: el alto sale de acá, para no deformarlo. */
const LOGO = { ancho: 1148, alto: 131 };
const CM_EN_EMU = 360_000;

const ESPACIOS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/**
 * Texto de cualquiera, seguro adentro del XML. Los caracteres de control y las
 * mitades sueltas de un emoji no existen en XML 1.0: ni escapados se pueden
 * poner, así que se van.
 */
function x(texto: string): string {
  return texto
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001F\u007F\uFFFE\uFFFF]|\p{Surrogate}/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

interface Letra {
  /** En puntos. */
  readonly t?: number;
  readonly negrita?: boolean;
  readonly color?: string;
  readonly fuente?: string;
}

/** Las propiedades van en el orden que fija el esquema: Word es estricto con eso. */
function letra({ t, negrita, color, fuente }: Letra): string {
  return (
    "<w:rPr>" +
    (fuente ? `<w:rFonts w:ascii="${fuente}" w:hAnsi="${fuente}" w:eastAsia="${fuente}" w:cs="${fuente}"/>` : "") +
    (negrita === undefined ? "" : negrita ? "<w:b/>" : '<w:b w:val="0"/>') +
    (color ? `<w:color w:val="${color}"/>` : "") +
    (t ? `<w:sz w:val="${t * 2}"/><w:szCs w:val="${t * 2}"/>` : "") +
    "</w:rPr>"
  );
}

const run = (texto: string, l: Letra = {}) =>
  `<w:r>${letra(l)}<w:t xml:space="preserve">${x(texto)}</w:t></w:r>`;

/** Un número que calcula Word: la hoja, o cuántas hay. */
const campo = (cual: "PAGE" | "NUMPAGES", l: Letra) =>
  `<w:r>${letra(l)}<w:fldChar w:fldCharType="begin"/></w:r>` +
  `<w:r>${letra(l)}<w:instrText xml:space="preserve"> ${cual} </w:instrText></w:r>` +
  `<w:r>${letra(l)}<w:fldChar w:fldCharType="separate"/></w:r>` +
  `<w:r>${letra(l)}<w:t>1</w:t></w:r><w:r>${letra(l)}<w:fldChar w:fldCharType="end"/></w:r>`;

interface Parrafo {
  readonly estilo?: string;
  readonly hojaNueva?: boolean;
  readonly conElQueSigue?: boolean;
  readonly antes?: number;
  readonly despues?: number;
  /** Alto exacto del renglón, para las tiras de color. */
  readonly alto?: number;
  readonly alineado?: "center" | "right";
}

function p(runs: string, o: Parrafo = {}): string {
  const espacio =
    o.antes !== undefined || o.despues !== undefined || o.alto !== undefined
      ? `<w:spacing w:before="${o.antes ?? 0}" w:after="${o.despues ?? 0}"` +
        `${o.alto ? ` w:line="${o.alto}" w:lineRule="exact"` : ""}/>`
      : "";
  return (
    "<w:p><w:pPr>" +
    (o.estilo ? `<w:pStyle w:val="${o.estilo}"/>` : "") +
    (o.conElQueSigue ? "<w:keepNext/>" : "") +
    (o.hojaNueva ? "<w:pageBreakBefore/>" : "") +
    espacio +
    (o.alineado ? `<w:jc w:val="${o.alineado}"/>` : "") +
    `</w:pPr>${runs}</w:p>`
  );
}

type Lado = "top" | "left" | "bottom" | "right";
interface Celda {
  readonly ancho: number;
  readonly fondo?: string;
  readonly columnas?: number;
  readonly unida?: "restart" | "continue";
  /** Color y grosor, en octavos de punto. */
  readonly bordes?: Partial<Record<Lado, readonly [string, number]>>;
}

function celda(contenido: string, o: Celda): string {
  const bordes = (["top", "left", "bottom", "right"] as const)
    .map((l) => {
      const b = o.bordes?.[l];
      return b ? `<w:${l} w:val="single" w:sz="${b[1]}" w:space="0" w:color="${b[0]}"/>` : "";
    })
    .join("");
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${o.ancho}" w:type="dxa"/>` +
    (o.columnas ? `<w:gridSpan w:val="${o.columnas}"/>` : "") +
    (o.unida ? `<w:vMerge w:val="${o.unida}"/>` : "") +
    (bordes ? `<w:tcBorders>${bordes}</w:tcBorders>` : "") +
    (o.fondo ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fondo}"/>` : "") +
    `<w:vAlign w:val="center"/></w:tcPr>${contenido}</w:tc>`
  );
}

function fila(celdas: string, o: { alto?: number; exacto?: boolean; titulo?: boolean } = {}): string {
  return (
    "<w:tr><w:trPr><w:cantSplit/>" +
    (o.alto ? `<w:trHeight w:val="${o.alto}" w:hRule="${o.exacto ? "exact" : "atLeast"}"/>` : "") +
    // Se repite arriba de cada hoja.
    (o.titulo ? "<w:tblHeader/>" : "") +
    `</w:trPr>${celdas}</w:tr>`
  );
}

function tabla(anchos: readonly number[], filas: string, aire: { alto: number; lado: number }): string {
  const lados = [["top", aire.alto], ["left", aire.lado], ["bottom", aire.alto], ["right", aire.lado]] as const;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${anchos.reduce((a, b) => a + b, 0)}" w:type="dxa"/>` +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar>' +
    lados.map(([l, n]) => `<w:${l} w:w="${n}" w:type="dxa"/>`).join("") +
    `</w:tblCellMar></w:tblPr><w:tblGrid>${anchos.map((a) => `<w:gridCol w:w="${a}"/>`).join("")}</w:tblGrid>` +
    `${filas}</w:tbl>`
  );
}

/** La tira azul, celeste y amarilla debajo del encabezado. */
function tira(): string {
  const anchos = [ANCHO - 3000, 2000, 1000];
  const vacio = p(run("", { t: 1 }), { alto: 20 });
  return tabla(
    anchos,
    fila([AZUL, CELESTE, AMARILLO].map((fondo, i) => celda(vacio, { ancho: anchos[i]!, fondo })).join(""), {
      alto: 70,
      exacto: true,
    }),
    { alto: 0, lado: 0 },
  );
}

/** Word pide un párrafo después de cada tabla; éste no ocupa lugar. */
const CIERRE = p("", { alto: 20 });

function encabezado(f: FiltroOrden): string {
  const cx = Math.round(11.3 * CM_EN_EMU);
  const cy = Math.round((cx * LOGO.alto) / LOGO.ancho);
  const logo =
    '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    '<wp:docPr id="1" name="Encabezado" descr="Ciudad SMTucumán. Secretaría de Ambiente y Desarrollo Sustentable"/>' +
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
    '<pic:nvPicPr><pic:cNvPr id="1" name="secretaria.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    "</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>";
  const anchos = [6700, ANCHO - 6700];
  const chica: Letra = { t: 8, color: GRIS };
  const orden =
    p(run("ORDEN DE SERVICIO", { t: 8, negrita: true, color: AZUL }), { alineado: "right" }) +
    p(run(`Nº ${f.numero ?? "______________"}`, { t: 15, negrita: true, color: TINTA }), { alineado: "right" }) +
    p(run("hoja ", chica) + campo("PAGE", chica) + run(" de ", chica) + campo("NUMPAGES", chica), {
      alineado: "right",
    });
  return (
    `${XML}<w:hdr ${ESPACIOS} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    tabla(anchos, fila(celda(p(logo), { ancho: anchos[0]! }) + celda(orden, { ancho: anchos[1]! })), {
      alto: 60,
      lado: 0,
    }) +
    CIERRE +
    tira() +
    p("", { alto: 200 }) +
    "</w:hdr>"
  );
}

/** «29/12/2026 a las 09:10», en hora de Tucumán, con el mismo offset fijo que `orden.ts`. */
function cuando(d: Date): string {
  const iso = new Date(d.getTime() - 3 * 3_600_000).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} a las ${iso.slice(11, 16)}`;
}

function pie(armada: Date): string {
  const l: Letra = { t: 8, color: GRIS };
  return (
    `${XML}<w:ftr ${ESPACIOS}>` +
    p(run(`Armada el ${cuando(armada)} desde el panel de Migue Ambiente.`, l), { alineado: "center" }) +
    "</w:ftr>"
  );
}

/** Calibri no tiene el tilde ni la cruz; esta letra viene con Windows. */
const SIMBOLO: Letra = { t: 9, color: TINTA, fuente: "Segoe UI Symbol" };
const NOTA: Letra = { t: 9, color: TINTA };
const COMO_MARCAR = p(
  run("Marcar en los casilleros: ", { ...NOTA, negrita: true }) +
    run("Sí (", NOTA) + run("✓", SIMBOLO) + run(")   No (", NOTA) + run("✗", SIMBOLO) + run(")", NOTA),
  { antes: 160, despues: 40 },
);

const cuantas = (n: number) => `${n} tarea${n === 1 ? "" : "s"}`;

/** Una tarjeta por tipo de tarea: cuántas hay, y el color que llevan en la lista. */
function resumen(grupos: readonly GrupoOrden[]): string {
  const partes = resumirOrden(grupos);
  if (partes.length === 0) return "";
  const ancho = Math.floor(ANCHO / partes.length);
  const blanco = ["FFFFFF", 48] as const;
  return (
    tabla(
      partes.map(() => ancho),
      fila(
        partes
          .map(({ clase, cantidad }, i) =>
            celda(
              p(run(String(cantidad), { t: 18, negrita: true, color: TINTA })) +
                p(run(CLASE_LEGIBLE[clase], { t: 9, color: GRIS })),
              {
                ancho,
                fondo: "F4F7FB",
                bordes: {
                  top: [COLOR[clase], 24],
                  // El blanco entre tarjetas es un borde: Word no tiene márgenes entre celdas.
                  ...(i > 0 ? { left: blanco } : {}),
                  ...(i < partes.length - 1 ? { right: blanco } : {}),
                },
              },
            ),
          )
          .join(""),
      ),
      { alto: 60, lado: 140 },
    ) + CIERRE
  );
}

/** Los enlaces de un .docx van aparte, en las relaciones del documento. */
class Enlaces {
  readonly urls: string[] = [];
  id(url: string): string {
    this.urls.push(url);
    return `rIdMapa${this.urls.length}`;
  }
}

function direccion(texto: string, l: Letra, enlaces: Enlaces): string {
  const { antes, enlace, despues } = partirDireccion(texto);
  if (enlace === null) return run(texto, l);
  // Se lee el enlace y no «Ver en el mapa»: en el papel no se puede tocar.
  const visible = enlace.replace(/^https:\/\/(?:www\.)?/, "");
  return (
    (antes ? run(`${antes} · `, l) : "") +
    `<w:hyperlink r:id="${enlaces.id(enlace)}">${run(visible, { ...l, t: 9, color: AZUL })}</w:hyperlink>` +
    (despues ? run(` ${despues}`, l) : "")
  );
}

function filaDeTarea({ numero, pedido }: Tarea, dia: string, enlaces: Enlaces): string {
  const abajo = [LINEA, 4] as const;
  const caja = { top: [GRIS, 6], left: [GRIS, 6], bottom: [GRIS, 6], right: [GRIS, 6] } as const;
  const normal: Letra = { t: 10, color: TINTA };

  const datos = COLUMNAS_HOJA.map((c, i) => {
    const antes = c.antes?.(pedido) ?? null;
    const principal = c.principal(pedido) ?? "";
    const marca = c.marca(pedido, dia);
    const secundario = c.secundario?.(pedido) ?? null;
    const notas = c.notas?.(pedido) ?? null;
    const contenido =
      p(
        (antes ? run(`${antes}, `, { t: 10, color: GRIS }) : "") +
          (c.esDireccion ? direccion(principal, normal, enlaces) : run(principal, { ...normal, negrita: true })),
      ) +
      (marca ? p(run(marca, { t: 8.5, negrita: true, color: ALERTA })) : "") +
      (secundario ? p(run(secundario, { t: 8, color: GRIS })) : "") +
      (notas ? p(run(notas, { t: 8.5, color: TINTA })) : "");
    return celda(contenido, { ancho: COLUMNAS[i + 1]!, bordes: { bottom: abajo } });
  }).join("");

  return fila(
    celda(p(run(numero, { t: 10, negrita: true, color: GRIS }), { alineado: "center" }), {
      ancho: COLUMNAS[0],
      bordes: { left: [COLOR[claseDeTarea(pedido)], 36], bottom: abajo },
    }) +
      datos +
      celda(p(""), { ancho: COLUMNAS[3], bordes: caja }) +
      celda(p(""), { ancho: COLUMNAS[4], bordes: caja }),
    { alto: 400 },
  );
}

function titulos(): string {
  const l: Letra = { t: 9, negrita: true, color: "FFFFFF" };
  const con = (texto: string, centrado = false) => p(run(texto, l), centrado ? { alineado: "center" } : {});
  const [n, servicio, ubicacion, si, no] = COLUMNAS;
  const [a, b] = COLUMNAS_HOJA;
  const abre = { fondo: AZUL, unida: "restart" } as const;
  const sigue = { fondo: AZUL, unida: "continue" } as const;
  return (
    fila(
      celda(con("Nº", true), { ancho: n, ...abre }) +
        celda(con(a!.titulo), { ancho: servicio, ...abre }) +
        celda(con(b!.titulo), { ancho: ubicacion, ...abre }) +
        celda(con("Cumplió", true), { ancho: si + no, columnas: 2, fondo: AZUL }),
      { titulo: true },
    ) +
    fila(
      celda(p(""), { ancho: n, ...sigue }) +
        celda(p(""), { ancho: servicio, ...sigue }) +
        celda(p(""), { ancho: ubicacion, ...sigue }) +
        celda(con("Sí", true), { ancho: si, fondo: AZUL }) +
        celda(con("No", true), { ancho: no, fondo: AZUL }),
      { titulo: true },
    )
  );
}

function documento(grupos: readonly GrupoOrden[], f: FiltroOrden, enlaces: Enlaces): string {
  const total = grupos.reduce((n, g) => n + g.pedidos.length, 0);
  const dia = diaLargo(f.dia);
  const alcance = [
    grupos.map(tituloDeGrupo).join(", "),
    cuantas(total),
    f.canal ? `sólo lo que entró por ${CANAL_LEGIBLE[f.canal]}` : null,
  ];

  const cuerpo = numerar(grupos)
    .map(
      (g, i) =>
        // Cada zona en su hoja, para darle a cada cuadrilla la suya.
        p(run(tituloDeGrupo(g)) + run(`   ${cuantas(g.tareas.length)}`, { t: 10, negrita: false, color: GRIS }), {
          estilo: "Heading1",
          conElQueSigue: true,
          hojaNueva: i > 0,
          antes: i > 0 ? 0 : 260,
          despues: g.zona === null ? 20 : 100,
        }) +
        (g.zona === null
          ? p(run("El bot no pudo ubicarlas en una zona: hay que hacerlo a mano.", { t: 9, color: GRIS }), {
              conElQueSigue: true,
              despues: 100,
            })
          : "") +
        tabla(COLUMNAS, titulos() + g.tareas.map((t) => filaDeTarea(t, f.dia, enlaces)).join(""), { alto: 50, lado: 100 }) +
        // Después de cada zona y no una vez al final: cada cuadrilla lleva su hoja.
        COMO_MARCAR,
    )
    .join("");

  return (
    `${XML}<w:document ${ESPACIOS}><w:body>` +
    p(run(dia.charAt(0).toUpperCase() + dia.slice(1)), { estilo: "Title" }) +
    p(run(alcance.filter(Boolean).join(" · "), { t: 10.5, color: GRIS }), { despues: 160 }) +
    resumen(grupos) +
    cuerpo +
    p(run(REFERENCIAS.map(([sigla, que]) => `${sigla}: ${que}`).join("   ·   "), { t: 8, color: GRIS })) +
    '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/>' +
    `<w:pgSz w:w="${ANCHO_HOJA}" w:h="16838"/>` +
    `<w:pgMar w:top="1700" w:right="${MARGEN}" w:bottom="850" w:left="${MARGEN}" w:header="500" w:footer="400" w:gutter="0"/>` +
    "</w:sectPr></w:body></w:document>"
  );
}

const ESTILOS =
  `${XML}<w:styles ${ESPACIOS}><w:docDefaults><w:rPrDefault><w:rPr>` +
  '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>' +
  '<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="es-AR"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
  `<w:rPr><w:b/><w:color w:val="${TINTA}"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>` +
  // Con el nombre que Word conoce, las zonas aparecen en su panel de navegación.
  '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
  '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' +
  `<w:rPr><w:b/><w:color w:val="${AZUL}"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style></w:styles>`;

const TIPO = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const CONTENIDOS =
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
  `<Override PartName="/word/document.xml" ContentType="${TIPO}.document.main+xml"/>` +
  `<Override PartName="/word/styles.xml" ContentType="${TIPO}.styles+xml"/>` +
  `<Override PartName="/word/header1.xml" ContentType="${TIPO}.header+xml"/>` +
  `<Override PartName="/word/footer1.xml" ContentType="${TIPO}.footer+xml"/>` +
  '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
  "</Types>";

const OFICINA = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relaciones = (filas: string) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${filas}</Relationships>`;
const relacion = (id: string, tipo: string, destino: string, afuera = false) =>
  `<Relationship Id="${id}" Type="${tipo}" Target="${x(destino)}"${afuera ? ' TargetMode="External"' : ""}/>`;

function propiedades(f: FiltroOrden, armada: Date): string {
  const fecha = armada.toISOString().replace(/\.\d+Z$/, "Z");
  return (
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${x(`Orden de servicio${f.numero ? ` Nº ${f.numero}` : ""} · ${diaLargo(f.dia)}`)}</dc:title>` +
    "<dc:creator>Migue Ambiente</dc:creator>" +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${fecha}</dcterms:created></cp:coreProperties>`
  );
}

export function ordenEnWord(
  grupos: readonly GrupoOrden[],
  f: FiltroOrden,
  { logo, armada }: OpcionesWord,
): Uint8Array<ArrayBuffer> {
  const enlaces = new Enlaces();
  // Primero el documento: es el que junta los enlaces que van en las relaciones.
  const cuerpo = documento(grupos, f, enlaces);
  const partes: Record<string, string> = {
    "[Content_Types].xml": CONTENIDOS,
    "_rels/.rels": relaciones(
      relacion("rId1", `${OFICINA}/officeDocument`, "word/document.xml") +
        relacion(
          "rId2",
          "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
          "docProps/core.xml",
        ),
    ),
    "docProps/core.xml": propiedades(f, armada),
    "word/document.xml": cuerpo,
    "word/styles.xml": ESTILOS,
    "word/header1.xml": encabezado(f),
    "word/footer1.xml": pie(armada),
    "word/_rels/document.xml.rels": relaciones(
      relacion("rId1", `${OFICINA}/styles`, "styles.xml") +
        relacion("rId2", `${OFICINA}/header`, "header1.xml") +
        relacion("rId3", `${OFICINA}/footer`, "footer1.xml") +
        enlaces.urls.map((u, i) => relacion(`rIdMapa${i + 1}`, `${OFICINA}/hyperlink`, u, true)).join(""),
    ),
    "word/_rels/header1.xml.rels": relaciones(relacion("rId1", `${OFICINA}/image`, "media/secretaria.png")),
  };
  const zip = zipSync({
    ...Object.fromEntries(Object.entries(partes).map(([ruta, xml]) => [ruta, strToU8(xml)])),
    "word/media/secretaria.png": logo,
  });
  return new Uint8Array(zip);
}
