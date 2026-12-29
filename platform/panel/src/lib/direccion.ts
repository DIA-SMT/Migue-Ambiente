/**
 * Separa una dirección de su enlace a un mapa.
 *
 * POR QUÉ ESTÁ ACÁ. Vivía en `componentes/Direccion.tsx`, que es de cliente. La
 * orden de servicio en Word se arma en el servidor y necesita lo mismo: saber si
 * lo que dejó el vecino trae un enlace, y si ese enlace es de un mapa. Con dos
 * copias, tarde o temprano una daría por bueno un enlace que la otra no.
 *
 * Sólo se vuelve enlace lo que apunta a un servicio de mapas conocido: el texto
 * lo escribió un vecino, y un enlace que diga «Ver en el mapa» y lleve a otro
 * lado es la clase de cosa que alguien del equipo abre sin mirar.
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

export interface DireccionPartida {
  readonly antes: string;
  /** El enlace al mapa, o null si no trae uno de un servicio conocido. */
  readonly enlace: string | null;
  readonly despues: string;
}

export function partirDireccion(texto: string): DireccionPartida {
  const m = URL_EN_TEXTO.exec(texto);
  if (m === null || !esMapa(m[0])) return { antes: texto, enlace: null, despues: "" };
  return {
    antes: texto
      .slice(0, m.index)
      .replace(/Ubicación compartida:\s*$/i, "")
      .trim(),
    enlace: m[0],
    despues: texto.slice(m.index + m[0].length).trim(),
  };
}
