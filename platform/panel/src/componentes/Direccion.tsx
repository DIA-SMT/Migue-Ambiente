"use client";

/**
 * Una dirección tal como la dejó el bot, con el mapa a un clic.
 *
 * Desde diciembre de 2026 el bot acepta la ubicación de Google Maps para los
 * vecinos cuya calle no tiene nombre ni altura —lo pidió el área— y la guarda
 * como «Ubicación compartida: https://…». Mostrada como texto, quien despacha
 * la cuadrilla tenía que copiar el enlace a mano.
 *
 * Sólo se vuelve enlace lo que apunta a un servicio de mapas conocido: el texto
 * lo escribió un vecino, y un enlace que diga «Ver en el mapa» y lleve a otro
 * lado es la clase de cosa que alguien del equipo abre sin mirar.
 *
 * Es de cliente por el `onClick` del enlace: la orden del día, que se arma en el
 * servidor, también la usa.
 */
const URL_EN_TEXTO = /https?:\/\/\S+/;

/** Los mismos servicios que el bot reconoce (reglas/ubicacion.ts del dominio). */
const GOOGLE = /^(?:www\.|maps\.)?google\.(?:com(?:\.[a-z]{2})?|[a-z]{2})$/;

function esMapa(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "maps.app.goo.gl" || host === "maps.apple.com") return true;
    if (host === "goo.gl") return u.pathname.startsWith("/maps");
    return GOOGLE.test(host) && (host.startsWith("maps.") || u.pathname.startsWith("/maps"));
  } catch {
    return false;
  }
}

export function Direccion({ texto }: { readonly texto: string | null | undefined }) {
  if (!texto) return <>—</>;
  const m = URL_EN_TEXTO.exec(texto);
  if (m === null || !esMapa(m[0])) return <>{texto}</>;

  const antes = texto
    .slice(0, m.index)
    .replace(/Ubicación compartida:\s*$/i, "")
    .trim();
  const despues = texto.slice(m.index + m[0].length).trim();

  return (
    <>
      {antes !== "" && <>{antes} </>}
      <a
        className="enlace-mapa"
        href={m[0]}
        target="_blank"
        rel="noopener noreferrer"
        // Las filas de la lista abren la ficha al tocarlas; el enlace no.
        onClick={(e) => e.stopPropagation()}
      >
        📍 Ver en el mapa
      </a>
      {despues !== "" && <> {despues}</>}
    </>
  );
}
