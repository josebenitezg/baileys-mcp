# Baileys MCP para Codex y Claude

Conectá WhatsApp con **Claude Desktop, Claude Code o Codex** mediante una sola herramienta MCP, `whatsapp`. Los tres clientes usan [Baileys](https://github.com/WhiskeySockets/Baileys) y comparten la sesión local del mismo usuario. Si ya vinculaste WhatsApp desde Codex, podés usarlo desde Claude con el mismo dispositivo vinculado.

## Instalación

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

### Vincular WhatsApp

Pedí **«Consultá el estado de mi WhatsApp»**. Si es la primera vinculación, pedí **«Vinculá mi WhatsApp»**. En el teléfono abrí **Dispositivos vinculados → Vincular un dispositivo** y escaneá el QR que devuelve la herramienta. También podés abrir la página local que renueva el código automáticamente.

## Uso

| Pedido en Claude o Codex | Acción |
| --- | --- |
| Buscá el contacto Ana o el chat Equipo | `buscar_contactos`, `buscar_chats` |
| Mostrame mis grupos | `listar_grupos` |
| Leé los últimos mensajes de este grupo | `leer_mensajes` |
| Buscá los mensajes que mencionan «reunión» | `buscar_mensajes` |
| Mandá «llego a las ocho» al grupo Equipo | `enviar_texto` |
| Enviá esta foto a Ana con el pie «Ya llegamos» | `enviar_imagen` |
| Mostrame esta imagen o pasame este audio para transcribir | `leer_adjunto` |
| Guardá este PDF o video en mi Mac | `descargar_adjunto` |
| Consultá los participantes del grupo o creá una encuesta | `api` |
| Mostrame las operaciones disponibles | `ayuda` |

Para enviar, buscá primero el destinatario y usá el ID de WhatsApp que devuelve la búsqueda. También se aceptan números con código de país. Si varias personas o grupos comparten nombre, elegí el ID correcto. Para citar un mensaje, pasá su `id` junto con `chat`. Las búsquedas admiten `consulta`, `limite` y `offset`. Las lecturas cubren el historial que WhatsApp sincronizó con el dispositivo.

```json
{"accion":"enviar_imagen","chat":"<id del grupo>","archivo":"/ruta/a/foto.jpg","texto":"Foto del equipo"}
```

`leer_adjunto` recibe `chat` e `id`, guarda los bytes originales y devuelve la ruta absoluta y el MIME. También entrega bloques MCP de imagen o audio hasta 4 MiB. Para videos, documentos y archivos más grandes devuelve una referencia al archivo local. La interpretación y la transcripción dependen del cliente que recibe el adjunto. La descarga depende de que WhatsApp o el teléfono todavía tengan el archivo.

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
