# El video: «Migue Ambiente, cómo funciona por dentro»

Un video de unos 4 minutos y medio, narrado, que explica el sistema de punta a
punta: qué hace Migue, los canales, un trámite real en el chat web, el
orquestador, cómo responde consultas, las fotos, el panel, dónde corre cada
cosa y los principios que lo sostienen.

El MP4 no se guarda en el repo (pesa decenas de MB). Se arma de nuevo con lo
que está acá. Si se cambia el sistema, se cambia el guion y se vuelve a armar.

## Qué hay

| | |
|---|---|
| `guion.json` | **El texto de la narración**, escena por escena. Es lo único que hay que tocar para cambiar lo que se dice. |
| `fuente/narrar.mjs` | Pide la voz a OpenRouter, escena por escena, con los tiempos de cada palabra. |
| `fuente/voz-de-referencia.mp3` | La muestra de voz que imita el modelo para que el narrador sea el mismo en todas las escenas. La generó el mismo modelo: no es la grabación de ninguna persona. |
| `fuente/grabar-chat.mjs` | Graba el chat web de verdad, en modo demostración, para las escenas del teléfono. |
| `fuente/escombros.svg` | La «foto» de escombros que manda el vecino en la demo (una ilustración). |
| `fuente/escenas.html` | Las escenas animadas. Cada cosa aparece cuando la voz la nombra. |
| `fuente/renderizar.mjs` | Recorre las escenas cuadro por cuadro y arma el MP4. |
| `salida/` | Todo lo que se genera. No va al repo. |

## Cómo se arma

Hace falta Node 22 o más nuevo, `ffmpeg` y Playwright con Chromium.

```bash
cd docs/video && pnpm install
```

**1. La voz.** Necesita una clave de OpenRouter. El modelo de voz es gratuito:
no consume crédito.

```bash
OPENROUTER_API_KEY=sk-or-… node fuente/narrar.mjs
```

Deja `salida/narracion.wav` y `salida/tiempos.json`. Sólo pide las escenas que
cambiaron o que faltan; `--rehacer` las pide todas. Conviene escucharla: si una
escena sale con un tropiezo, se borra `salida/voz/<escena>.*` y se vuelve a
correr.

**2. El chat.** Con la demo levantada (sin credenciales; ver el README de la
raíz):

```bash
cd platform/bots/migue-ambiente && pnpm demo:chat
```

```bash
cd platform/chat && pnpm dev
```

```bash
node docs/video/fuente/grabar-chat.mjs
```

Graba tres tomas: el retiro de escombros, la derivación del gas y la consulta
por las cubiertas. Cada una deja sus cuadros y un `eventos.json` con el segundo
en que pasó cada cosa; con eso se sincroniza el teléfono con la voz.

**3. El video.**

```bash
node fuente/renderizar.mjs
```

Tarda unos 7 minutos con 4 núcleos. Deja
`salida/migue-ambiente-como-funciona.mp4` (1920×1080, 30 cuadros por segundo,
subtítulos quemados) y `salida/migue-ambiente-como-funciona.srt` con los mismos
subtítulos aparte, por si se sube a una plataforma que los muestra sola.

Para revisar sin esperar el video entero:

```bash
node fuente/renderizar.mjs --cuadros 30,75,140     # fotos de esos segundos
```

```bash
node fuente/renderizar.mjs --desde 60 --hasta 90   # un tramo, con sonido
```

```bash
node fuente/renderizar.mjs --servir                # abrir las escenas en el navegador
```

## Si se cambia el guion

Las animaciones no tienen segundos escritos a mano: buscan en `tiempos.json`
cuándo dice la voz cada palabra (por ejemplo, `cuando("infraestructura",
"llaves")`). Si se cambia una frase y desaparece una palabra que una animación
usa, `escenas.html` avisa con un error que dice qué palabra falta y en qué
escena; se cambia esa palabra en el bloque de la escena, más abajo en el mismo
archivo.

Los textos de las pantallas (los títulos, las tarjetas) están en `escenas.html`
y no salen del guion: si cambia algo del sistema que se muestra, hay que
cambiarlo en los dos lados.

## La voz, y por qué esa

OpenRouter tiene varios modelos de voz. Se probaron los gratuitos y se eligió
**Fish Audio S3 Pro**: es el de entonación más variada (el menos monótono) y,
con la voz de referencia, mantiene el mismo narrador en todas las escenas. Los
otros: Fish S2.1 cambiaba de voz en cada pedido, y HeyGen sonaba más plano.

Con crédito en la cuenta se pueden probar también los pagos (ElevenLabs v3,
Gemini TTS): se cambia la variable `MODELO` al correr `narrar.mjs`. Ojo: no
todos aceptan una voz de referencia ni devuelven tiempos por palabra, y sin
tiempos no hay sincronización.

## Lo que se ve y lo que no es real

- Las escenas del teléfono son **grabaciones reales** del chat web hablando con
  el bot en modo demostración: los textos, los botones, el plazo y la fecha de
  vencimiento son los que da el sistema. No hay datos de vecinos.
- El panel es una **ilustración** con datos de ejemplo, y el video lo dice en
  pantalla. Los nombres de las secciones y los íconos sí son los del panel.
