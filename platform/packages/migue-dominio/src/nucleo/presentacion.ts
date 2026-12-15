/**
 * Cómo se presenta Migue cuando alguien llega.
 *
 * Vive aparte del orquestador porque ahora hay DOS momentos que necesitan lo
 * mismo: el vecino que escribe «hola» en cualquier canal, y el que abre el chat
 * web y todavía no escribió nada. Dos copias de la misma presentación divergen
 * solas — ya pasó con otras listas duplicadas en este proyecto.
 */
import { leerTexto, type Catalogo } from "../datos/catalogo.ts";
import { OPCIONES_MENU } from "../flujos/opciones.ts";
import { decir, preguntar, type MensajeSaliente } from "../mensajeria.ts";

/**
 * La bienvenida y DETRÁS el menú: un mensaje presenta, el otro pregunta.
 *
 * El porqué del reparto está en el caso `saludar` del orquestador y en la
 * migración 038.
 */
export function presentacion(catalogo: Catalogo): readonly MensajeSaliente[] {
  return [
    decir(leerTexto(catalogo, "bienvenida"), "texto"),
    preguntar(leerTexto(catalogo, "menu_principal"), OPCIONES_MENU),
  ];
}

/**
 * Lo que se contesta en WhatsApp y Telegram cuando se atiende en el chat web.
 *
 * Es sólo el texto: el enlace lo pone el canal adentro de un botón, porque cómo
 * se dibuja un enlace es cosa de cada canal y no del dominio.
 */
export function invitacionAlChat(catalogo: Catalogo): string {
  return leerTexto(catalogo, "invitacion_al_chat");
}
