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
  COLUMNAS_HOJA,
  diaCorto,
  diasConPedidos,
  hoyEnTucuman,
  leerFiltro,
  SIN_ZONA,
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
 * La orden del día: los retiros que entran en el recorrido de cada zona un día
 * dado, para bajar en planilla o imprimir y dárselos a la cuadrilla.
 *
 * La pidió el área en diciembre de 2026. Hasta entonces la zona y el día de
 * cada pedido se veían sólo en su ficha, y armar la orden era abrir los
 * pedidos de a uno. Lo que es puro —qué entra, en qué grupo, qué columnas—
 * vive en `lib/orden.ts`, y la planilla (`planilla/route.ts`) usa lo mismo.
 *
 * El filtro va en la URL y no en el estado de la pantalla: así «Bajar
 * planilla» baja exactamente lo que se está viendo, y la orden de un día se
 * puede guardar como enlace o mandar a un compañero.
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
  const grupos = agruparOrden(
    lectura.delDia,
    lectura.sinZona,
    lectura.zonas.map((z) => z.nombre),
    filtro,
  );
  const dias = diasConPedidos(lectura.proximos);
  const columnas = COLUMNAS_HOJA.filter((c) => filtro.todos || !c.soloConTodos);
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
        <div className="titulo-pagina">
          <h1>
            Orden del {diaCorto(filtro.dia)}
            {filtro.zona === SIN_ZONA ? " · sin zona" : filtro.zona ? ` · ${filtro.zona}` : ""}
            {filtro.canal ? ` · ${CANAL_LEGIBLE[filtro.canal]}` : ""}
          </h1>
        </div>
        <p className="bajada no-imprimir">
          Los retiros que entran en el recorrido de cada zona el día elegido, para bajar en
          planilla o imprimir. El día de cada pedido lo calculó el bot con los días de carga de
          Reglas. Al final van los retiros sin zona: el bot no supo dónde caían y hay que
          ubicarlos a mano.
        </p>
        <p className="solo-imprimir sub-fila">
          Armada el {armada} desde el panel de Migue Ambiente · {total} pedido
          {total === 1 ? "" : "s"}
        </p>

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
          <label className="casilla">
            <input type="checkbox" name="todos" value="1" defaultChecked={filtro.todos} />
            También los resueltos y derivados
          </label>
          <div className="acciones">
            <button type="submit" className="primario">
              Ver
            </button>
            {/* `<a>` y no `<Link>`: es una descarga, no una pantalla. Lleva el
                mismo filtro que la URL, así baja lo que se está viendo. */}
            {total > 0 && lectura.error === null ? (
              <a className="boton" href={`/orden/planilla?${aParametros(filtro)}`}>
                Bajar planilla (CSV)
              </a>
            ) : (
              <button type="button" disabled>
                Bajar planilla (CSV)
              </button>
            )}
            <BotonImprimir deshabilitado={total === 0} />
          </div>
        </form>

        {dias.length > 0 && (
          <div className="dias-orden no-imprimir">
            <span className="sub-fila">Próximas órdenes con pedidos en curso:</span>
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
              ? "No hay retiros en curso sin zona. Todos los pedidos de los últimos 30 días tienen su zona."
              : `No hay retiros en la orden del ${diaCorto(filtro.dia)}${filtro.zona ? ` para ${filtro.zona}` : ""}.`}
          </div>
        )}

        {grupos.map((g) => {
          const zona = g.zona ? zonaPorNombre.get(g.zona) : undefined;
          // Si el día elegido no es de carga para la zona, se avisa: o Reglas
          // cambió después de que el bot calculó el día, o alguien miró otro día.
          const fueraDeDia =
            zona !== undefined && zona.dias.length > 0 && !zona.dias.includes(claveDelDia(filtro.dia));
          return (
            <section key={g.zona ?? SIN_ZONA} className="grupo-orden">
              <h2>
                {g.zona ? `Zona ${g.zona} · ${diaCorto(filtro.dia)}` : "Sin zona · sin día de la orden"}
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
                  : "Retiros en curso de los últimos 30 días que el bot no pudo ubicar en una zona."}
              </p>
              {fueraDeDia && (
                <div className="aviso atencion no-imprimir">
                  Según Reglas, el {diaCorto(filtro.dia).split(" ")[0]} no es día de carga de la zona{" "}
                  {g.zona}. Estos pedidos tomaron el día con los días que había cuando se registraron.
                </div>
              )}
              <div className="envoltorio-tabla tarjeta">
                <table className="tabla-orden">
                  <thead>
                    <tr>
                      <th>N°</th>
                      {columnas.map((c) => (
                        <th key={c.titulo}>{c.titulo}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {g.pedidos.map((t, i) => (
                      <tr key={t.id}>
                        <td className="num">{i + 1}</td>
                        {columnas.map((c) => {
                          const debajo = c.secundario?.(t) ?? null;
                          const marca = c.marca?.(t) ?? null;
                          return (
                            <td key={c.titulo}>
                              {c.esDireccion ? (
                                <Direccion texto={c.principal(t)} />
                              ) : (
                                (c.principal(t) ?? "")
                              )}
                              {marca && <div className="marca-orden">{marca}</div>}
                              {debajo && <div className="sub-fila">{debajo}</div>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </main>
    </Armazon>
  );
}
