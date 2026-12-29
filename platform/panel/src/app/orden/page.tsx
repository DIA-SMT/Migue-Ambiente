import Link from "next/link";
import { redirect } from "next/navigation";
import { personaActual } from "@/lib/supabase-servidor";
import { Armazon } from "@/componentes/Armazon";
import { Direccion } from "@/componentes/Direccion";
import { DIA_LEGIBLE } from "@/lib/reglas";
import {
  aParametros,
  agruparOrden,
  CANAL_LEGIBLE,
  CANALES,
  CLASE_LEGIBLE,
  COLUMNAS_HOJA,
  diaCorto,
  diasConPedidos,
  hoyEnTucuman,
  leerFiltro,
  numerar,
  REFERENCIAS,
  resumirOrden,
  SIN_ZONA,
  TIPO_RETIRO,
  tituloDeGrupo,
} from "@/lib/orden";
import { leerOrden, type ZonaDeLaOrden } from "./consulta";
import { BotonImprimir } from "./BotonImprimir";

export const dynamic = "force-dynamic";

/** «lunes, miércoles y viernes», como en el mapa de zonas. */
function enumerarDias(dias: readonly string[]): string {
  const nombres: Record<string, string> = DIA_LEGIBLE;
  const legibles = dias.map((d) => (nombres[d] ?? d).toLowerCase());
  if (legibles.length <= 1) return legibles.join("");
  return `${legibles.slice(0, -1).join(", ")} y ${legibles.at(-1)}`;
}

/** El día de la semana de una fecha, con la clave que usa Reglas («miercoles»). */
function claveDelDia(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const claves = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
  return claves[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()]!;
}

/**
 * La orden del día: los retiros de cada zona un día dado, más todos los
 * retiros atrasados, basurales, volcaderos y faltas de recolección pendientes,
 * para bajar en Word o en planilla, o imprimir, y dárselos a la cuadrilla.
 *
 * La pidió el área en diciembre de 2026. Hasta entonces la zona y el día de
 * cada pedido se veían sólo en su ficha, y armar la orden era abrir los
 * pedidos de a uno. Lo que es puro —qué entra, en qué grupo, qué columnas—
 * vive en `lib/orden.ts`, y las descargas (`documento/` y `planilla/`) usan lo
 * mismo.
 *
 * El filtro va en la URL y no en el estado de la pantalla: así las descargas
 * bajan exactamente lo que se está viendo, y la orden de un día se puede guardar
 * como enlace o mandar a un compañero.
 *
 * Los casilleros de «Cumplió» están sólo en el papel y en el Word, donde los
 * marca la cuadrilla: en la pantalla parecerían algo para tocar, y lo que se
 * hizo se marca en Pedidos y reclamos.
 *
 * Los retiros SIN ZONA salen en un grupo aparte, en todas las órdenes, hasta
 * que alguien los mueva: el bot no supo dónde caían —una esquina, un pin
 * impreciso, una dirección que el mapa no encontró— y por eso tampoco les dijo
 * un día. Si no aparecieran acá, no aparecerían en ninguna orden.
 */
export default async function PaginaOrden({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const persona = await personaActual();
  if (!persona) redirect("/ingresar");

  const hoy = hoyEnTucuman();
  const filtro = leerFiltro(await searchParams, hoy);
  const lectura = await leerOrden(filtro, hoy);
  const grupos = numerar(agruparOrden(lectura, lectura.zonas.map((z) => z.nombre), filtro));
  const dias = diasConPedidos(lectura.proximos);
  const total = grupos.reduce((n, g) => n + g.pedidos.length, 0);
  const zonaPorNombre = new Map<string, ZonaDeLaOrden>(lectura.zonas.map((z) => [z.nombre, z]));
  const armada = new Date().toLocaleString("es-AR", {
    timeZone: "America/Argentina/Tucuman",
    dateStyle: "short",
    timeStyle: "short",
  });

  return (
    <Armazon persona={persona} actual="/orden">
      <main className="hoja-orden">
        <div className="solo-imprimir encabezado-orden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/marca/secretaria.png" alt="Ciudad SMTucumán. Secretaría de Ambiente y Desarrollo Sustentable" />
          <strong>Nº {filtro.numero ?? "______________"}</strong>
        </div>
        <div className="titulo-pagina">
          <h1>
            Orden del {diaCorto(filtro.dia)}
            {filtro.zona === SIN_ZONA ? " · sin zona" : filtro.zona ? ` · ${filtro.zona}` : ""}
            {filtro.canal ? ` · ${CANAL_LEGIBLE[filtro.canal]}` : ""}
          </h1>
        </div>
        <p className="bajada no-imprimir">
          Los retiros que entran en el recorrido de cada zona el día elegido, los atrasados, y
          todos los basurales, volcaderos y faltas de recolección pendientes. Siguen saliendo
          hasta que se marcan como resueltos en Pedidos y reclamos. Al final van los que no tienen zona: el
          bot no supo dónde caían y hay que ubicarlos a mano.
        </p>
        <p className="solo-imprimir sub-fila">
          Armada el {armada} desde el panel de Migue Ambiente
        </p>
        {total > 0 && (
          <p className="resumen-orden">
            <strong>
              {total} tarea{total === 1 ? "" : "s"}
            </strong>
            {resumirOrden(grupos).map((r) => (
              <span key={r.clase}>
                {CLASE_LEGIBLE[r.clase]}: {r.cantidad}
              </span>
            ))}
          </p>
        )}

        {/* Un formulario GET de toda la vida: el filtro queda en la URL, y la
            pantalla se arma en el servidor con lo que dice la URL. */}
        <form className="filtro-orden no-imprimir tarjeta" action="/orden" method="get">
          <div>
            <label htmlFor="dia">Día de la orden</label>
            <input id="dia" name="dia" type="date" defaultValue={filtro.dia} required />
          </div>
          <div>
            <label htmlFor="zona">Zona</label>
            <select id="zona" name="zona" defaultValue={filtro.zona ?? ""}>
              <option value="">Todas, y las sin zona</option>
              {lectura.zonas.map((z) => (
                <option key={z.nombre} value={z.nombre}>
                  {z.nombre}
                  {z.dias.length > 0 ? ` (${enumerarDias(z.dias)})` : ""}
                </option>
              ))}
              <option value={SIN_ZONA}>Sólo las sin zona</option>
            </select>
          </div>
          <div>
            <label htmlFor="canal">Canal</label>
            <select id="canal" name="canal" defaultValue={filtro.canal ?? ""}>
              <option value="">Todos</option>
              {CANALES.map((c) => (
                <option key={c} value={c}>
                  {CANAL_LEGIBLE[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="numero">Nº de orden (opcional)</label>
            <input
              id="numero"
              name="numero"
              type="text"
              maxLength={20}
              defaultValue={filtro.numero ?? ""}
              placeholder="Se completa a mano"
            />
          </div>
          <label className="casilla">
            <input type="checkbox" name="todos" value="1" defaultChecked={filtro.todos} />
            También los retiros resueltos y derivados
          </label>
          <div className="acciones">
            <button type="submit" className="primario">
              Ver
            </button>
            {/* `<a>` y no `<Link>`: es una descarga, no una pantalla. Lleva el
                mismo filtro que la URL, así baja lo que se está viendo. */}
            {(
              [
                ["documento", "Bajar en Word"],
                ["planilla", "Bajar planilla (CSV)"],
              ] as const
            ).map(([ruta, texto]) =>
              total > 0 && lectura.error === null ? (
                <a key={ruta} className="boton" href={`/orden/${ruta}?${aParametros(filtro)}`}>
                  {texto}
                </a>
              ) : (
                <button key={ruta} type="button" disabled>
                  {texto}
                </button>
              ),
            )}
            <BotonImprimir deshabilitado={total === 0} />
          </div>
        </form>

        {dias.length > 0 && (
          <div className="dias-orden no-imprimir">
            <span className="sub-fila">Próximos días con retiros en curso:</span>
            {dias.map((d) => (
              <Link
                key={d.dia}
                href={`/orden?${aParametros({ ...filtro, dia: d.dia })}`}
                className={d.dia === filtro.dia ? "chip ok" : "chip pend"}
                aria-current={d.dia === filtro.dia ? "page" : undefined}
              >
                {diaCorto(d.dia)}: {d.porZona.map((z) => `${z.zona} ${z.cantidad}`).join(" · ")}
              </Link>
            ))}
          </div>
        )}

        {lectura.error && <div className="aviso mal">No pude leer la orden: {lectura.error}</div>}
        {lectura.cortada && (
          <div className="aviso atencion">
            La lista llegó al máximo que trae la pantalla y puede estar incompleta. Elegí una zona o
            un canal para achicarla.
          </div>
        )}

        {!lectura.error && grupos.length === 0 && (
          <div className="tarjeta vacio">
            {filtro.zona === SIN_ZONA
              ? "No hay nada pendiente sin zona."
              : `No hay tareas en la orden del ${diaCorto(filtro.dia)}${filtro.zona ? ` para ${filtro.zona}` : ""}.`}
          </div>
        )}

        {grupos.map((g) => {
          const zona = g.zona ? zonaPorNombre.get(g.zona) : undefined;
          // Si el día elegido no es de carga para la zona, se avisa: o Reglas
          // cambió después de que el bot calculó el día, o alguien miró otro día.
          // Sólo si hay retiros de ese día: los atrasados y los pendientes salen siempre.
          const fueraDeDia =
            zona !== undefined &&
            zona.dias.length > 0 &&
            !zona.dias.includes(claveDelDia(filtro.dia)) &&
            g.pedidos.some((t) => t.ticket_type === TIPO_RETIRO && t.pickup_date === filtro.dia);
          return (
            <section key={g.zona ?? SIN_ZONA} className="grupo-orden">
              <h2>
                {tituloDeGrupo(g)}
                {g.zona ? ` · ${diaCorto(filtro.dia)}` : " · hay que ubicarlos a mano"}
                <span className="cuenta">{g.pedidos.length}</span>
              </h2>
              <p className="sub-fila">
                {g.zona
                  ? [
                      zona && zona.dias.length > 0 ? `Días de carga: ${enumerarDias(zona.dias)}` : null,
                      zona?.horaSacar ? `se saca a la vereda a las ${zona.horaSacar}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "El bot no pudo ubicarlos en una zona. De los retiros, los de los últimos 30 días."}
              </p>
              {fueraDeDia && (
                <div className="aviso atencion no-imprimir">
                  Según Reglas, el {diaCorto(filtro.dia).split(" ")[0]} no es día de carga de{" "}
                  {tituloDeGrupo(g)}. Estos retiros tomaron el día con los días que había cuando se registraron.
                </div>
              )}
              <div className="envoltorio-tabla tarjeta">
                <table className="tabla-orden">
                  <thead>
                    <tr>
                      <th>Nº</th>
                      {COLUMNAS_HOJA.map((c) => (
                        <th key={c.titulo}>{c.titulo}</th>
                      ))}
                      <th className="casillero">Cumplió Sí</th>
                      <th className="casillero">Cumplió No</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.tareas.map(({ numero, pedido: t }) => (
                      <tr key={t.id}>
                        <td className="num">{numero}</td>
                        {COLUMNAS_HOJA.map((c) => {
                          const antes = c.antes?.(t) ?? null;
                          const marca = c.marca(t, filtro.dia);
                          const debajo = c.secundario?.(t) ?? null;
                          const notas = c.notas?.(t) ?? null;
                          return (
                            <td key={c.titulo}>
                              {antes && <span className="origen-orden">{antes}, </span>}
                              {c.esDireccion ? (
                                <Direccion texto={c.principal(t)} />
                              ) : (
                                (c.principal(t) ?? "")
                              )}
                              {marca && <div className="marca-orden">{marca}</div>}
                              {debajo && <div className="sub-fila">{debajo}</div>}
                              {notas && <div className="notas-orden">{notas}</div>}
                            </td>
                          );
                        })}
                        <td className="casillero" />
                        <td className="casillero" />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="solo-imprimir sub-fila">Marcar en los casilleros: Sí (✓) No (✗)</p>
            </section>
          );
        })}
        <p className="solo-imprimir sub-fila">
          {REFERENCIAS.map(([sigla, que]) => `${sigla}: ${que}`).join(" · ")}
        </p>
      </main>
    </Armazon>
  );
}
