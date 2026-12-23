/**
 * Qué texto del bot acepta marcadores, y cuáles.
 *
 * Existe porque `interpolar()` NO se aplica a todos los textos: se llama en los
 * pasos de confirmación de los dos trámites y en el aviso de lo que el reclamo
 * no pudo cargar. Todas las demás claves se leen con `leerTexto()` y se envían sin
 * tocar.
 *
 * Sin esta lista el panel validaba mal, y de la peor forma posible: comprobaba
 * que el marcador estuviera en `marcadores_disponibles` —o sea que el NOMBRE
 * fuera de uno real— pero no que la clave donde se escribió llegara a
 * interpolarse. Escribir «Hola, te contesto en {plazo}» en `bienvenida` se
 * guardaba sin protestar, y el vecino recibía literalmente «te contesto en
 * {plazo}», con las llaves. Peor todavía: la vista previa del panel lo mostraba
 * resuelto, así que daba confianza para guardarlo.
 *
 * Vive en el dominio y no en el panel a propósito. Es una propiedad del CÓDIGO
 * del bot —qué paso llama a `interpolar` y con qué valores— y una copia en el
 * panel se desincronizaría en el primer paso nuevo que interpolara algo. En este
 * proyecto eso ya pasó tres veces: la lista de tipos de trabajo en `cola.ts`, el
 * fixture del catálogo, y la lista de claves que podían ir vacías en el panel.
 *
 * La prueba que lo mantiene honesto no compara contra esta lista —eso sería
 * confirmar mi propia suposición— sino que simula los flujos y verifica que
 * ningún mensaje saliente conserve un `{marcador}` sin resolver.
 */

/** Los cuatro valores que los pasos de confirmación saben resolver. */
export const MARCADORES_DE_CONFIRMACION = [
  "{plazo}",
  "{vencimiento}",
  "{empresa}",
  "{direccion}",
] as const;

/**
 * Por clave de `textos_bot`, los marcadores que el bot va a reemplazar.
 *
 * Una clave ausente significa CERO marcadores: lo que se escriba con llaves le
 * llega al vecino con las llaves.
 */
export const MARCADORES_POR_TEXTO: Readonly<Record<string, readonly string[]>> = {
  // `retiroNoHabitual.ts`, paso de confirmación.
  retiro_confirmacion: MARCADORES_DE_CONFIRMACION,
  // `reclamoRecoleccion.ts`, paso de confirmación.
  reclamo_confirmacion: MARCADORES_DE_CONFIRMACION,
  // `orquestador.ts`, rama de derivación. `{migue}` es el enlace al asistente
  // general del municipio, que sale de `configuracion.enlace_migue`.
  derivar_a_migue: ["{migue}"],
  // `reclamoRecoleccion.ts`, el aviso de lo que quedó sin cargar.
  pedido_pendientes: ["{faltante}"],
  // `reclamoRecoleccion.ts`, cuando ya dijo dónde al pedirlo (046).
  reclamo_completar: ["{direccion}", "{faltante}"],
  // `retiroNoHabitual.ts`, la repregunta cuando la foto no corresponde.
  // `{detalle}` es la explicación del modelo de visión.
  retiro_foto_no_corresponde: ["{detalle}"],
  // `retiroNoHabitual.ts`, al elegir «Otro tipo de residuo»: el límite cargado
  // en Reglas, con su unidad (051).
  retiro_otro_aviso: ["{limite}"],
  // `flujos/asesor.ts`: lo que el asesor escribió en el panel (051).
  asesor_respuesta: ["{respuesta}"],
  // `reclamoBasural.ts`, paso de confirmación: los mismos cuatro que los otros.
  basural_confirmacion: MARCADORES_DE_CONFIRMACION,
  // `reclamoRecoleccion.ts`, la pregunta cuando la foto muestra un volcadero.
  reclamo_foto_parece_basural: ["{detalle}"],
  // `reglas/ubicacion.ts`, para quien no tiene calle ni altura. `{como}` son
  // las instrucciones para mandar la ubicación, que cambian con el canal.
  ubicacion_sin_direccion: ["{como}"],
  // `retiroNoHabitual.ts`, la confirmación cuando se sabe la zona (045). Los
  // cuatro de siempre más la zona, el día de la orden y la hora de sacarlos,
  // que salen de `zonas_recoleccion`.
  retiro_confirmacion_zona: [...MARCADORES_DE_CONFIRMACION, "{zona}", "{dia_carga}", "{hora_sacar}"],
  // `flujos/asesor.ts`. `{horario}` es el de asesores de `configuracion`.
  asesor_fuera_de_horario: ["{horario}"],
  // `flujos/pedidoActivo.ts`, con los datos del pedido en curso. `{orden}` es
  // un renglón entero («📅 Entra en la orden del…») o nada, si no hay día.
  pedido_activo_menu: ["{tipo}", "{direccion}", "{zona}", "{orden}", "{dia_carga}", "{vencimiento}"],
  pedido_activo_detalle: ["{tipo}", "{direccion}", "{zona}", "{orden}", "{dia_carga}", "{vencimiento}"],
  // `flujos/pedidoActivo.ts`, el aviso que acompaña cada respuesta (052).
  // `{cuando}` es «, para el jueves 24/12» o nada, si no hay día o ya pasó.
  pedido_activo_aviso: ["{pedido}", "{direccion}", "{cuando}"],
  // `flujos/ubicacionEnFlujo.ts`, cuando el mapa no la encuentra (052).
  ubicacion_no_encontrada: ["{direccion}", "{como}"],
  // `flujos/corregirDireccion.ts` (052). `{orden}` es un renglón entero («📅
  // Sigue en la orden del…») o nada.
  correccion_pedir_direccion: ["{direccion}"],
  correccion_confirmacion: ["{direccion}", "{orden}"],
  correccion_confirmacion_zona: ["{direccion}", "{zona}", "{dia_carga}", "{hora_sacar}", "{vencimiento}"],
  correccion_sin_cambios: ["{direccion}"],
  // `seguimientoPlazo.ts`, la pregunta cuando vence el plazo.
  seguimiento_plazo_pregunta: ["{tipo}", "{direccion}", "{vencimiento}"],
  // `reclamoArrojo.ts`, paso de confirmación.
  arrojo_confirmacion: ["{direccion}"],
  // Y su paso de la foto: lo que la visión dijo que se ve (053).
  arrojo_foto_no_sirve_vehiculo: ["{detalle}"],
  arrojo_foto_no_sirve_persona: ["{detalle}"],
};

/**
 * Los marcadores que resuelve una RESPUESTA FIJA.
 *
 * Las fijas son otra tabla y otro camino: no se leen con `leerTexto()` sino que
 * las encuentra `buscarRespuestaFija()` por disparador, y se envían textuales
 * sin pasar por el modelo. Por eso tienen su propia lista.
 *
 * Sólo entran valores que salen del CATÁLOGO, o sea de tablas que el área edita
 * desde el panel. `{plazo}` no está y no puede estar: es una fecha calculada
 * contra el momento del pedido, y una fija no tiene pedido del cual calcularla.
 *
 * Esto existe para no duplicar datos. Las tres direcciones de los Puntos Verdes
 * ya viven en la tabla `puntos_verdes`, editable en Reglas; escribirlas también
 * adentro del texto de una fija habría creado dos fuentes de verdad, y el día
 * que cambie un Punto Verde Reglas diría una cosa y el bot otra. Este proyecto
 * ya pagó ese error dos veces.
 *
 * Las FAQs NO interpolan, y la asimetría es a propósito: una fija se envía tal
 * cual y sabemos exactamente qué sale; una FAQ entra al modelo como material y
 * lo que el modelo haga con un `{marcador}` —copiarlo, parafrasearlo, ignorarlo—
 * no está bajo nuestro control.
 */
export const MARCADORES_DE_RESPUESTA_FIJA = [
  "{puntos_verdes}",
  "{plazo_habitual}",
  "{limites}",
  "{zonas}",
  "{empresa}",
] as const;

/**
 * Los marcadores escritos en una respuesta fija que el bot NO va a resolver.
 *
 * Es lo que el panel tiene que rechazar antes de guardar, igual que
 * `marcadoresQueNoSeResuelven` para los textos del bot.
 */
export function marcadoresQueNoResuelveUnaFija(texto: string): string[] {
  const usados = [...texto.matchAll(/\{[a-zA-Z_]+\}/g)].map((m) => m[0]);
  return [
    ...new Set(
      usados.filter((u) => !(MARCADORES_DE_RESPUESTA_FIJA as readonly string[]).includes(u)),
    ),
  ];
}

/** Los marcadores que acepta esta clave. Vacío si no acepta ninguno. */
export function marcadoresDe(clave: string): readonly string[] {
  return MARCADORES_POR_TEXTO[clave] ?? [];
}

/**
 * Los marcadores escritos en un texto que la clave NO va a resolver.
 *
 * Es lo que el panel tiene que rechazar antes de guardar. Devuelve la lista sin
 * repetidos para poder nombrarlos en el mensaje de error.
 */
export function marcadoresQueNoSeResuelven(
  clave: string,
  texto: string,
): string[] {
  const validos = marcadoresDe(clave);
  const usados = [...texto.matchAll(/\{[a-zA-Z_]+\}/g)].map((m) => m[0]);
  return [...new Set(usados.filter((u) => !validos.includes(u)))];
}
