# Baileys MCP para WhatsApp

## Instalá el MCP en tu asistente

[![Claude](docs/logos/claude.svg)](https://josebenitezg.github.io/baileys-mcp/?cliente=claude&abrir=1) [![ChatGPT](docs/logos/chatgpt.svg)](https://josebenitezg.github.io/baileys-mcp/?cliente=chatgpt&abrir=1) [![Grok](docs/logos/grok.svg)](https://josebenitezg.github.io/baileys-mcp/?cliente=grok&abrir=1) [![Gemini](docs/logos/gemini.svg)](https://josebenitezg.github.io/baileys-mcp/?cliente=gemini&abrir=1)

[Codex](https://josebenitezg.github.io/baileys-mcp/?cliente=codex&abrir=1) · [Claude Code](https://josebenitezg.github.io/baileys-mcp/?cliente=claude-code&abrir=1) · [VS Code](https://josebenitezg.github.io/baileys-mcp/?cliente=vscode&abrir=1) · [Cursor](https://josebenitezg.github.io/baileys-mcp/?cliente=cursor&abrir=1) · [Otro cliente MCP](https://josebenitezg.github.io/baileys-mcp/?cliente=otro)

Elegí tu asistente desde tu computadora. En Codex y Claude revisá el prompt y envialo. Grok Build (Agents Window), Cursor y VS Code abren el registro del servidor. En Gemini CLI, abrí el lanzador de macOS o copiá el comando a tu terminal. Cada botón también te deja copiar el prompt para usarlo en una sesión local. La primera vez, escaneá el QR desde WhatsApp.

**Claude Desktop** también admite la [extensión descargable](https://github.com/josebenitezg/baileys-mcp/releases/download/v1.3.0/Baileys-WhatsApp.mcpb). En **ChatGPT web**, el botón abre Codex para preparar el túnel y guiarte en la autorización de tu espacio.

<details>
<summary>Copiar el prompt desde GitHub</summary>

```text
Instalá y configurá https://github.com/josebenitezg/baileys-mcp en mi computadora para el cliente MCP que estoy usando. Seguí las instrucciones de ese cliente en el README. Verificá Node.js 24 o posterior, instalá las dependencias necesarias y registrá el servidor whatsapp para mi usuario. Reutilizá la instalación si ya existe y conservá mis otras herramientas. Comprobá que podés ejecutar estado. Si falta vincular mi teléfono, ejecutá vincular y mostrame el QR local.
```

</details>

Buscá un contacto, leé los últimos mensajes de un grupo o mandá una foto desde tu asistente. Una sola herramienta, `whatsapp`, usa [Baileys](https://github.com/WhiskeySockets/Baileys) para ejecutar esas acciones con tu sesión de WhatsApp.

**Claude Desktop, Claude Code, Codex, Grok Build y Gemini CLI** pueden iniciar el servidor en tu computadora mediante MCP por `stdio`. Si ya vinculaste WhatsApp, todos los clientes que corran con el mismo usuario y directorio de datos comparten esa sesión. **ChatGPT web** puede conectarse por Secure MCP Tunnel en los espacios de trabajo que admitan servidores MCP personalizados.

<a id="instalación"></a>

## Instalación manual

Requiere Node.js 24 o posterior. Cloná el repo en la computadora donde vas a usar el asistente y ejecutá `npm ci` desde la carpeta del proyecto. Luego seguí los pasos de tu cliente.

### Claude Desktop (macOS)

```sh
npm run setup:claude-desktop
```

El comando agrega `whatsapp` a `~/Library/Application Support/Claude/claude_desktop_config.json` con las rutas absolutas de Node y del servidor. Conserva las otras herramientas y preferencias. Si Claude Desktop estaba abierto, cerralo por completo con **⌘Q** y volvé a abrirlo.

### Claude Code (macOS o Linux)

```sh
claude mcp add --transport stdio --scope user whatsapp -- "$(command -v node)" "$PWD/src/mcp.js"
claude mcp get whatsapp
```

La herramienta queda disponible en tus proyectos. Podés ver la conexión desde `/mcp`. [Documentación de Claude Code](https://code.claude.com/docs/en/mcp)

### Codex (macOS o Linux)

```sh
codex mcp add whatsapp -- "$(command -v node)" "$PWD/src/mcp.js"
```

### Grok Build

Desde la carpeta del repo, registrá el servidor en la terminal de Grok Build y comprobá que descubre la herramienta `whatsapp`.

```sh
grok mcp add --scope user whatsapp -- "$(command -v node)" "$PWD/src/mcp.js"
grok mcp list-tools whatsapp
```

[Guía de MCP de Grok Build](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/07-mcp-servers.md)

### Gemini CLI

Registrá el servidor para tu usuario. El listado debe mostrar `whatsapp` con el estado `Connected`.

```sh
gemini mcp add --scope user --transport stdio whatsapp "$(command -v node)" "$PWD/src/mcp.js"
gemini mcp list
```

[Guía de MCP de Gemini CLI](https://geminicli.com/docs/tools/mcp-server/)

### ChatGPT

Para usar WhatsApp desde **ChatGPT web**, necesitás acceso a servidores MCP personalizados en tu espacio de trabajo y a **Secure MCP Tunnel** en OpenAI Platform.

1. Creá un túnel en OpenAI Platform y asocialo al espacio de trabajo de ChatGPT.
2. En la computadora donde corre Baileys, configurá el `tunnel-client` oficial con el ID del túnel, su clave de ejecución y el transporte `stdio`. Usá como comando la ruta que devuelve `command -v node` y como argumento la ruta absoluta a `src/mcp.js`. Mantené el cliente del túnel en ejecución.
3. En ChatGPT, agregá un servidor MCP personalizado, elegí **Tunnel**, seleccioná el túnel y pedí «Consultá el estado de mi WhatsApp».

[Configuración de Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Servidores MCP personalizados en ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

### Vincular WhatsApp

Pedí **«Consultá el estado de mi WhatsApp»**. Si es la primera vinculación, pedí **«Vinculá mi WhatsApp»**. En el teléfono abrí **Dispositivos vinculados → Vincular un dispositivo** y escaneá el QR que devuelve la herramienta. También podés abrir la página local que renueva el código automáticamente.

## Uso

| Pedido al asistente | Acción |
| --- | --- |
| Buscá el contacto Ana o el chat Equipo | `buscar_contactos`, `buscar_chats` |
| Mostrame mis chats recientes con el último mensaje | `listar_chats` |
| ¿Qué chats tengo sin leer? | `listar_chats` con `solo_no_leidos: true` |
| ¿Quién me escribió y todavía no le contesté? | `listar_chats` con `sin_responder: true` |
| Mostrame mis grupos | `listar_grupos` |
| Leé los últimos mensajes de este grupo | `leer_mensajes` |
| Buscá los mensajes que mencionan «reunión» | `buscar_mensajes` |
| Mandá «llego a las ocho» al grupo Equipo | `enviar_texto` |
| Enviá esta foto a Ana con el pie «Ya llegamos» | `enviar_imagen` |
| Mostrame esta imagen o pasame este audio para transcribir | `leer_adjunto` |
| Guardá este PDF o video en mi Mac | `descargar_adjunto` |
| Reaccioná con ❤️ a este mensaje | `reaccionar` |
| Mandá este audio, video o PDF | `enviar_audio`, `enviar_video`, `enviar_pdf` |
| Mandá esta foto o GIF como sticker | `enviar_sticker` |
| Mostrame mis stickers favoritos | `listar_stickers_favoritos` |
| Mandale el sticker 3 de esa lista a Ana | `enviar_sticker_favorito` |
| Creá una encuesta en el grupo | `crear_encuesta` |
| Fijá, silenciá o archivá este chat | `fijar_chat`, `silenciar_chat`, `archivar_chat` |
| Marcá el chat como leído | `marcar_chat_leido` |
| Consultá los participantes del grupo | `api` con `groupMetadata` |
| Mostrame las operaciones disponibles | `ayuda` |

Para enviar, buscá primero el destinatario y usá el ID de WhatsApp que devuelve la búsqueda. También se aceptan números con código de país. Si varias personas o grupos comparten nombre, elegí el ID correcto. Para citar un mensaje, pasá su `id` junto con `chat`. Las búsquedas admiten `consulta`, `limite` y `offset`. Las lecturas cubren el historial que WhatsApp sincronizó con el dispositivo.

```json
{"accion":"enviar_imagen","chat":"<id del grupo>","archivo":"/ruta/a/foto.jpg","texto":"Foto del equipo"}
```

`leer_adjunto` recibe `chat` e `id`, guarda los bytes originales y devuelve la ruta absoluta y el MIME. También entrega bloques MCP de imagen o audio hasta 4 MiB. Para videos, documentos y archivos más grandes devuelve una referencia al archivo local. La interpretación y la transcripción dependen del cliente que recibe el adjunto. La descarga depende de que WhatsApp o el teléfono todavía tengan el archivo.

### Chats, reacciones y encuestas

`listar_chats` y `buscar_chats` devuelven la vista previa del último mensaje y ordenan por actividad. `solo_no_leidos` incluye los mensajes pendientes de lectura y los chats marcados manualmente como no leídos. `sin_responder` muestra conversaciones individuales donde el último mensaje es de la otra persona. Podés combinar ambos filtros. Leer el historial desde el MCP conserva el estado de lectura en WhatsApp.

En una instalación anterior, el MCP recupera las marcas que sigan disponibles en la sincronización inicial y aplica los cambios que reciba de WhatsApp. El campo `lectura_actualizada` indica cuándo se observó el estado (tiempo Unix, en segundos). Si el estado de un chat aún es desconocido, `sin_leer` vale `null` y el filtro lo omite.

```json
{"accion":"reaccionar","chat":"<id del chat>","id":"<id del mensaje>","emoji":"❤️"}
```

Para quitar tu reacción usá `"emoji":""`. Para una encuesta pasá la pregunta en `texto` y entre 2 y 12 respuestas distintas en `opciones`. Por defecto admite un voto por persona. Con `multiple: true` permite seleccionar varias opciones.

```json
{"accion":"crear_encuesta","chat":"<id del grupo>","texto":"¿Qué día nos juntamos?","opciones":["Viernes","Sábado"]}
```

`fijar_chat`, `archivar_chat`, `marcar_chat_leido` y `silenciar_chat` aceptan `activar: false` para revertir la acción. Para silenciar elegí `duracion` entre `8h` (por defecto), `7d` y `siempre`.

### Stickers y archivos

Pedí **«Mostrame mis stickers favoritos»** para ver los que guardaste con ⭐ en WhatsApp. La primera página trae seis miniaturas numeradas. Podés pedir «Mostrame los siguientes» y después **«Mandale el 3 a Ana»** o elegir un grupo. El envío usa el `id_favorito` de la galería que viste y conserva la animación del WebP original.

La lista admite `offset` y `limite`, con hasta ocho miniaturas por página. Con `vista_previa: false` podés consultar hasta 200 entradas por página sin descargar imágenes. Los favoritos cuyo archivo ya no se puede recuperar siguen en la lista. Los stickers Lottie figuran en el catálogo y el envío admite WebP estático o animado.

```json
{"accion":"enviar_sticker_favorito","chat":"<id del chat>","id_favorito":"<id devuelto por la lista>"}
```

Para enviar un sticker, pasá la ruta absoluta de una imagen PNG, JPEG, WebP o GIF en `archivo`. El MCP la adapta a 512 × 512 con margen transparente cuando hace falta y conserva la animación de GIF y WebP de hasta 10 segundos. Para reutilizar un sticker recibido, pedí `leer_adjunto` con su chat e ID y usá la ruta devuelta en el envío al nuevo destinatario.

```json
{"accion":"enviar_sticker","chat":"<id del grupo>","archivo":"/ruta/al/michi.gif"}
```

`enviar_audio`, `enviar_video` y `enviar_pdf` también aceptan `archivo` como ruta absoluta. Para enviar Ogg/Opus como nota de voz, agregá `nota_de_voz: true`. Los videos y PDFs admiten un pie en `texto`. El PDF conserva su nombre original.

### API de Baileys

Pedí el catálogo con `{"accion":"ayuda"}` o una firma con `{"accion":"ayuda","metodo":"sendMessage"}`. La acción `api` acepta el nombre y los argumentos posicionales de los métodos del socket. Incluye operaciones para contactos, grupos, comunidades, canales, archivos, reacciones y privacidad. Los permisos de tu cuenta siguen aplicando. El catálogo se obtiene de la versión instalada. Las propiedades internas y las llamadas que requieren callbacks JavaScript quedan fuera de la interfaz JSON.

```json
{"accion":"api","metodo":"groupMetadata","argumentos":["<id del grupo>"]}
```

Para mandar archivos con `sendMessage`, Baileys acepta un contenido como `{"document":{"url":"/ruta/al/archivo.pdf"},"mimetype":"application/pdf","fileName":"archivo.pdf"}` después del ID del destinatario. Para datos binarios en JSON, usá `{"type":"Buffer","data":"<base64>"}`.

## Datos locales

El servidor MCP usa stdio. Un proceso local mantiene la conexión de WhatsApp y atiende por un socket Unix en un directorio privado de tu usuario. Arranca al usar la herramienta y recupera la sesión tras reiniciarse. Las credenciales, el historial SQLite por cuenta, los adjuntos y la página de vinculación viven en `~/.local/share/baileys-mcp/`. Podés elegir otra ubicación con `BAILEYS_DATA_DIR`. El QR se retira al completar la vinculación.

Para desvincular la cuenta, quitá el dispositivo desde WhatsApp. Para quitar la herramienta de Claude Code, ejecutá `claude mcp remove --scope user whatsapp`. En Claude Desktop, quitá la entrada `whatsapp` de `mcpServers` y reiniciá la app. En Codex, ejecutá `codex mcp remove whatsapp`. Los archivos que ya descargaste permanecen en tu computadora.

## Pruebas

`npm test` comprueba la sincronización local, la búsqueda, los grupos, las citas, la entrega de adjuntos al cliente MCP y la generación de mensajes de imagen con Baileys. Las pruebas usan adjuntos de ejemplo y simulan la subida a WhatsApp.
