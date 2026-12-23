"use client";

/**
 * La foto que mandó un vecino, en la ficha de un caso o de un pedido de asesor.
 *
 * El bucket es privado —son fotos de la casa de una persona— así que se pide una
 * URL firmada, y sólo cuando alguien abre la ficha. Está aparte porque son dos
 * pantallas y la parte que se equivoca fácil es la misma: hay un rato en que la
 * foto existe y todavía no se puede mostrar, y decir «sin foto» ahí sería falso.
 */
import { useEffect, useState } from "react";
import { urlDeFoto } from "@/app/casos/acciones";

export function FotoDelVecino({
  ruta,
  referencia,
}: {
  /** Dónde la guardó el worker, o null si todavía no la bajó del canal. */
  readonly ruta: string | null | undefined;
  /** El identificador en el canal: si está, el vecino mandó una foto. */
  readonly referencia: string | null | undefined;
}) {
  const [firmada, setFirmada] = useState<{ ruta: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!ruta) return;
    let vigente = true;
    void urlDeFoto(ruta).then((url) => {
      if (vigente) setFirmada({ ruta, url });
    });
    return () => {
      vigente = false;
    };
  }, [ruta]);

  if (ruta) {
    if (firmada?.ruta !== ruta) return <p className="ayuda">Cargando la foto…</p>;
    if (firmada.url === null) {
      return <p className="ayuda">No pude abrir la foto. Cerrá la ficha y volvé a abrirla.</p>;
    }
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={firmada.url}
        alt="Foto que mandó el vecino"
        style={{ maxWidth: "100%", borderRadius: 10, marginTop: 8 }}
      />
    );
  }
  if (referencia) {
    return (
      <p className="ayuda">
        El vecino mandó una foto y el worker todavía no la guardó. Si pasaron más de unos minutos, es
        probable que el canal ya no la tenga.
      </p>
    );
  }
  return <p className="ayuda">Sin foto.</p>;
}
