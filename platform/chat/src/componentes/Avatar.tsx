import Image from "next/image";

/**
 * La cara de Migue, recortada del mismo dibujo que saluda en la portada del panel.
 *
 * Sale de `marca/fotos/migue-ambiente-fondo.png`: la cabeza con el sombrero
 * entero, a 336 px para que el avatar grande de «Sobre este chat» (112 px) se vea
 * nítido en pantallas 3x. El fondo es transparente, por eso el blanco detrás.
 *
 * Lo que dice que el enlace es de verdad de la Municipalidad lo siguen diciendo
 * el escudo de la pestaña y el aviso fijo arriba de la charla.
 */
export function Avatar({ lado }: { readonly lado: number }) {
  return (
    <span
      className="block shrink-0 overflow-hidden rounded-full bg-white ring-1 ring-black/5"
      style={{ width: lado, height: lado }}
    >
      <Image src="/marca/migue.webp" alt="" width={lado} height={lado} priority className="size-full object-cover" />
    </span>
  );
}
