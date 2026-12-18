/**
 * Lo que se le contesta a quien pide hablar con una persona.
 *
 * Vive aparte porque lo usan dos caminos: el pedido de asesor que detecta el
 * router (en el orquestador) y la opción «Hablar con un asesor» del menú de
 * pedido activo (`pedidoActivo.ts`). Dos copias del mismo mensaje divergen
 * solas.
 *
 * Dentro del horario de atención se confirma como siempre (`asesor_confirmacion`).
 * Fuera, se dice la verdad: el pedido quedó registrado y lo atienden cuando
 * vuelvan, con el horario a la vista. Ver `reglas/horario.ts`.
 */
import { horarioDeAsesores, leerTexto, tieneTexto, type Catalogo } from "../datos/catalogo.ts";
import { describirHorario, estaEnHorario } from "../reglas/horario.ts";
import { interpolar } from "../texto.ts";
import { decir, type MensajeSaliente } from "../mensajeria.ts";

/**
 * Respaldo de `asesor_fuera_de_horario`, el del bot de WhatsApp del área, en
 * renglones como lo dejó la migración 048 en la base: si los dos difieren, el
 * vecino ve una forma u otra según si la migración ya se aplicó.
 */
const FUERA_DE_HORARIO =
  "Gracias por escribirnos 🙏\n\n🕐 En este momento estamos fuera del horario de atención con asesores, que es {horario}.\n\n✅ Tu pedido quedó registrado y te respondemos por este chat en cuanto estemos disponibles.";

export function mensajeDeAsesor(catalogo: Catalogo, ahora: Date): MensajeSaliente {
  const horario = horarioDeAsesores(catalogo);
  // Vaciar `asesor_fuera_de_horario` desde el panel apaga la distinción: se
  // confirma igual a cualquier hora, como antes de la 045. Si la clave no
  // existe (el deploy llegó antes que la migración), se usa el respaldo.
  const apagado =
    catalogo.textos.has("asesor_fuera_de_horario") && !tieneTexto(catalogo, "asesor_fuera_de_horario");

  if (apagado || estaEnHorario(ahora, horario)) {
    return decir(leerTexto(catalogo, "asesor_confirmacion"), "nada");
  }
  const texto = tieneTexto(catalogo, "asesor_fuera_de_horario")
    ? leerTexto(catalogo, "asesor_fuera_de_horario")
    : FUERA_DE_HORARIO;
  return decir(interpolar(texto, { horario: describirHorario(horario) }), "nada");
}
