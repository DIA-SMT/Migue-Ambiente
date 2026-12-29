"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as MapaLeaflet } from "leaflet";
import {
  leerGeometria,
  lugarDelPunto,
  zonaDelPunto,
  type LugarConForma,
  type Poligonos,
} from "@migue/dominio/compartido";
import { nombreDeZona } from "@/lib/orden";

/**
 * El mapa de zonas, dibujado con Leaflet sobre OpenStreetMap.
 *
 * Leaflet se carga adentro del efecto y no arriba del archivo: toca `window`
 * al importarse, y el panel prerenderiza en el servidor, donde no hay
 * `window`. Así el resto de la pantalla —la leyenda, los avisos— se dibuja
 * igual aunque el mapa tarde.
 *
 * Las formas se leen con `leerGeometria` y el clic se resuelve con
 * `zonaDelPunto` y `lugarDelPunto`, las MISMAS funciones que usa el bot. Lo que
 * este mapa dice de un punto —zona, barrio y distrito— es lo que el bot le
 * diría a un vecino parado ahí. Los barrios y los distritos son los del GIS
 * municipal que usa CIMBA, servidos desde el dominio (`app/mapa/[capa]`).
 *
 * Los textos de los globos se arman con `textContent` y nunca como HTML: la
 * dirección la escribió un vecino, y Leaflet mete en la página como HTML lo
 * que recibe como texto.
 */

export interface ZonaDelMapa {
  readonly id: string;
  readonly nombre: string;
  /** «lunes, miércoles y viernes». */
  readonly dias: string;
  readonly horaSacar: string | null;
  readonly activa: boolean;
  /** El GeoJSON tal cual viene de la base; se lee con `leerGeometria`. */
  readonly poligono: unknown;
}

export interface PedidoDelMapa {
  readonly id: string;
  readonly tipo: string;
  readonly direccion: string;
  readonly zona: string | null;
  readonly barrio: string | null;
  readonly distrito: number | null;
  readonly diaCarga: string | null;
  readonly vence: string | null;
  readonly lat: number;
  readonly lon: number;
}

/** Colores fijos por orden de zona: Leaflet pinta con valores, no con variables CSS. */
const COLORES = ["#2e9e6b", "#0066ff", "#d6a51f", "#c74438", "#7a5cc2"];

/** El centro de San Miguel de Tucumán. */
const CENTRO: [number, number] = [-26.828, -65.217];

/** Una capa del territorio: el GeoJSON para dibujar y los lugares para ubicar un punto. */
interface Capa {
  readonly datos: unknown;
  readonly lugares: readonly LugarConForma[];
}

type NombreCapa = "barrios" | "distritos";

/**
 * Las capas se bajan una vez por pestaña y sólo cuando hacen falta: al
 * prenderlas o al tocar el mapa. Son 170 KB entre las dos. Si la descarga
 * falla, se olvida, así el próximo intento vuelve a pedirla.
 */
const capas = new Map<NombreCapa, Promise<Capa>>();

function cargarCapa(nombre: NombreCapa): Promise<Capa> {
  const guardada = capas.get(nombre);
  if (guardada) return guardada;
  const carga = fetch(`/mapa/${nombre}.geojson`).then(async (respuesta) => {
    if (!respuesta.ok) throw new Error(String(respuesta.status));
    const datos = (await respuesta.json()) as { features?: unknown };
    const features = Array.isArray(datos.features) ? datos.features : [];
    const lugares = features.flatMap((f: { properties?: { nombre?: unknown }; geometry?: unknown }) => {
      const poligonos = leerGeometria(f.geometry ?? null);
      const n = f.properties?.nombre;
      return poligonos && typeof n === "string" ? [{ nombre: n, poligonos }] : [];
    });
    return { datos, lugares };
  });
  carga.catch(() => capas.delete(nombre));
  capas.set(nombre, carga);
  return carga;
}

/** Un globo armado con nodos de texto: la dirección del vecino nunca se interpreta como HTML. */
function globo(titulo: string, lineas: readonly string[]): HTMLElement {
  const caja = document.createElement("div");
  const fuerte = document.createElement("strong");
  fuerte.textContent = titulo;
  caja.appendChild(fuerte);
  for (const linea of lineas) {
    const p = document.createElement("div");
    p.textContent = linea;
    caja.appendChild(p);
  }
  return caja;
}

/** [longitud, latitud] del GeoJSON → [latitud, longitud] de Leaflet. */
function aLeaflet(poligonos: Poligonos): [number, number][][][] {
  return poligonos.map((p) => p.map((anillo) => anillo.map(([lon, lat]) => [lat, lon] as [number, number])));
}

/** «domingo 20/12 a las 16:00», en la hora de Tucumán. */
function fechaCorta(iso: string): string {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("es-AR", {
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "America/Argentina/Tucuman",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${partes["weekday"]} ${partes["day"]}/${partes["month"]} a las ${partes["hour"]}:${partes["minute"]}`;
}

/** «jueves 18/12»: el día de la orden es una fecha sin hora. */
function diaCorto(iso: string): string {
  const [a, m, d] = iso.split("-").map(Number);
  const dia = new Date(Date.UTC(a!, m! - 1, d!, 12)).toLocaleDateString("es-AR", {
    weekday: "long",
    timeZone: "UTC",
  });
  return `${dia} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
}

export function MapaZonas({
  zonas,
  pedidos,
  pedidosSinPunto,
}: {
  zonas: readonly ZonaDelMapa[];
  pedidos: readonly PedidoDelMapa[];
  pedidosSinPunto: number;
}) {
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaLeaflet | null>(null);
  const capaBarrios = useRef<LayerGroup | null>(null);
  const capaDistritos = useRef<LayerGroup | null>(null);
  const capaPedidos = useRef<LayerGroup | null>(null);
  const [verBarrios, setVerBarrios] = useState(false);
  const [verDistritos, setVerDistritos] = useState(false);
  const [verPedidos, setVerPedidos] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Las zonas con forma, leídas una vez. Las inactivas no cuentan: el bot
  // tampoco las usa.
  const conForma = zonas
    .map((z, i) => ({ ...z, color: COLORES[i % COLORES.length]!, poligonos: leerGeometria(z.poligono) }))
    .filter((z) => z.activa);
  const colorDe = new Map(conForma.map((z) => [z.nombre, z.color]));

  // El mapa, las zonas y el clic. Se arma una vez por juego de datos.
  useEffect(() => {
    let cancelado = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelado || !contenedor.current) return;

      const m = L.map(contenedor.current, { center: CENTRO, zoom: 13, scrollWheelZoom: true });
      mapa.current = m;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);

      const limites = L.latLngBounds([]);
      for (const z of conForma) {
        if (!z.poligonos) continue;
        const capa = L.polygon(aLeaflet(z.poligonos), {
          color: z.color,
          weight: 2,
          fillColor: z.color,
          fillOpacity: 0.15,
        }).addTo(m);
        capa.bindTooltip(z.nombre, { sticky: true });
        limites.extend(capa.getBounds());
      }
      if (limites.isValid()) m.fitBounds(limites, { padding: [20, 20] });

      // Tocar el mapa dice en qué zona, barrio y distrito cae ese punto, con
      // las reglas del bot. La primera vez espera a que bajen las capas.
      const zonasDelBot = conForma.flatMap((z) => (z.poligonos ? [{ ...z, poligonos: z.poligonos }] : []));
      m.on("click", (e) => {
        const punto = { lat: e.latlng.lat, lon: e.latlng.lng };
        const zona = zonaDelPunto(punto, zonasDelBot);
        void Promise.all([cargarCapa("barrios"), cargarCapa("distritos")])
          .then(
            ([barrios, distritos]) => [
              lugarDelPunto(punto, barrios.lugares)?.nombre ?? null,
              lugarDelPunto(punto, distritos.lugares)?.nombre ?? null,
            ],
            // Sin las capas, el globo dice la zona igual.
            () => [null, null],
          )
          .then(([barrio, distrito]) => {
            if (mapa.current !== m) return;
            const territorio = [
              ...(barrio ? [`Barrio ${barrio}`] : []),
              ...(distrito ? [distrito] : []),
            ];
            const contenido = zona
              ? globo(zona.nombre, [
                  `Días de carga: ${zona.dias}`,
                  ...(zona.horaSacar ? [`Se sacan a las ${zona.horaSacar}`] : []),
                  ...territorio,
                ])
              : globo("Fuera de las zonas", [
                  "Un pedido de acá no tiene día de carga: Migue lo confirma con el plazo desde el pedido.",
                  ...territorio,
                ]);
            L.popup().setLatLng(e.latlng).setContent(contenido).openOn(m);
          });
      });

      capaPedidos.current = L.layerGroup().addTo(m);
    })().catch(() => setError("No pude cargar el mapa. Probá recargar la página."));

    return () => {
      cancelado = true;
      mapa.current?.remove();
      mapa.current = null;
      capaBarrios.current = null;
      capaDistritos.current = null;
      capaPedidos.current = null;
    };
    // Las zonas vienen del servidor y no cambian mientras la pantalla está abierta.
  }, [zonas]);

  // Los pedidos en curso, como puntos del color de su zona.
  useEffect(() => {
    let cancelado = false;
    (async () => {
      const L = await import("leaflet");
      // Espera a que el primer efecto haya armado el mapa.
      for (let i = 0; i < 50 && !capaPedidos.current && !cancelado; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const capa = capaPedidos.current;
      if (cancelado || !capa) return;
      capa.clearLayers();
      if (!verPedidos) return;
      for (const p of pedidos) {
        const color = (p.zona && colorDe.get(p.zona)) || "#5c7568";
        L.circleMarker([p.lat, p.lon], {
          radius: 6,
          color: "#ffffff",
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.95,
          // Sin esto el clic sube al mapa, que abre el globo de la zona y
          // cierra el del pedido: no se ve ninguno de los dos.
          bubblingMouseEvents: false,
        })
          .bindPopup(
            globo(p.tipo, [
              p.direccion,
              p.zona ? nombreDeZona(p.zona) : "Sin zona: el punto cae fuera de las zonas",
              ...(p.barrio ? [`Barrio ${p.barrio}`] : []),
              ...(p.distrito ? [`Distrito ${p.distrito}`] : []),
              ...(p.diaCarga ? [`Orden del ${diaCorto(p.diaCarga)}`] : []),
              ...(p.vence ? [`Vence el ${fechaCorta(p.vence)}`] : []),
            ]),
          )
          .addTo(capa);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [pedidos, verPedidos]);

  // Los barrios y los distritos: se bajan la primera vez que alguien los pide.
  useEffect(
    () =>
      alternarCapa(capaBarrios, verBarrios, "barrios", {
        color: "#3c5349",
        weight: 0.8,
        fillOpacity: 0,
        dashArray: "3 3",
      }),
    [verBarrios],
  );
  useEffect(
    () =>
      alternarCapa(capaDistritos, verDistritos, "distritos", {
        color: "#7a5cc2",
        weight: 1.6,
        fillOpacity: 0,
      }),
    [verDistritos],
  );

  /**
   * Prende o apaga una capa del territorio. Devuelve la limpieza del efecto:
   * si se apaga antes de que termine de bajar, no se agrega.
   */
  function alternarCapa(
    referencia: { current: LayerGroup | null },
    ver: boolean,
    nombre: NombreCapa,
    estilo: { color: string; weight: number; fillOpacity: number; dashArray?: string },
  ): () => void {
    let cancelado = false;
    (async () => {
      const m = mapa.current;
      if (!m) return;
      if (!ver) {
        referencia.current?.remove();
        return;
      }
      const L = await import("leaflet");
      if (!referencia.current) {
        const capa = await cargarCapa(nombre);
        if (cancelado) return;
        referencia.current = L.geoJSON(capa.datos as Parameters<typeof L.geoJSON>[0], {
          style: estilo,
          onEachFeature: (f, c) => {
            const n = (f.properties as { nombre?: string } | null)?.nombre;
            if (n) c.bindTooltip(n, { sticky: true });
          },
          // Tocables para mostrar el nombre. El clic sigue llegando al mapa
          // (Leaflet lo propaga por defecto), así que adentro de un barrio
          // también se ve la zona del punto.
          interactive: true,
        });
      }
      if (!cancelado && mapa.current) referencia.current.addTo(mapa.current);
    })().catch(() => setError(`No pude cargar los ${nombre}.`));
    return () => {
      cancelado = true;
    };
  }

  const sinForma = zonas.filter((z) => z.activa && !leerGeometria(z.poligono));

  return (
    <>
      {sinForma.length > 0 && (
        <div className="aviso atencion">
          {sinForma.map((z) => z.nombre).join(", ")}{" "}
          {sinForma.length === 1 ? "no tiene" : "no tienen"} forma cargada: Migue no puede ubicar a
          ningún vecino ahí. Si es toda la ciudad, falta aplicar la migración 045 en Supabase.
        </div>
      )}
      {error && <div className="aviso mal">{error}</div>}

      <div className="mapa-controles">
        <label>
          <input type="checkbox" checked={verPedidos} onChange={(e) => setVerPedidos(e.target.checked)} />{" "}
          Pedidos en curso ({pedidos.length})
        </label>
        <label>
          <input type="checkbox" checked={verBarrios} onChange={(e) => setVerBarrios(e.target.checked)} />{" "}
          Barrios
        </label>
        <label>
          <input type="checkbox" checked={verDistritos} onChange={(e) => setVerDistritos(e.target.checked)} />{" "}
          Distritos
        </label>
      </div>

      <div ref={contenedor} className="mapa-zonas" role="region" aria-label="Mapa de las zonas de recolección" />

      <ul className="mapa-leyenda">
        {conForma.map((z) => (
          <li key={z.id}>
            <span className="muestra" style={{ background: z.color }} aria-hidden />
            <strong>{z.nombre}</strong>: {z.dias || "sin días cargados"}
            {z.horaSacar ? `, se sacan a las ${z.horaSacar}` : ""}
          </li>
        ))}
      </ul>

      {pedidosSinPunto > 0 && (
        <p className="bajada">
          {pedidosSinPunto === 1
            ? "Hay 1 pedido en curso sin ubicación en el mapa"
            : `Hay ${pedidosSinPunto} pedidos en curso sin ubicación en el mapa`}
          : la dirección no se encontró, era una esquina o una descripción, o el pedido es de
          antes de que Migue buscara las direcciones. Están en Pedidos y reclamos.
        </p>
      )}
    </>
  );
}
