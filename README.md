# Migue Ambiente

Bot para vecinos y panel de gestión para la **Secretaría de Ambiente y Desarrollo
Sustentable** de San Miguel de Tucumán.

El bot es [`@MigueAmbienteBot`](https://t.me/MigueAmbienteBot) en Telegram y
también atiende en un **chat web**. El canal de **WhatsApp** está escrito y se
enciende cargando sus cuatro credenciales (ver
[`docs/arquitectura.md`](docs/arquitectura.md#los-procesos)). Atiende consultas
de vecinos sobre residuos, puntos verdes y recolección, y toma trámites —el más
usado es el **retiro de residuos no habituales**, que incluye revisar la foto
que manda el vecino y generar un ticket para el equipo.

> **¿Primera vez en el repo?** Empezá por [`docs/arquitectura.md`](docs/arquitectura.md):
> qué procesos corren, por dónde pasa un mensaje, dónde queda cada dato y un
> glosario de las palabras que se usan en el código.

---

## Dónde corre

| Pieza | Dónde |
|---|---|
| Bot, worker, panel y chat web | VPS `195.35.42.168`, en `/srv/bots` |
| Chat web | **https://migue-chat.195-35-42-168.sslip.io**, en producción desde el 15/12/2026. Cómo se publicó y cómo se vuelve atrás: [`infra/README.md`](infra/README.md#publicar-el-chat-web) |
| Panel | **https://srv1915283.hstgr.cloud/** |
| Base de datos, auth y archivos | Supabase hosteado (proyecto `zbudokglvsqgfvrxwesm`, São Paulo) |
| Modelos de lenguaje | OpenRouter |
| Dónde queda una dirección escrita, y los mosaicos del mapa del panel | OpenStreetMap (Nominatim), sin credencial. Sólo sale la calle y la altura |

La base **no** está en la VPS: es Supabase, y se usan tres de sus servicios
—PostgREST, Auth y Storage—, no sólo Postgres. Eso es lo que hace que no sea
trivial mudarla. Ver `infra/subir-otro-proyecto.md`.

---

## Cómo está organizado

```
platform/          monorepo pnpm: todo el código que corre
  bots/migue-ambiente/   el bot (Telegram, WhatsApp y la API del chat web) y su worker
  packages/migue-dominio/ la lógica: flujos, orquestador, textos
  packages/core/          piezas compartidas entre bots
  panel/                  el panel de gestión (Next.js)
  chat/                   el chat web: la página pública que abre el vecino (Next.js)
  bots.json               registro de procesos; genera ecosystem.config.cjs
db/                migraciones SQL y sus pruebas
docs/              documentación transversal: arquitectura y glosario
infra/             deploy, diagnóstico y documentación de la VPS
marca/             logos, fotos y pautas de identidad
CLAUDE.md          cómo trabajar en el repo con Claude Code, y qué documento
                   revisar según lo que se cambie
```

Los documentos que el bot indexa para responder **no están en el repo**: se
suben desde el panel y viven en Supabase Storage. Si tenés una carpeta
`corpus/` local con los PDFs originales, `.gitignore` la deja afuera a propósito.

La lógica de conversación vive en `packages/migue-dominio`, separada del bot:
los flujos son reductores puros que devuelven **efectos como datos**, y el bot
los ejecuta. Por eso se pueden probar sin Telegram y sin base de datos.

---

## Arrancarlo local

**Requisitos:** Node 22 o más nuevo (usa *type stripping* para correr `.ts`
directamente) y pnpm 11.

```bash
cd platform
pnpm install
```

Hace falta un `.env` con las credenciales. **No está en el repo y no debe
estarlo**: `.gitignore` excluye todo `.env*`. Pedíselo a alguien del equipo por
un gestor de contraseñas o un canal cifrado — nunca por chat. En
`.env.example` está la lista de variables que se esperan.

```bash
# el bot
cd platform/bots/migue-ambiente && pnpm dev

# el worker (fotos y documentos), en otra terminal
cd platform/bots/migue-ambiente && pnpm dev:worker

# el panel, en http://localhost:3001
cd platform/panel && pnpm dev
```

El chat web se puede probar **sin ninguna credencial**, con respuestas de mentira
y sin guardar nada:

```bash
# el bot de demostración
cd platform/bots/migue-ambiente && pnpm demo:chat

# la página, en http://localhost:3034
cd platform/chat && pnpm dev
```

Con el token de un bot **de prueba** en `TELEGRAM_TOKEN_PRUEBA` se prueba también
la entrada desde Telegram. Nunca el de producción: le sacaría los mensajes.

> Si cambiás una variable `NEXT_PUBLIC_*` del panel y no ves el cambio, no estás
> loco: se incrustan al compilar y la caché de Turbopack las guarda. Borrá
> `.next/cache` y recompilá. Está explicado en `infra/subir-otro-proyecto.md`.

---

## Pruebas

```bash
cd platform/packages/migue-dominio && pnpm test     # la logica de los flujos
cd platform/bots/migue-ambiente    && pnpm test     # el bot
cd platform/panel                  && node --test src/lib/*.test.ts && pnpm typecheck
cd platform/chat                   && pnpm typecheck
node docs/verificar.mjs                              # enlaces de la documentación
```

`docs/verificar.mjs` se corre desde la raíz y no necesita instalar nada. Revisa
que los enlaces entre documentos apunten a archivos y títulos que existen, y que
cada migración tenga su línea en `db/README.md`.

Las pruebas del esquema SQL corren aparte, contra una base descartable en la
VPS. Verifican que las migraciones sean idempotentes, que una base vieja se
pueda actualizar, y que las políticas de RLS realmente cierren:

```bash
cd db && bash pruebas/validar.sh
```

> **No filtres la salida de los tests con `grep`.** Ya pasó que un patrón mal
> escrito escondiera una falla completa y diéramos por bueno algo roto.

---

## Base de datos

Las migraciones están en `db/migraciones/`, numeradas y en orden. Se aplican
concatenándolas y pegando el resultado en el editor SQL de Supabase:

```bash
cd db && bash generar_aplicar_todo.sh     # genera db/aplicar_todo.sql
```

Es idempotente: se puede volver a pegar entero sin romper nada. De hecho hay que
hacerlo **después de restaurar un respaldo**, porque el respaldo puede traer
valores de configuración anteriores a la última migración.

Más detalle en [`db/README.md`](db/README.md).

### Respaldos

```bash
cd platform/packages/migue-dominio
node --env-file=../../../.env.local herramientas/respaldo.mjs
```

Escribe en `~/ambiente-respaldos/<fecha>`, **fuera del repositorio a propósito**:
el volcado tiene nombres, teléfonos y conversaciones de vecinos. No lo muevas
adentro del repo ni lo subas a ningún lado.

`herramientas/restaurar.mjs` hace el camino inverso, hacia otro proyecto de
Supabase. Ver [`herramientas/LEEME.md`](platform/packages/migue-dominio/herramientas/LEEME.md).

---

## Desplegar

```bash
bash infra/deploy.sh
```

Sincroniza el código, reconstruye el panel y el chat **en la VPS** (necesario
porque su configuración se incrusta al compilar) y recarga sólo nuestros procesos
sin cortar el servicio.

La VPS es compartida con una veintena de proyectos de otros equipos del
municipio. **Antes de tocar cualquier cosa ahí, leé
[`infra/subir-otro-proyecto.md`](infra/subir-otro-proyecto.md)**: tiene las
reglas de convivencia y las trampas que ya nos costaron tiempo.

---

## Para leer más

| Dónde | Qué cuenta |
|---|---|
| [`docs/arquitectura.md`](docs/arquitectura.md) | el mapa: procesos, el camino de un mensaje, las tablas y el glosario |
| [`CLAUDE.md`](CLAUDE.md) | las reglas del repo, qué correr antes de dar algo por terminado, y qué documento revisar según lo que se cambie |
| [`infra/subir-otro-proyecto.md`](infra/subir-otro-proyecto.md) | la VPS: qué hay, qué no se toca, cómo sumar algo |
| [`infra/README.md`](infra/README.md) | la infraestructura multibot y cómo se montó |
| [`db/README.md`](db/README.md) | migraciones, convenciones y pruebas del esquema |
| [`platform/packages/migue-dominio/README.md`](platform/packages/migue-dominio/README.md) | cómo están armados los flujos y el orquestador |
| [`marca/LEEME.md`](marca/LEEME.md) | identidad visual del municipio |
