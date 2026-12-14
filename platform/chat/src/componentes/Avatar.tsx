import Image from "next/image";

/**
 * El isotipo del municipio sobre blanco, como la foto de una cuenta oficial.
 *
 * Va el escudo y no el personaje de Migue: es lo primero que mira un vecino para
 * saber si el enlace que le llegó es de verdad de la Municipalidad.
 */
export function Avatar({ lado }: { readonly lado: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-white ring-1 ring-black/5"
      style={{ width: lado, height: lado }}
    >
      {/* Al 72 %: más grande, las puntas de las hojas tocan el borde. */}
      <Image src="/marca/muni.png" alt="" width={lado} height={lado} priority className="size-[72%]" />
    </span>
  );
}
