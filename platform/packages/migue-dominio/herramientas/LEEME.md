# Herramientas de ingesta

Scripts que se corren a mano. No son tests: los tests verifican reglas, esto
mira qué le pasa a los documentos de verdad.

## `territorio-desde-cimba.mjs`

Trae los barrios y los distritos del GIS municipal desde el repo de CIMBA
(DIA-SMT/CIMBA) a `src/territorio/`. Es la única forma en que entran: si el GIS
cambia y CIMBA lo actualiza, se vuelve a correr y el diff muestra qué barrios
cambiaron. No sale a internet ni toca la base.

```bash
node herramientas/territorio-desde-cimba.mjs ~/ruta/al/repo/de/CIMBA
```

Se queda sólo con el nombre (y el número del distrito), pasa todo a MultiPolygon
y arregla mayúsculas rotas del GIS («Juan Xxiii»). No corrige ortografías: eso
sería decidir cómo se llama un barrio. Después de correrla, `pnpm test`: la
prueba de `reglas/territorio.test.ts` verifica que cada barrio se lea y se
encuentre por su nombre.

Todos se corren **desde la raíz del paquete** (`platform/packages/migue-dominio`).

## `medir-ingesta.mjs`

Pasa todo el corpus local por el extractor y el fragmentador, y muestra cuántos
fragmentos salen, de qué tamaño y con qué secciones. Correlo cada vez que toques
algo de `src/ingesta/`.

```bash
node herramientas/medir-ingesta.mjs
```

Con `--detalle` imprime el texto de cada fragmento, que es la única forma de ver
si los cortes caen donde tienen que caer.

Además falla con código distinto de cero si detecta algo que nunca debería
pasar: una marca de título filtrada al texto guardado, un índice indexado, o el
orden de los fragmentos con huecos.

## `preparar-storage.mjs`

Crea el bucket de Storage y sube el corpus inicial, registrando cada documento
y encolando su ingesta. Es para la carga del primer día; después los documentos
se suben desde el panel.

```bash
node --env-file=../../../../.env.local herramientas/preparar-storage.mjs            # ensayo
node --env-file=../../../../.env.local herramientas/preparar-storage.mjs --aplicar
```

Es idempotente: se apoya en el hash del contenido, así que correrlo dos veces no
duplica nada.

## `estado.mjs`

Sólo lee. Muestra en qué estado quedó cada documento, cómo está la cola y si
falta aplicar la migración 016.

```bash
node --env-file=../../../../.env.local herramientas/estado.mjs
```

## `reindexar.mjs`

Limpia los trabajos terminados de la cola y vuelve a encolar la indexación de
todos los documentos activos. Es lo que se corre después de mejorar el
fragmentador o de corregir un bug de extracción: los archivos ya están en el
Storage, sólo hay que volver a leerlos.

```bash
node --env-file=../../../../.env.local herramientas/reindexar.mjs
```

## `probar-busqueda.mjs`

Corre `buscar_conocimiento` contra lo que está indexado y muestra qué material
encontraría Migue, sin llamar al modelo. Con eso se ve si una pregunta tiene
respuesta en el corpus o si el bot va a tener que admitir que no sabe.

```bash
node --env-file=../../../../.env.local herramientas/probar-busqueda.mjs
node --env-file=../../../../.env.local herramientas/probar-busqueda.mjs "mi pregunta"
```

Sin argumentos corre una batería fija que incluye dos controles negativos
—preguntas de otra área— para ver si el buscador trae ruido.

## `ver-config.mjs`

Lista todo lo que se puede cambiar hoy sin tocar código: las claves de
`configuracion`, los mensajes de `textos_bot` con sus marcadores, y cuántas FAQs
y respuestas fijas hay cargadas. Es el inventario de lo que el panel va a
administrar.

```bash
node --env-file=../../../../.env.local herramientas/ver-config.mjs
```

## Diagnósticos puntuales

`diag-hash.mjs` compara el hash guardado en `documentos` con el hash real del
archivo en el Storage. `diag-buffer.mjs` comprueba si una librería de extracción
se apropia del buffer que recibe. Los dos se escribieron para encontrar bugs
concretos y se dejan porque el problema puede volver al cambiar de versión de
`pdfjs`.


## `respaldo.mjs` y `restaurar.mjs`

Se llevan y traen un proyecto entero de Supabase: tablas, archivos del Storage
y la lista de cuentas del Auth. **No necesitan el tablero de Supabase**: les
alcanza con la URL y la clave de servicio. Para eso existen — el día que nadie
encuentre el proyecto en el dashboard, los datos se siguen pudiendo sacar.

```bash
node --env-file=../../../.env.local herramientas/respaldo.mjs
```

Escribe en `~/ambiente-respaldos/<fecha>`, **fuera del repo a propósito**: el
volcado trae nombres, teléfonos y conversaciones de vecinos reales, y eso en un
git de un municipio es un problema de datos personales esperando pasar.

Verifica lo que escribe: después de bajar cada tabla la vuelve a contar contra
la base y falla si no coincide. Un respaldo que miente es peor que no tener
respaldo, porque se descubre el día que hace falta.

Para restaurar, primero se pega `db/aplicar_todo.sql` en el SQL Editor del
proyecto nuevo, y después:

```bash
DESTINO_URL=https://xxxx.supabase.co DESTINO_SERVICE_KEY=eyJ... \
  node herramientas/restaurar.mjs ~/ambiente-respaldos/2026-12-14-12-51-11
#   ensayo; agregar --aplicar para que escriba
```

El destino va por variables propias y no por `SUPABASE_URL` para que sea
imposible restaurar encima del origen por tener el `.env` equivocado cargado.
Además compara los dos `ref` y se niega si son el mismo.

Dos cosas que hace y conviene saber:

- **Restaura en orden de llaves foráneas**, no alfabético: documentos antes que
  fragmentos, la charla antes que sus mensajes. Si alguna vez se agrega una
  tabla y nadie toca esa lista, avisa en lugar de saltearla en silencio.
- **Remapea los uid de las personas.** Los `auth.users` del proyecto nuevo
  tienen ids distintos, así que busca cada cuenta por correo y cambia
  `personal_panel.usuario_id`, `personal_panel.creado_por`,
  `alertas_asesor.atendida_por`, `respuestas_asesor.escrita_por`,
  `avisos_sin_evidencia.resuelto_por`,
  `sin_respuesta.revisada_por` y `documentos.subido_por`. Un uid sin
  equivalente queda en `null`: un dato que miente sobre quién hizo algo es peor
  que un dato ausente.

Lo que **no** hace, a propósito: crear las cuentas del panel. Las contraseñas no
se exportan, así que las cuentas se crean en el tablero del proyecto nuevo y
cada persona elige la suya. Hasta que existan, `personal_panel` queda sin
restaurar y el script lo dice.
