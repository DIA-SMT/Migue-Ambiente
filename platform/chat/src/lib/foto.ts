/**
 * La foto, lista para mandar.
 *
 * Se achica ACÁ y no en el servidor: una foto de celular pesa 5 MB y el vecino
 * la está mandando desde la vereda con datos. A 1600 px se sigue viendo lo que
 * hay que retirar y pesa diez veces menos. De paso se vuelve a dibujar entera,
 * así que no viajan los datos ocultos que le pone la cámara, como la ubicación.
 */
const LADO_MAXIMO = 1600;
const LADO_MINIATURA = 480;

export interface FotoLista {
  readonly archivo: Blob;
  /** Chica y en texto: es la que se guarda con la charla. */
  readonly miniatura: string;
  /** La entera, para la vista previa. Hay que soltarla con `revokeObjectURL`. */
  readonly vista: string;
}

function dibujar(imagen: ImageBitmap, lado: number): HTMLCanvasElement {
  const escala = Math.min(1, lado / Math.max(imagen.width, imagen.height));
  const lienzo = document.createElement("canvas");
  lienzo.width = Math.max(1, Math.round(imagen.width * escala));
  lienzo.height = Math.max(1, Math.round(imagen.height * escala));
  const pincel = lienzo.getContext("2d")!;
  // JPEG no tiene transparencia: sin este fondo, un PNG recortado sale negro.
  pincel.fillStyle = "#fff";
  pincel.fillRect(0, 0, lienzo.width, lienzo.height);
  pincel.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
  return lienzo;
}

/** Lanza si el archivo no es una imagen que este navegador sepa abrir. */
export async function prepararFoto(elegida: File): Promise<FotoLista> {
  const imagen = await createImageBitmap(elegida);
  try {
    const archivo = await new Promise<Blob | null>((listo) =>
      dibujar(imagen, LADO_MAXIMO).toBlob(listo, "image/jpeg", 0.85),
    );
    if (archivo === null) throw new Error("no se pudo convertir la foto");
    return {
      archivo,
      miniatura: dibujar(imagen, LADO_MINIATURA).toDataURL("image/jpeg", 0.65),
      vista: URL.createObjectURL(archivo),
    };
  } finally {
    imagen.close();
  }
}
