import { redirect } from "next/navigation";
import { clienteServidor, personaActual } from "@/lib/supabase-servidor";
import { Armazon } from "@/componentes/Armazon";
import { Respuestas } from "./Respuestas";
import type { Faq, PreguntaSinResponder, RespuestaFija, TextoBot } from "@/lib/tipos";

export const dynamic = "force-dynamic";

/**
 * Cómo se agrupan las frases fijas del bot.
 *
 * Por flujo y no alfabéticamente: quien viene a corregir el mensaje de
 * confirmación de un retiro quiere ver los otros mensajes de ese mismo flujo al
 * lado, para que el tono no quede desparejo.
 *
 * Toda clave que no esté en ningún grupo cae en «sinAgrupar» y se muestra igual.
 * Eso es a propósito: una clave nueva que alguien agregue por SQL tiene que
 * aparecer en la pantalla sin que haya que tocar este archivo, porque si no
 * queda un mensaje que el bot envía y el panel no muestra.
 */
const GRUPOS: { rotulo: string; explicacion: string; claves: string[] }[] = [
  {
    rotulo: "Primer contacto",
    explicacion: "Lo primero que ve alguien que le escribe a Migue.",
    claves: ["bienvenida", "menu_principal", "invitacion_al_chat"],
  },
  {
    rotulo: "Retiro de residuos no habituales",
    explicacion:
      "Escombros, poda, muebles. El flujo con foto obligatoria. Los límites y lo que hace Migue " +
      "cuando alguien se pasa están en Reglas.",
    claves: [
      "retiro_requisitos",
      "retiro_pedir_tipo",
      "retiro_pedir_presentacion",
      "retiro_pedir_cantidad_suelto",
      "retiro_pedir_foto",
      "retiro_foto_faltante",
      "retiro_pedir_direccion",
      "retiro_otro_aviso",
      "retiro_confirmacion",
      "retiro_confirmacion_zona",
    ],
  },
  {
    rotulo: "Retiro que decide un asesor",
    explicacion:
      "Cuando está suelto, se pasa del límite o la foto no coincide, Migue junta los datos y lo " +
      "deja en «Pedidos de asesor» en vez de cargarlo. El mail se pide sólo en el chat web, y " +
      "vaciar esa pregunta la apaga.",
    claves: [
      "retiro_pasa_al_asesor",
      "retiro_pedir_mail",
      "retiro_mail_no_valido",
      "retiro_asesor_confirmacion",
      "retiro_asesor_volver_al_chat",
    ],
  },
  {
    rotulo: "Reclamo por falta de recolección",
    explicacion: "Cuando el camión no pasó o no llevó la bolsa.",
    claves: [
      "reclamo_diagnostico",
      "reclamo_completar",
      "reclamo_confirmacion",
      "reclamo_info_turnos",
      "reclamo_foto_parece_basural",
      "reclamo_domingo",
    ],
  },
  {
    rotulo: "Aviso de basural o volcadero",
    explicacion:
      "Un lugar donde otros tiran basura o escombros. La foto se pide una vez y no es obligatoria: " +
      "vaciar ese texto saltea el paso.",
    claves: ["basural_pedir_ubicacion", "basural_pedir_foto", "basural_confirmacion"],
  },
  {
    rotulo: "Alguien tira basura",
    explicacion:
      "Un vecino o un vehículo tirando basura en la calle. Con una foto donde se vea quién fue, o " +
      "la patente, se carga el reclamo. Sin ella queda en «Avisos sin evidencia», y al vecino se le " +
      "agradece sin decirle que falta algo.",
    claves: [
      "arrojo_pedir_tipo",
      "arrojo_pedir_foto_vehiculo",
      "arrojo_pedir_foto_persona",
      "arrojo_recordar_foto",
      "arrojo_foto_no_sirve_vehiculo",
      "arrojo_foto_no_sirve_persona",
      "arrojo_pedir_patente",
      "arrojo_pedir_ubicacion",
      "arrojo_confirmacion",
      "arrojo_aviso_confirmacion",
    ],
  },
  {
    rotulo: "Pedido en curso y vencimiento del plazo",
    explicacion:
      "Quien tiene un pedido abierto y vuelve a saludar ve estas opciones, y en cualquier otra " +
      "respuesta va el aviso de una línea: vaciarlo lo apaga. Cuando vence el plazo, Migue " +
      "pregunta si el servicio se hizo: vaciar esa pregunta apaga el seguimiento.",
    claves: [
      "pedido_activo_aviso",
      "pedido_activo_menu",
      "pedido_activo_detalle",
      "seguimiento_plazo_pregunta",
      "seguimiento_cumplido",
      "seguimiento_incumplido",
    ],
  },
  {
    rotulo: "Corregir la dirección de un retiro",
    explicacion:
      "Mientras el retiro no esté Resuelto, el vecino puede corregir la dirección con el botón del " +
      "aviso o escribiéndolo. Si la nueva está en otra zona cambian el día de la orden y el plazo, " +
      "y Migue se lo dice.",
    claves: [
      "correccion_pedir_direccion",
      "correccion_confirmacion",
      "correccion_confirmacion_zona",
      "correccion_sin_cambios",
      "correccion_sin_pedido",
      "correccion_en_tramite",
      "correccion_no_se_pudo",
    ],
  },
  {
    rotulo: "Hablar con una persona",
    explicacion:
      "Cuando el vecino pide un asesor. Fuera del horario de atención se le avisa que quedó " +
      "registrado; vaciar ese texto hace que se confirme igual a cualquier hora. El último es " +
      "cómo le llega lo que ustedes le contestan desde «Pedidos de asesor».",
    claves: ["asesor_confirmacion", "asesor_fuera_de_horario", "asesor_respuesta"],
  },
  {
    rotulo: "Dónde es",
    explicacion:
      "Sirve para todos los trámites. Sin calle ni altura, Migue acepta una esquina, la ubicación " +
      "de Google Maps o, si no hay otra cosa, una descripción; las instrucciones para mandar la " +
      "ubicación las completa el bot según el canal, donde dice {como}. Una altura redonda " +
      "(«Jujuy al 4000») se repregunta, y un lugar de otro municipio no se carga. Si el mapa no " +
      "encuentra la dirección se pide la ubicación, y con «No puedo» el pedido se carga igual, " +
      "marcado para revisar.",
    claves: [
      "ubicacion_no_encontrada",
      "ubicacion_sin_direccion",
      "ubicacion_sin_salida",
      "ubicacion_altura_exacta",
      "ubicacion_fuera_de_la_ciudad",
    ],
  },
  {
    rotulo: "Programas ambientales",
    explicacion: "SEPARÁ, EDUCÁ y TRANSFORMÁ.",
    claves: ["separa_info", "separa_fuera_de_avenidas", "educa_requisitos", "transforma_requisitos"],
  },
  {
    rotulo: "Cuando el vecino vota",
    explicacion:
      "Migue pregunta dos cosas distintas: después de una respuesta, si sirvió; y al terminar " +
      "un trámite, si resultó fácil. Son mediciones separadas porque los arreglos son opuestos " +
      "—una respuesta mala se corrige escribiendo, un trámite difícil se corrige cambiando los " +
      "pasos—. Vaciar cada pregunta apaga esa encuesta sin apagar la otra.",
    claves: [
      "seguimiento_tras_responder",
      "voto_gracias_util",
      "voto_pedir_detalle",
      "seguimiento_tras_tramite",
      "voto_tramite_detalle",
    ],
  },
  {
    rotulo: "Cuando no corresponde o no sabe",
    explicacion:
      "Los dos mensajes más delicados: son los que recibe alguien que ya escribió y no va a " +
      "obtener lo que pedía.",
    claves: ["fuera_de_alcance", "sin_respuesta"],
  },
  {
    rotulo: "Despedida",
    explicacion: "Cuando el vecino agradece y se va.",
    claves: ["despedida"],
  },
];

export default async function PaginaConocimiento() {
  const persona = await personaActual();
  if (!persona) redirect("/ingresar");

  const supabase = await clienteServidor();

  // Los borradores primero: son los que necesitan que alguien haga algo.
  const { data: faqs, error: errorFaqs } = await supabase
    .from("faqs")
    .select("*")
    .order("activa", { ascending: true })
    .order("veces_usada", { ascending: false })
    .returns<Faq[]>();

  const { data: fijas, error: errorFijas } = await supabase
    .from("respuestas_fijas")
    .select("*")
    .order("activa", { ascending: true })
    .order("veces_usada", { ascending: false })
    .returns<RespuestaFija[]>();

  // Lo que Migue no supo contestar. `v_sin_respuesta` (021) ya trae si la
  // respuesta vinculada está publicada: sin eso el panel no puede distinguir una
  // pregunta contestada de una con el borrador sin publicar, que para el vecino
  // sigue sin contestar.
  const { data: sinResponder, error: errorSin } = await supabase
    .from("v_sin_respuesta")
    .select("*")
    .order("veces_repetida", { ascending: false })
    .limit(300)
    .returns<PreguntaSinResponder[]>();

  // `opcional` se trae de la base y no se deduce de una lista acá: es lo que
  // decide si una frase puede vaciarse, y una lista local ya se había
  // desincronizado con la tabla.
  const { data: textos, error: errorTextos } = await supabase
    .from("textos_bot")
    .select("clave, texto, descripcion, opcional, actualizado_en")
    .order("clave")
    .returns<TextoBot[]>();

  // Cuántos mensajes de vecinos hay con los que comparar un disparador. Con
  // pocos, la prueba contra mensajes reales no concluye nada y conviene decirlo
  // en vez de mostrar un número que no significa lo que parece.
  const { count: mensajesEntrantes } = await supabase
    .from("mensajes")
    .select("id", { count: "exact", head: true })
    .eq("direccion", "entrante");

  // Sólo los valores de ejemplo para la vista previa. `marcadores_disponibles`
  // ya NO se lee: qué marcador vale en qué frase lo dice `marcadoresDe()` del
  // dominio, porque es una propiedad del código del bot —qué paso llama a
  // `interpolar` y con qué valores— y no un dato configurable. La clave de
  // configuración sigue en la base, pero nadie la usa: quedó como una lista
  // plana que afirmaba que los cuatro marcadores servían en cualquier mensaje.
  const { data: config } = await supabase
    .from("configuracion")
    .select("clave, valor")
    .in("clave", ["sla_horas_habiles", "empresa_recoleccion"]);

  const porClave = new Map((config ?? []).map((c) => [c.clave, c.valor]));

  const filasTexto = textos ?? [];
  const porClaveTexto = new Map(filasTexto.map((t) => [t.clave, t]));
  const enGrupos = GRUPOS.flatMap((g) => g.claves);

  const error = errorFaqs ?? errorFijas ?? errorSin ?? errorTextos;

  return (
    <Armazon persona={persona} actual="/conocimiento">
      <main>
        <div className="titulo-pagina">
          <h1>Conocimiento</h1>
        </div>
        <p className="bajada">
          Todo lo que Migue dice y ustedes pueden cambiar. Lo que se escribe acá pesa el doble que
          un fragmento de PDF cuando busca con qué responder, y el mejor lugar para empezar es la
          lista de lo que no supo.
        </p>

        {error && <div className="aviso mal">No pude leer todo: {error.message}</div>}

        <Respuestas
          faqs={faqs ?? []}
          fijas={fijas ?? []}
          sinResponder={sinResponder ?? []}
          puedePublicar={persona.rol === "admin" || persona.rol === "supervisor"}
          mensajesEntrantes={mensajesEntrantes ?? 0}
          gruposDeTexto={GRUPOS.map((g) => ({
            ...g,
            textos: g.claves
              .map((c) => porClaveTexto.get(c))
              .filter((t): t is TextoBot => t !== undefined),
            faltantes: g.claves.filter((c) => !porClaveTexto.has(c)),
          }))}
          textosSinAgrupar={filasTexto.filter((t) => !enGrupos.includes(t.clave))}
          ejemplos={{
            plazo: `${String(porClave.get("sla_horas_habiles") ?? 72)} hs hábiles`,
            empresa: String(porClave.get("empresa_recoleccion") ?? "").replace(/"/g, ""),
            vencimiento: "viernes 29/08 a las 16:00",
            direccion: "Lamadrid 550",
            detalle: "escombros y ramas tirados en un baldío",
            como: "tocá el clip 📎, elegí «Ubicación» y mandá tu ubicación actual, o pegá acá el enlace de Google Maps.",
            zona: "Zona Norte",
            dia_carga: "jueves 18 de diciembre",
            hora_sacar: "14:30",
            orden: "📅 Entra en la orden del jueves 18 de diciembre (Zona Norte)\n",
            tipo: "Pedido No Habitual",
            pedido: "retiro de escombros",
            cuando: ", para el jueves 18/12",
            horario: "lunes a viernes de 8 a 13 h",
          }}
        />
      </main>
    </Armazon>
  );
}
