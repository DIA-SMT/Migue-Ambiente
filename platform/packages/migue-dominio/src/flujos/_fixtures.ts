/**
 * Fixtures compartidos por los tests de flujos.
 *
 * No se llama `*.test.ts` a propósito: `node --test` descubre por ese sufijo y
 * esto no es una suite, es utilería.
 *
 * El catálogo replica lo que siembran las migraciones 008 y 010, así que un
 * test que pasa acá describe el comportamiento con los datos reales.
 */
import type {
  Catalogo,
  PuntoVerde,
  RespuestaFija,
  ZonaRecoleccion,
} from "../datos/catalogo.ts";
import type { ReglaExclusion } from "../reglas/exclusiones.ts";
import type { LimiteVolumen } from "../reglas/volumen.ts";
import type { MensajeEntrante, MediaEntrante, VeredictoFoto } from "../mensajeria.ts";
import { avanzarFlujo, iniciarFlujo } from "./motor.ts";
import type { ContextoFlujo, DatosFlujo, DefinicionFlujo, Efecto, EstadoFlujo } from "./tipos.ts";

/** Como quedaron con la 051: todo lo que se pasa lo ve un asesor. */
export const LIMITES_PRUEBA: LimiteVolumen[] = [
  {
    categoria: "escombros",
    etiqueta: "Escombros / Material de construcción",
    limiteValor: 7,
    limiteUnidad: "bolsas",
    pesoMaxBolsaKg: 15,
    accionAlExceder: "derivar_a_asesor",
    textoExceso:
      "Tu pedido excede el límite del servicio gratuito. Retiraremos hasta el máximo permitido.",
    palabras: ["escombro", "escombros", "ladrillo", "cascote", "cemento", "obra"],
    activo: true,
  },
  {
    categoria: "poda",
    etiqueta: "Restos de Poda / Ramas",
    limiteValor: 10,
    limiteUnidad: "bolsas",
    pesoMaxBolsaKg: null,
    accionAlExceder: "derivar_a_asesor",
    textoExceso: null,
    palabras: ["poda", "rama", "ramas", "pasto", "hoja", "hojas"],
    activo: true,
  },
  {
    categoria: "voluminosos",
    etiqueta: "Voluminosos",
    limiteValor: 2,
    limiteUnidad: "unidades",
    pesoMaxBolsaKg: null,
    accionAlExceder: "derivar_a_asesor",
    textoExceso: null,
    // «ramas enfardadas» va acá y no en poda: la spec pone «Otros (Muebles,
    // chatarra, ramas enfardadas)». Un fardo no se mide en bolsas. Ver la
    // migración 034.
    palabras: [
      "mueble",
      "muebles",
      "sillon",
      "colchon",
      "heladera",
      "tarima",
      "ramas enfardadas",
      "rama enfardada",
      "enfardadas",
      "fardo",
      "fardo de ramas",
      "fardos de ramas",
    ],
    activo: true,
  },
  {
    // La 045: del bot de WhatsApp del área. Sin palabras, sólo por el botón.
    categoria: "otro",
    etiqueta: "Otro tipo de residuo",
    limiteValor: 5,
    limiteUnidad: "bolsas",
    pesoMaxBolsaKg: null,
    accionAlExceder: "derivar_a_asesor",
    textoExceso: null,
    palabras: [],
    activo: true,
  },
];

/**
 * Los mismos, con las reglas de antes de la 051: el área puede volver a ellas
 * desde Reglas, así que el código que las atiende tiene que seguir andando.
 */
export const LIMITES_CON_RETIRO_PARCIAL: LimiteVolumen[] = LIMITES_PRUEBA.map((l) => ({
  ...l,
  limiteValor: l.categoria === "escombros" ? 5 : l.categoria === "poda" ? 10 : 1,
  limiteUnidad: l.categoria === "voluminosos" || l.categoria === "otro" ? "m3" : "bolsas",
  accionAlExceder: "parcial_con_ticket",
}));

const PUNTOS: PuntoVerde[] = [
  { id: "1", nombre: "PV Lamadrid", direccion: "Lamadrid 3700", tipo: "contenedor", horario: "24 hs", materiales: ["reciclables"], observaciones: null, orden: 10 },
  { id: "2", nombre: "PV Viamonte", direccion: "Viamonte e Italia", tipo: "contenedor", horario: "24 hs", materiales: ["reciclables"], observaciones: null, orden: 20 },
];

// Los días son los de la migración 036, no los de la spec: Norte carga lunes,
// MIÉRCOLES y viernes. Con «martes» —lo que decía el Anexo de Datos— el martes
// quedaba en las dos zonas y el miércoles en ninguna.
//
// Los polígonos son dos rectángulos, uno arriba del otro, con el borde en la
// latitud -26.82: alcanzan para probar la lógica sin cargar los 250 vértices
// del mapa real. Los puntos de abajo caen uno en cada zona.
const rectangulo = (norte: number, sur: number) =>
  [[[[-65.26, norte], [-65.17, norte], [-65.17, sur], [-65.26, sur], [-65.26, norte]] as const]] as const;

export const PUNTO_NORTE = { lat: -26.81, lon: -65.21 } as const;
export const PUNTO_SUR = { lat: -26.84, lon: -65.22 } as const;
/** Fuera de las zonas y también fuera de la ciudad: al norte, ya en otro municipio. */
export const PUNTO_FUERA = { lat: -26.7, lon: -65.21 } as const;
/**
 * De la ciudad —cae en el distrito 20 de la capa de CIMBA— pero fuera de las
 * dos zonas de prueba. Desde las correcciones del área del 21/12/2026 un pin
 * fuera de la ciudad no se acepta, así que «fuera de las zonas» se prueba con
 * éste.
 */
export const PUNTO_SIN_ZONA = { lat: -26.875, lon: -65.21 } as const;

const ZONAS: ZonaRecoleccion[] = [
  {
    id: "1",
    nombre: "Zona Norte",
    dias: ["lunes", "miercoles", "viernes"],
    horaSacar: "14:30 hs",
    observaciones: null,
    poligonos: rectangulo(-26.79, -26.82),
  },
  {
    id: "2",
    nombre: "Zona Sur",
    dias: ["martes", "jueves", "sabado"],
    horaSacar: "14:30 hs",
    observaciones: null,
    poligonos: rectangulo(-26.82, -26.87),
  },
];

const REGLAS: ReglaExclusion[] = [
  {
    id: "1",
    nombre: "Fuga de gas",
    palabras: ["gas", "olor a gas"],
    organismo: "Naturgy / Gasnor",
    respuesta:
      "Si sentís olor a gas, alejate del lugar y no acciones interruptores. Este tipo de reclamo no corresponde a la competencia municipal: comunicate de inmediato con Naturgy o Gasnor.",
    accion: "derivar",
    prioridad: 10,
    activa: true,
  },
];

/** Textos como los siembra la migración 008, con marcadores donde corresponde. */
const TEXTOS = new Map<string, string>([
  // Textuales de la migración 008. El fixture espeja producción: si divergen,
  // un test verde no dice nada sobre lo que va a recibir el vecino.
  // Sólo la presentación, como la dejó la 038. Antes enumeraba en prosa las
  // cuatro cosas que Migue hace y el menú de abajo las repetía como seis
  // opciones, así que el vecino leía lo mismo dos veces y se le preguntaba qué
  // necesitaba otras dos.
  ["bienvenida", "Hola, soy Migue Ambiente 🌱, de la Municipalidad de San Miguel de Tucumán."],
  // Una sola línea, sin la lista numerada. La 020 le quitó los números porque el
  // menú ahora se manda con opciones de verdad —botones en Telegram— y tener los
  // números en el texto ADEMÁS de los botones hacía que el vecino escribiera «3»
  // refiriéndose a un orden distinto al de las opciones reales. La 038 le sumó
  // el aviso de que puede escribir sin elegir nada, que es lo que decía la 008 y
  // se había perdido al quitarle los números.
  [
    "menu_principal",
    "¿Con qué necesitás que te ayude? Elegí una de estas opciones, o escribime directamente lo que necesitás.",
  ],
  // La invitación a escribir cuando elige «Otra consulta» (038). El vecino que
  // toca ese botón todavía no preguntó nada: antes de esto el bot buscaba el id
  // interno «consulta_libre» en el corpus y le contestaba que no tenía esa
  // información.
  [
    "consulta_invitacion",
    "Dale, escribime tu consulta y te busco la información. Puede ser sobre horarios de recolección, Puntos Verdes, reciclado o cualquier otro tema de Ambiente.",
  ],
  // Lo que se contesta en WhatsApp cuando la atención pasa en el chat web (041).
  [
    "invitacion_al_chat",
    "¡Hola! Soy Migue Ambiente 🌱\n\nTe atiendo en nuestro chat web: ahí podés hacer consultas, pedir un retiro o avisar que no pasó el camión.\n\nTocá el botón y empezamos.",
  ],
  // Los tres del voto (022). Los dos últimos son opcionales: vaciarlos desde el
  // panel apaga la respuesta de Migue al voto sin dejar de registrarlo.
  ["seguimiento_tras_responder", "¿Te sirvió esta respuesta?"],
  ["voto_gracias_util", "¡Buenísimo! Cualquier otra cosa que necesites, escribime."],
  [
    "voto_pedir_detalle",
    "Gracias por decirme, me ayuda a mejorar. ¿Qué te falta saber? " +
      "Si querés no me contestes, ya lo registré.",
  ],
  [
    "sin_respuesta",
    "No tengo esa información con la certeza suficiente para respondértela. Ya la registré para que el equipo de Ambiente la revise.",
  ],
  ["fuera_de_alcance", "Te informamos que ese tipo de reclamo no corresponde a la competencia municipal."],
  [
    "retiro_requisitos",
    "Para gestionar este pedido especial necesito una foto y tu dirección exacta.\n\n⚠️ Regla de Oro: NO saques los residuos a la vereda todavía.",
  ],
  ["retiro_pedir_foto", "Por favor, enviame ahora la foto de los residuos."],
  ["retiro_foto_faltante", "Necesito una imagen para coordinar el retiro."],
  ["retiro_pedir_tipo", "¿Qué tipo de residuo es y qué cantidad aproximada?"],
  // Textual de la 043, que le sumó la ubicación de Google Maps a la de la 008.
  [
    "retiro_pedir_direccion",
    "Indicame la Dirección Exacta (Calle y Número) y entre qué calles se encuentra. Si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps.",
  ],
  [
    "retiro_confirmacion",
    "✅ Solicitud registrada. {empresa} tiene un plazo de hasta {plazo} (vence el {vencimiento}).\n\nNo saques los residuos hasta que te confirmemos.",
  ],
  // Textual de la migración 043 (antes, 008). Importa que sea textual justo
  // acá: este es el mensaje que PROMETE tres datos. El fixture prometía dos, así
  // que ningún test podía ver que la foto prometida no se reclamaba nunca.
  [
    "reclamo_diagnostico",
    "Para verificar el recorrido del camión necesito tres cosas:\n\n" +
      "- Tu dirección exacta (si tu calle no tiene nombre ni número, mandame la ubicación de Google Maps)\n" +
      "- Una foto de la basura no recolectada (opcional, pero ayuda)\n" +
      "- ¿Desde cuándo no pasa el servicio?",
  ],
  // Textual de la migración 011. El fixture tiene que espejar producción: si
  // divergen, un test verde no dice nada sobre lo que va a recibir el vecino.
  [
    "reclamo_confirmacion",
    "Reclamo generado para {direccion}. Verificaremos el GPS del interno. Si hubo una falla, {empresa} tiene {plazo} para normalizar el servicio.",
  ],
  ["educa_requisitos", "Necesito nombre de la institución, dirección, responsable y cantidad de alumnos."],
  ["transforma_requisitos", "Necesito la dirección exacta y fotos de la zona."],
  [
    "separa_info",
    "El servicio SEPARÁ pasa los Miércoles y Sábados de 09 a 12 hs (dentro de las 4 avenidas). Dejá tus reciclables limpios y secos.",
  ],
  // Las tres de abajo FALTABAN, y faltar acá no es un detalle: el código que las
  // lee no se ejecuta nunca en la suite, así que un cambio de comportamiento ahí
  // pasa sin que nada lo note. Ya ocurrió con `seguimiento_tras_responder`: se
  // cambió el «¿te sirvió?» de texto suelto a dos botones y los 360 tests
  // siguieron verdes porque el bloque entero era inalcanzable.
  //
  // `catalogo.claves.test.ts` compara este mapa contra las claves de las
  // migraciones y falla si vuelve a faltar alguna.
  [
    "separa_fuera_de_avenidas",
    "Tu domicilio está fuera de las 4 avenidas. Para coordinar el retiro necesito: tu nombre, teléfono, dirección exacta, una foto de los reciclables limpios, qué materiales son y en qué franja horaria estás.",
  ],
  // Estuvo vacía hasta la migración 036, cuando apareció la URL del mapa en el
  // bot propio del área. El fixture espeja la base: ahora que en producción hay
  // texto, dejarlo vacío acá haría que la suite midiera un mensaje que el
  // vecino sí recibe. La rama vacía se prueba armando el catálogo a mano, en
  // `reclamoRecoleccion.test.ts`.
  [
    "reclamo_info_turnos",
    "Mientras tanto podés confirmar qué día y en qué turno le toca a tu domicilio:\nhttps://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/\n\nSi era sólo eso, escribime «cancelar» y no genero ningún reclamo.",
  ],
  // La encuesta al terminar un trámite. Pregunta por el PROCESO, no por el
  // contenido: un pulgar abajo acá se arregla cambiando los pasos del flujo,
  // no escribiendo una respuesta mejor.
  ["seguimiento_tras_tramite", "¿Te resultó fácil hacer el pedido?"],
  ["encuesta_cierre", "¿Pudiste resolver lo que necesitabas?"],
  [
    "voto_tramite_detalle",
    "Gracias por decirme. ¿Qué te resultó complicado? Con eso podemos simplificarlo." +
      "\n\nSi querés no me contestes, ya lo registré.",
  ],
  // El aviso de lo que el reclamo no pudo cargar (migración 033). TEXTUALES de
  // la migración: si el fixture dijera algo distinto, la suite mediría un
  // mensaje que ningún vecino recibe.
  ["pedido_pendientes", "Quedó registrado sin {faltante}."],
  ["dato_foto_reclamo", "una foto de la basura sin recolectar"],
  ["dato_dias", "desde cuándo no pasa el camión"],
  // Textual de la 046: cuando ya dijo dónde al pedir el reclamo.
  [
    "reclamo_completar",
    "Anoté el lugar: {direccion}. Para completar el reclamo, ¿me pasás {faltante}? Si no tenés, contestame igual y lo registro con lo que hay.",
  ],
  ["despedida", "¡De nada! Cualquier otra cosa, escribime."],
  // La derivación a Migue, el asistente general del municipio. Con el marcador
  // {migue}, que sale de `configuracion.enlace_migue`.
  [
    "derivar_a_migue",
    "Eso no lo atiende la Secretaría de Ambiente, pero no te quedes sin respuesta: escribile a Migue, el asistente general de la Municipalidad." +
      "\n\n{migue}",
  ],
  // La confirmación del pedido de asesor (migración 037). TEXTUAL de la
  // migración. La respuesta del equipo llega por el mismo chat: en Telegram no
  // se pide teléfono.
  [
    "asesor_confirmacion",
    "Listo, ya le avisé al equipo de Ambiente: una persona va a ver tu pedido y te responden por acá en el horario de atención. Si mientras tanto necesitás otra cosa, escribime.",
  ],
  // La repregunta de la foto (migración 037). Con {detalle} del modelo de visión.
  [
    "retiro_foto_no_corresponde",
    "Mirá, en la foto no llego a ver residuos: {detalle}.\n\n¿Podés mandar otra donde se vea lo que hay que retirar? Si es la única que tenés, mandámela de nuevo y sigo igual.",
  ],
  // Basurales y la ubicación de Google Maps (043). TEXTUALES de la migración.
  [
    "basural_pedir_ubicacion",
    "Para que una cuadrilla lo encuentre necesito saber dónde está: una esquina (por ejemplo, 9 de Julio y Matheu), calle y altura, o la ubicación de Google Maps. Si tenés una foto del lugar, mandala también.",
  ],
  [
    "basural_pedir_foto",
    "¿Tenés una foto del lugar? Ayuda al equipo a saber qué hace falta para limpiarlo. Si no tenés, escribí «sin foto» y lo registro igual.",
  ],
  [
    "basural_confirmacion",
    "✅ Listo, registré el aviso del basural en {direccion}. El equipo de Ambiente lo va a revisar para programar la limpieza.",
  ],
  [
    "ubicacion_sin_direccion",
    "No hay problema. Mandame la ubicación del lugar: {como} Si no podés, contame cómo llegar: el barrio y algo que esté cerca, como una escuela, una plaza o un negocio.",
  ],
  [
    "ubicacion_sin_salida",
    "No te preocupes: registré tu pedido y le avisé a una persona del equipo de Ambiente para que te ayude a ubicar el lugar. Te responden por este chat en el horario de atención.",
  ],
  [
    "reclamo_foto_parece_basural",
    "En la foto veo {detalle}. Eso parece un basural o volcadero, y no la basura de tu casa sin retirar. ¿Qué querés reportar?",
  ],
  // Las reglas del bot viejo del área y la zona del pedido (045). TEXTUALES de
  // la migración.
  [
    "retiro_confirmacion_zona",
    "✅ Solicitud registrada.\n\n📍 {direccion} está en {zona}.\n📋 Tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.\n\nCuando pase el servicio, escribime «listo» ✅",
  ],
  [
    "retiro_otro_aviso",
    "Para «otro tipo de residuo», el retiro es de hasta {limite}. Si es más, te contacta un asesor. No incluye lo que necesite equipamiento especial para cargarlo.",
  ],
  // Los de la 051: el retiro que pasa a un asesor, y su respuesta.
  [
    "retiro_pedir_presentacion",
    "¿Está en bolsas o suelto?",
  ],
  [
    "retiro_pedir_cantidad_suelto",
    "¿Cuánto es, más o menos? Decilo como te salga: por ejemplo «una carretilla» o «media camioneta».",
  ],
  [
    "retiro_pasa_al_asesor",
    "Este retiro lo tiene que ver un asesor del área. Te pido un par de datos más, así le llega completo.",
  ],
  [
    "retiro_asesor_confirmacion",
    "✅ Listo, le pasé tu pedido a un asesor.\n\n👤 Un asesor se va a comunicar con vos.\n\n⚠️ Mientras tanto, NO saques los residuos a la vereda.",
  ],
  [
    "retiro_asesor_volver_al_chat",
    "💬 Si te contesta por acá, vas a ver la respuesta cuando vuelvas a entrar a este chat desde el mismo navegador, dentro de los próximos 30 días.",
  ],
  [
    "retiro_pedir_mail",
    "Si querés, dejame un mail para que el asesor también te pueda escribir ahí. Si preferís no darlo, tocá «Seguir sin mail».",
  ],
  [
    "retiro_mail_no_valido",
    "No me quedó claro el mail. Escribilo así: nombre@ejemplo.com. O tocá «Seguir sin mail».",
  ],
  [
    "asesor_respuesta",
    "👤 Te responde el equipo de Ambiente:\n\n{respuesta}",
  ],
  [
    "asesor_fuera_de_horario",
    "Gracias por escribirnos 🙏 En este momento estamos fuera del horario de atención con asesores, que es {horario}. Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.",
  ],
  // 052: el aviso del pedido en curso, el mapa y la corrección de la dirección.
  ["pedido_activo_aviso", "📌 Tenés un pedido en curso: {pedido} en {direccion}{cuando}."],
  [
    "ubicacion_no_encontrada",
    "No encontré esa dirección en el mapa: {direccion}.\n\n📍 ¿Me mandás tu ubicación? Para mandarla, {como}\n\n✏️ Si la escribiste mal, mandámela de nuevo.",
  ],
  [
    "correccion_pedir_direccion",
    "✏️ Tu pedido tiene esta dirección: {direccion}.\n\n¿Cuál es la correcta? Calle y altura, una esquina, o la ubicación de Google Maps.",
  ],
  ["correccion_confirmacion", "✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion}{orden}"],
  [
    "correccion_confirmacion_zona",
    "✅ Listo, corregí la dirección de tu pedido.\n\n📍 {direccion} está en {zona}.\n📋 Ahora tu pedido entra en la orden del {dia_carga}. Ese día sacá los residuos a la vereda a las {hora_sacar}.\n⏱️ Plazo máximo: {vencimiento}.",
  ],
  ["correccion_sin_cambios", "Tu pedido sigue en curso, con la dirección que tenía: {direccion}."],
  [
    "correccion_sin_pedido",
    "Ese pedido ya no está en curso, así que no le puedo cambiar la dirección. Si necesitás otro retiro, escribime «hola» y lo cargamos.",
  ],
  [
    "correccion_en_tramite",
    "Primero terminemos lo que estamos haciendo. Si preferís dejarlo, escribí «cancelar», y después volvé a tocar «Corregir la dirección».",
  ],
  [
    "correccion_no_se_pudo",
    "No pude cambiar la dirección de tu pedido 😕 Ya le pasé la nueva al equipo de Ambiente: una persona lo revisa y te responde por este chat.",
  ],
  ["pedido_activo_menu", "Tenés un pedido en curso: {tipo} en {direccion}. ¿Qué necesitás?"],
  [
    "pedido_activo_detalle",
    "📋 {tipo}\n📍 {direccion}\n{orden}⏱️ Plazo máximo: {vencimiento}\n\nCuando pase el servicio, escribime «listo» ✅",
  ],
  [
    "seguimiento_plazo_pregunta",
    "Hola 👋 El plazo de tu pedido ({tipo} en {direccion}) venció el {vencimiento}. ¿El servicio ya se realizó?",
  ],
  [
    "seguimiento_cumplido",
    "¡Muchas gracias por avisarnos! 🙏💚 Nos alegra que el servicio se haya realizado. Cualquier otra cosa que necesites, escribime.",
  ],
  [
    "seguimiento_incumplido",
    "Lamentamos que todavía no se haya hecho 🙏 Ya le avisé al equipo de Ambiente: una persona va a tomar tu caso y te responde por este chat.",
  ],
  ["arrojo_pedir_tipo", "Contame, ¿quién estaba tirando la basura?"],
  [
    "arrojo_pedir_foto_vehiculo",
    "📸 Mandame una foto del vehículo donde se lea la patente. La necesitamos para poder hacer la multa.",
  ],
  [
    "arrojo_pedir_foto_persona",
    "📸 Mandame una foto donde se vea a la persona, o la casa o el negocio de donde salió. La necesitamos para poder hacer la multa.",
  ],
  // TEXTUALES de la 053: los avisos sin evidencia clara.
  ["arrojo_recordar_foto", "Me falta la foto 📸 Si la tenés, mandámela. Si no, contame qué viste."],
  [
    "arrojo_foto_no_sirve_vehiculo",
    "En la foto veo {detalle}, y no llego a leer la patente. ¿Tenés otra donde se lea?",
  ],
  [
    "arrojo_foto_no_sirve_persona",
    "En la foto veo {detalle}. ¿Tenés otra donde se vea a la persona, o la casa o el negocio de donde salió?",
  ],
  ["arrojo_aviso_confirmacion", "✅ Registramos tu aviso. Gracias por avisarnos."],
  ["arrojo_pedir_ubicacion", "¿Dónde pasó? Una dirección con altura, una esquina o la ubicación de Google Maps."],
  [
    "arrojo_confirmacion",
    "✅ Registré tu reclamo en {direccion}. El equipo de Ambiente lo va a revisar. Gracias por avisar.",
  ],
  // TEXTUALES de la 050: las correcciones del área del 21/12/2026.
  [
    "ubicacion_altura_exacta",
    "Necesitamos la dirección exacta, con el número de la casa (por ejemplo: Jujuy 4035). Si no sabés el número, indicanos entre qué calles está.",
  ],
  [
    "ubicacion_fuera_de_la_ciudad",
    "La dirección que nos enviaste no pertenece a San Miguel de Tucumán, por eso no podemos cargar el pedido. Te recomendamos comunicarte con el municipio que corresponde a tu domicilio.",
  ],
  [
    "reclamo_domingo",
    "Te informamos que los domingos no hay servicio de recolección. Si el recolector no pasó otro día, contanos qué día fue y lo registramos.\n\nPodés consultar los horarios de tu zona acá:\nhttps://smtendatos.gob.ar/mapa-interactivo-de-recoleccion-de-residuos-por-turno/",
  ],
  [
    "arrojo_pedir_patente",
    "Para poder labrar la multa necesitamos que en la foto se vea la patente del vehículo y que el número se lea con claridad.\n\nEscribinos también la patente. Por ejemplo: AB 123 CD o ABC 123.",
  ],
]);

/**
 * Respuestas fijas: se envían TEXTUALES, sin pasar por el modelo.
 * Para redacción institucional que no se puede parafrasear.
 */
const FIJAS: RespuestaFija[] = [
  {
    id: "f1",
    nombre: "Neumáticos suspendido",
    disparadores: ["neumatico", "cubierta", "llanta"],
    modo: "contiene",
    respuesta:
      "El retiro de neumáticos a domicilio está suspendido. Podés dejarlos en cualquier Punto Verde de contenedor, que funcionan las 24 hs.",
    prioridad: 10,
  },
  {
    id: "f2",
    nombre: "Horario SEPARÁ",
    disparadores: ["separa", "reciclables"],
    modo: "contiene",
    respuesta:
      "El servicio SEPARÁ pasa los Miércoles y Sábados de 09 a 12 hs dentro de las 4 avenidas.",
    prioridad: 50,
  },
];

const CONFIG = new Map<string, unknown>([
  ["sla_horas_habiles", 72],
  ["sla_modo", "dias_habiles"],
  ["sla_sabado_habil", true],
  ["empresa_recoleccion", "Transporte 9 de Julio"],
  ["foto_obligatoria_retiro", true],
  // VACÍO, igual que en producción: hasta que el área cargue el enlace en
  // Reglas el bot no deriva y vuelve a mostrar el menú. Que el fixture arranque
  // vacío hace que las pruebas midan ese camino, que es el que corre hoy.
  ["enlace_migue", ""],
]);

export function catalogoPrueba(sobreescribir: Partial<Catalogo> = {}): Catalogo {
  return {
    configuracion: CONFIG,
    textos: TEXTOS,
    reglasExclusion: REGLAS,
    limitesVolumen: LIMITES_PRUEBA,
    puntosVerdes: PUNTOS,
    zonas: ZONAS,
    respuestasFijas: FIJAS,
    ...sobreescribir,
  };
}

/** Jueves 20/08/2026, 10:00 de Tucumán. Fijo, para que los plazos sean estables. */
export const AHORA = new Date("2026-08-20T13:00:00.000Z");

export function contextoPrueba(catalogo: Catalogo = catalogoPrueba()): ContextoFlujo {
  return { catalogo, ahora: AHORA };
}

// ---------------------------------------------------------------------------
// Simulador de conversación
// ---------------------------------------------------------------------------

export interface Turno {
  readonly texto?: string;
  readonly seleccion?: string;
  readonly imagen?: string;
  /** Lo que la visión falsa dijo de la imagen de este turno. */
  readonly veredicto?: VeredictoFoto;
  /** Un pin compartido: «lat,lon» o «lat,lon,precisión», como lo arma el canal. */
  readonly ubicacion?: string;
  readonly canal?: MensajeEntrante["canal"];
  /**
   * Lo que el mapa dijo del lugar de este turno, como lo deja el orquestador.
   * `consulta` es por defecto el texto del turno. Sin `lat` ni `lon`, el mapa
   * contestó que ese lugar no está; sin `geo`, no se le preguntó.
   */
  readonly geo?:
    | { readonly lat: number; readonly lon: number; readonly consulta?: string }
    | { readonly noEsta: true; readonly consulta?: string };
}

export interface Simulacion {
  readonly estado: EstadoFlujo | null;
  /** Todo lo que el bot dijo, en orden, aplanado. */
  readonly dichos: string[];
  readonly efectos: Efecto[];
  readonly abandonadoPor: string | undefined;
  /** El flujo le pasó la posta a otro (`cambiar_flujo`): a cuál y con qué. */
  readonly cambiarA: { readonly flujo: string; readonly datos: Record<string, unknown> } | undefined;
}

export function entrante(turno: Turno): MensajeEntrante {
  const media: MediaEntrante | null = turno.imagen
    ? { tipo: "imagen", referencia: turno.imagen, mime: "image/jpeg", veredicto: turno.veredicto ?? null }
    : turno.ubicacion
      ? { tipo: "ubicacion", referencia: turno.ubicacion, mime: null }
      : null;
  return {
    canal: turno.canal ?? "telegram",
    canalUsuarioId: "123456",
    nombreUsuario: "Vecino Prueba",
    texto: turno.texto ?? null,
    media,
    seleccion: turno.seleccion ?? null,
    recibidoEn: AHORA,
    ...(turno.geo
      ? {
          geo: {
            consulta: turno.geo.consulta ?? turno.texto ?? "",
            punto: "noEsta" in turno.geo ? null : { lat: turno.geo.lat, lon: turno.geo.lon },
          },
        }
      : {}),
  };
}

/**
 * Corre una conversación completa contra un flujo y devuelve todo lo que pasó.
 *
 * Es lo que hace que un flujo entero se pueda testear sin base de datos, sin
 * Redis y sin Telegram: el motor es un reductor puro y los efectos son datos.
 */
export function simular(
  definicion: DefinicionFlujo,
  turnos: readonly Turno[],
  ctx: ContextoFlujo = contextoPrueba(),
  /**
   * El mensaje con el que el vecino ARRANCÓ el trámite, escrito y no elegido
   * del menú: los flujos con `iniciar` lo leen («hay un basural en 9 de Julio y
   * Matheu» ya trae el lugar).
   */
  primerMensaje?: Turno,
  /** Con qué datos arranca: el pedido en curso, en el menú de `pedidoActivo.ts`. */
  datosIniciales: DatosFlujo = {},
): Simulacion {
  const inicio = iniciarFlujo(
    definicion,
    ctx,
    datosIniciales,
    primerMensaje === undefined ? null : entrante(primerMensaje),
  );
  let estado = inicio.estado;
  const dichos = inicio.salientes.map((m) => m.texto);
  const efectos: Efecto[] = [...inicio.efectos];
  let abandonadoPor: string | undefined;
  let cambiarA: Simulacion["cambiarA"];

  for (const turno of turnos) {
    if (estado === null) break;
    const paso = avanzarFlujo(definicion, estado, entrante(turno), ctx);
    estado = paso.estado;
    dichos.push(...paso.salientes.map((m) => m.texto));
    efectos.push(...paso.efectos);
    if (paso.abandonadoPor) abandonadoPor = paso.abandonadoPor;
    if (paso.cambiarA) cambiarA = paso.cambiarA;
  }

  return { estado, dichos, efectos, abandonadoPor, cambiarA };
}

/** Busca un efecto por tipo. */
export function efectoDe<T extends Efecto["tipo"]>(
  efectos: readonly Efecto[],
  tipo: T,
): Extract<Efecto, { tipo: T }> | undefined {
  return efectos.find((e) => e.tipo === tipo) as Extract<Efecto, { tipo: T }> | undefined;
}

/** ¿Alguno de los mensajes del bot contiene este texto? */
export function dijo(dichos: readonly string[], fragmento: string): boolean {
  return dichos.some((d) => d.toLowerCase().includes(fragmento.toLowerCase()));
}
