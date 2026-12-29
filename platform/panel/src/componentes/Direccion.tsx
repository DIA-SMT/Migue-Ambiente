"use client";

import { partirDireccion } from "@/lib/direccion";

/**
 * Una dirección tal como la dejó el bot, con el mapa a un clic.
 *
 * Desde diciembre de 2026 el bot acepta la ubicación de Google Maps para los
 * vecinos cuya calle no tiene nombre ni altura —lo pidió el área— y la guarda
 * como «Ubicación compartida: https://…». Mostrada como texto, quien despacha
 * la cuadrilla tenía que copiar el enlace a mano.
 *
 * Qué enlaces se aceptan lo decide `lib/direccion.ts`, que también usa la orden
 * de servicio en Word.
 *
 * Es de cliente por el `onClick` del enlace: la orden del día, que se arma en el
 * servidor, también la usa.
 */
export function Direccion({ texto }: { readonly texto: string | null | undefined }) {
  if (!texto) return <>—</>;
  const { antes, enlace, despues } = partirDireccion(texto);
  if (enlace === null) return <>{texto}</>;

  return (
    <>
      {antes !== "" && <>{antes} </>}
      <a
        className="enlace-mapa"
        href={enlace}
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
