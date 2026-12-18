/**
 * Lo único del dominio que también corre en el navegador.
 *
 * El panel es un Next.js: parte de su código se ejecuta del lado del cliente.
 * Este módulo existe para que pueda compartir con el bot y el worker las
 * funciones donde una divergencia sería un error silencioso, sin arrastrar el
 * resto del dominio a un bundle.
 *
 * REGLA: nada de lo que se exporte acá puede depender de un módulo de Node
 * (`node:crypto`, `node:fs`) ni de un paquete pesado (`pdfjs-dist`, `fflate`,
 * `@supabase/supabase-js`). Hay un test que verifica el grafo de imports y
 * falla si alguien lo rompe; ver compartido.test.ts.
 *
 * Por qué importa, con el caso concreto: `claveDeStorage` es un contrato entre
 * dos procesos. El panel arma la clave con la que sube el archivo a Supabase
 * Storage y el worker la usa para bajarlo. Si cada uno tuviera su copia y
 * divergieran, el panel subiría a una ruta que el worker no encuentra —sin
 * error visible— y el documento nunca se indexaría. Ya hubo un antecedente de
 * lo delicado que es armar esa clave: Storage rechazó 2 de 8 archivos del
 * corpus por acentos y por largo del nombre.
 */

/**
 * `descripcionDeError` tambien: el panel muestra el error de una subida al
 * operador, y un "[object Object]" en pantalla no le dice nada a nadie.
 */
export { descripcionDeError } from "./errores.ts";

export { claveDeStorage } from "./ingesta/clave.ts";

export {
  formatoDe,
  mimeDe,
  FormatoNoSoportadoError,
  type Formato,
} from "./ingesta/formato.ts";

/**
 * `interpolar` y los marcadores: el panel los necesita para previsualizar cómo
 * va a quedar un texto de `textos_bot` con {plazo}, {empresa} y compañía
 * resueltos, exactamente igual que los resuelve el bot al enviarlo.
 */
export { interpolar, recortar } from "./texto.ts";

/**
 * Cómo se lee el polígono de una zona y en qué zona cae un punto. El mapa del
 * panel usa las MISMAS funciones que el bot: si el panel dibujara la zona con
 * otra lectura del GeoJSON, el área vería un borde y el bot usaría otro.
 */
export {
  leerGeometria,
  zonaDelPunto,
  type Poligonos,
  type Punto,
  type ZonaConForma,
} from "./reglas/zonas.ts";

/**
 * El barrio y el distrito de un punto, con la misma tolerancia de borde que usa
 * el bot. Sólo las funciones: los datos (170 KB) los sirve el panel desde
 * `@migue/dominio/territorio` y el navegador los baja cuando hacen falta. Si
 * esto importara `territorio/capas.ts`, los barrios viajarían en el bundle de
 * todas las pantallas.
 */
export { lugarDelPunto, type LugarConForma } from "./reglas/territorio.ts";

export {
  MARCADORES_POR_TEXTO,
  MARCADORES_DE_CONFIRMACION,
  marcadoresDe,
  marcadoresQueNoSeResuelven,
  marcadoresQueNoResuelveUnaFija,
  MARCADORES_DE_RESPUESTA_FIJA,
} from "./marcadores.ts";
