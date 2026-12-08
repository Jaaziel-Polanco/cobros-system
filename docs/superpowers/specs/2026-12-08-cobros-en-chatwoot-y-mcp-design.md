# Cobros dentro de Chatwoot y MCP del dueño

Fecha: 2026-12-08 · Estado: aprobado por el usuario el 2026-12-08

## Intención

El equipo de Inversiones Héctor Cordero trabaja el día entero en Chatwoot (las
conversaciones de WhatsApp con los clientes) y aparte en el sistema de cuentas
por cobrar. Saltar de un sistema a otro les quita agilidad. El objetivo es que
**todo esté en un solo lugar**:

1. El sistema de cobros completo como **apartado propio en el menú lateral** de
   Chatwoot, y la **ficha de cobros del cliente** al lado de cada conversación.
2. Un **MCP** para que el dueño, Héctor, consulte y haga cambios en cobros y en
   Chatwoot desde Claude (u otro cliente MCP), con inicio de sesión OAuth.

n8n queda fuera de todo esto.

## Metas

- Un agente abre Chatwoot, pulsa «Cuentas por Cobrar» en el menú lateral y
  trabaja en el sistema de cobros sin escribir contraseña y sin salir de
  Chatwoot. Ve exactamente lo que vería entrando a la app directamente.
- Al abrir una conversación, una pestaña «Cobros» muestra la ficha del cliente
  cuyo teléfono coincide con el contacto: cuentas, etapa, atraso, últimos
  pagos y últimos recordatorios, con acceso a abrir la ficha completa.
- Héctor conecta el MCP pegando una URL en Claude, entra con su usuario y
  contraseña de cobros, y desde ahí consulta todo y hace cambios en cobros y
  en Chatwoot, incluido mandar WhatsApp a clientes.

## No metas

- n8n (ni consultarlo ni cambiarlo).
- Acceso al MCP para agentes: es solo para el dueño.
- La app móvil de Chatwoot: los scripts del panel y las Dashboard Apps solo
  existen en la versión web.
- Rediseñar pantallas de cobros. Se reutilizan tal cual; solo se añade la
  ficha compacta.

## Anti-metas (si pasa esto, fracasó aunque funcione)

- Que un agente vea dentro de Chatwoot clientes o cuentas que no ve en la app.
- Que alguien sin sesión de Chatwoot válida obtenga una sesión de cobros.
- Que un mensaje de WhatsApp salga a un cliente sin que Héctor lo haya
  confirmado.
- Que el MCP borre datos. «Eliminar» en este sistema es desactivar.
- Que un cambio del MCP o de la integración tumbe la app de cobros o el
  servidor (1 vCPU compartida con Chatwoot y n8n; ver la memoria de builds).
- Que el panel de Chatwoot quede en blanco o lento si la app de cobros no
  responde.

## Contexto actual

- **Cobros**: Next.js 16 (App Router, Server Actions), Supabase con RLS
  (`admin` ve todo, `agente` ve lo suyo por `agente_id`), sesión en cookies de
  `@supabase/ssr` 0.8 vía `middleware.ts`. Dominio propio
  (`APP_PUBLIC_URL`). Desplegado en Easypanel en el mismo servidor que Chatwoot;
  push a `main` despliega solo. No envía cabeceras que impidan mostrarlo en un
  iframe.
- **Chatwoot**: 4.18, mismo servidor, dominio `*.easypanel.host` (distinto del
  de cobros). Una cuenta, la del negocio, con dos bandejas de WhatsApp Cloud
  API. `DASHBOARD_SCRIPTS` vacío. Los agentes de cobros tienen usuario en
  Chatwoot; en casi todos el correo coincide con el de cobros.
- **Precedente**: las demos de `trabajo/servidor` (Relectra, Tateyama…) meten
  un ítem en el menú lateral con un script cargado desde `DASHBOARD_SCRIPTS`
  que, al pulsarlo, cubre el área principal con un iframe de la app, y
  responden a un saludo por `postMessage` desde el iframe (`hola` → `puente`).
  `mcp-aurel` tiene un gateway OAuth 2.1 (descubrimiento RFC 9728/8414,
  registro dinámico RFC 7591, PKCE) en Python que valida usuario y contraseña
  contra el sistema de origen y reenvía `/mcp`.

## Enfoques considerados

### Integración en Chatwoot

| | Enfoque | Qué gana | Qué cuesta |
|---|---|---|---|
| **A (elegido)** | Mostrar la app de cobros existente en un iframe; añadir entrada SSO, ficha compacta y script del menú | Una sola app que mantener; mismos permisos (RLS) por construcción; toda mejora futura aparece en Chatwoot | Resolver la sesión dentro de un iframe de otro dominio |
| B | Mini-app aparte solo para Chatwoot (como las demos) | Libertad de diseño | Duplicar pantallas y reglas; dos sitios que mantener; riesgo de que los permisos diverjan |

Elegido A por el usuario: las demos eran sistemas nuevos; aquí el sistema ya existe.

### MCP

| | Enfoque | Qué gana | Qué cuesta |
|---|---|---|---|
| **A (elegido)** | Servicio aparte, pequeño, en el mismo servidor, con su propio OAuth | Se despliega y reinicia sin tocar la app; build liviano; aislado | Repite algo de lógica de lectura (la de escritura vive casi toda en la base: RPC y triggers) |
| B | Rutas dentro de la app Next | Reusa código | Cada cambio recompila y reinicia la app que usa el equipo; el build pesado es el que tumbó el servidor en octubre |

Elegido A por el usuario.

## Diseño · Parte 1: cobros dentro de Chatwoot

### Piezas

1. **Script del panel** `public/chatwoot-sidebar.js`, servido por la app de
   cobros con CORS abierto. Se carga desde `DASHBOARD_SCRIPTS` con el mismo
   cargador diferido que las demos (después de `load`, para no bloquear la
   bandeja nunca) y solo actúa en la cuenta indicada por `?cuenta=<id>`.
   - Inserta el ítem «Cuentas por Cobrar» al principio de `aside nav ul`,
     sobrevive a la navegación SPA (pushState/popstate/MutationObserver) y lo
     oculta si el usuario no tiene acceso (ver SSO).
   - Al pulsarlo cubre el área principal con un iframe de la app de cobros
     (posición fija a la derecha del `aside`), como las demos. Cualquier otro
     clic en el menú lo cierra.
   - Hace de **puente de identidad**: responde al saludo `cobros:hola` de
     cualquier iframe cuyo `origin` sea el de cobros con
     `cobros:puente {access-token, client, uid, expiry}` tomados de la cookie
     de sesión de Chatwoot del agente (`cw_d_session_info`). Sirve tanto al
     iframe del menú como al de la pestaña de conversación.
   - Navegación de vuelta: `cobros:abrir {url}` permite a la app pedir abrir
     una conversación de Chatwoot (mismo saneamiento de URL que las demos).
2. **Entrada SSO** en la app de cobros: `POST /api/chatwoot/sso`.
   - Recibe los datos de sesión de Chatwoot del agente; el servidor de cobros
     llama a `GET {CHATWOOT_URL}/api/v1/profile` con esas cabeceras. Si
     responde 200, toma el correo del perfil y comprueba que el usuario
     pertenece a la cuenta configurada (`CHATWOOT_ACCOUNT_ID`).
   - Busca el usuario de cobros con ese correo (activo). Si no hay, responde
     403 «sin acceso a cobros» y el script oculta el ítem.
   - Crea una sesión de Supabase para ese usuario sin contraseña
     (`auth.admin.generateLink` tipo magic link + `verifyOtp` en el servidor) y
     escribe las cookies de sesión. Los tokens de Chatwoot no se guardan: se
     usan una vez para verificar la identidad.
   - Límite de intentos por IP.
3. **Sesión dentro del iframe.** El iframe es de otro sitio, así que las
   cookies de cobros son de terceros allí. Plan:
   - El equipo usa **Chrome** (confirmado por el usuario), donde CHIPS está
     soportado; Safari no es un requisito.
   - **Primero (verificar con prueba real antes de construir encima):** cookies
     de sesión con `SameSite=None; Secure; Partitioned` (CHIPS). Funcionan en
     iframes de terceros en Chrome, Edge, Firefox y Safari reciente. En el
     contexto normal (app abierta directamente) una cookie particionada se
     comporta como una cookie normal. Riesgo a cubrir: durante la transición
     convivirán cookies viejas sin `Partitioned` con el mismo nombre; al
     escribir las nuevas hay que expirar las viejas, y comprobar que el login
     normal sigue funcionando.
   - **Plan B, si CHIPS no funciona en los navegadores del equipo:** darle a
     Chatwoot un dominio bajo el de cobros (p. ej. `chat.<dominio>`), con lo
     que ambos son el mismo sitio y las cookies `Lax` de siempre funcionan.
     Requiere un registro DNS que debe poner el usuario; se mantiene también el
     dominio actual de Chatwoot para no romper los webhooks de WhatsApp.
4. **Permitir el iframe sólo desde Chatwoot.** Cabecera
   `Content-Security-Policy: frame-ancestors 'self' <CHATWOOT_URL>` en todas
   las páginas de la app (hoy no hay ninguna, así que cualquiera podía
   enmarcarla).
5. **Ficha compacta** `GET /chatwoot/ficha`: página de la app pensada para el
   ancho de la pestaña de conversación (~400 px).
   - Se registra como Dashboard App de la cuenta («Cobros»). Al cargar pide a
     Chatwoot el contexto (`chatwoot-dashboard-app:fetch-info` → evento
     `appContext` con `contact` y `conversation`), comprobando el `origin`.
   - Busca clientes por `normalizarTelefono(contact.phone_number)` con la
     sesión del agente (RLS). Muestra por cliente: nombre, agente, cuentas
     activas con etapa, días de atraso y fecha de corte, últimos pagos,
     últimos recordatorios enviados, y un enlace «Abrir ficha completa» que
     abre el iframe grande en `/clientes/<id>`.
   - Si el teléfono no está registrado: «Este número no es cliente» (no ofrece
     crearlo en este alcance). Si hay más de un cliente con ese número
     (duplicados anteriores al bloqueo), los muestra todos y lo señala.
   - Sin sesión todavía: hace el saludo al puente y el SSO; si el agente no
     tiene acceso, lo dice.
6. **Contador opcional en el ítem**: no entra en este alcance.

### Instalación en Chatwoot

Un guion idempotente (Ruby por `rails runner`, como los `seed3_menu_lateral.rb`
de las demos) que:
- añade a `DASHBOARD_SCRIPTS` su bloque marcado `<!-- cobros -->` conservando
  lo demás;
- crea o actualiza la Dashboard App «Cobros» de la cuenta apuntando a
  `/chatwoot/ficha`.

### Datos de usuarios

El SSO empareja por correo. Antes de activar, igualar el correo de cualquier
agente cuyo correo de Chatwoot y de cobros difiera (hay al menos un caso). Los
usuarios de Chatwoot sin cuenta en cobros no ven el ítem.

## Diseño · Parte 2: MCP del dueño

### Forma

Servicio Node/TypeScript en `mcp/` dentro de este repo, con su propio
`Dockerfile`, desplegado como servicio Easypanel aparte (`negocio-ia_mcp-cobros`)
con dominio propio. Usa el SDK oficial `@modelcontextprotocol/sdk`, transporte
Streamable HTTP en `/mcp`.

### Autenticación (OAuth 2.1)

- Descubrimiento (RFC 9728 `/.well-known/oauth-protected-resource`, RFC 8414
  `/.well-known/oauth-authorization-server`), registro dinámico de clientes
  (RFC 7591), código de autorización con PKCE S256, tokens de acceso de 1 h y
  de refresco. `401` con `WWW-Authenticate: Bearer resource_metadata=…` en `/mcp`
  sin token. Mismo comportamiento que `mcp-aurel`, que ya funciona con Claude.
- Pantalla «Conectar con Inversiones Cordero»: correo y contraseña **de
  cobros**. Se valida con Supabase Auth (`signInWithPassword`). Se exige
  `rol = 'admin'`, `activo = true` y que el correo esté en `MCP_ALLOWED_EMAILS`
  (por defecto solo el de Héctor). La contraseña no se guarda.
- Se guarda cifrada (clave `MCP_SECRET`) la sesión de Supabase de esa persona
  (refresh token) en SQLite sobre un volumen. El servicio habla con la base
  **como esa persona** (su JWT): aplica RLS, `auth.uid()` queda a su nombre
  (p. ej. `registrado_por` en pagos) y aplican los triggers (teléfono único,
  reasignación de cuentas).
- Revocar: quitar el correo de `MCP_ALLOWED_EMAILS`, cambiar su contraseña de
  cobros o desactivar el usuario; el servicio comprueba en cada refresco.

### Chatwoot desde el MCP

Con el token de acceso API del usuario de Héctor en Chatwoot
(`CHATWOOT_API_TOKEN`, de su perfil), contra `CHATWOOT_URL` y la cuenta
`CHATWOOT_ACCOUNT_ID`. Lo que haga queda en Chatwoot a nombre de Héctor.

### Herramientas

Lectura (cobros):
- buscar clientes (nombre, teléfono, cédula; incluye inactivos a pedido)
- ficha de cliente (cuentas, pagos, referencias, envíos recientes)
- listar cuentas con filtros (etapa, agente, atraso mínimo/máximo, estado,
  pausadas) y totales
- pagos por rango de fechas y agente; pendientes del período
- historial de recordatorios (`envios_log`) por cliente o rango
- resumen de cartera (conteos y montos por etapa y por agente, en la base)
- sorteos y boletos (lectura)
- agentes y plantillas

Escritura (cobros), todas con la misma lógica que la app:
- registrar pago / marcar período pagado (`registrar_pago_atomico`)
- saldar, cancelar, pausar o reactivar una cuenta
- crear y editar cliente (el trigger rechaza teléfonos repetidos y el MCP
  devuelve el motivo legible); desactivar cliente
- crear y editar cuenta
- reasignar cliente a otro agente (sus cuentas activas lo siguen, por trigger)

Lectura (Chatwoot): conversaciones (filtros por bandeja, estado, agente,
etiqueta, contacto), mensajes de una conversación, contactos, agentes,
bandejas, etiquetas, plantillas de WhatsApp aprobadas de cada bandeja.

Escritura (Chatwoot):
- asignar conversación a agente o equipo, etiquetar, cambiar estado
- nota interna en una conversación
- **mandar WhatsApp**:
  - en una conversación con el cliente dentro de la ventana de 24 h: texto
    libre;
  - fuera de la ventana, o a un contacto sin conversación: solo plantilla
    aprobada, con sus parámetros; la herramienta rechaza texto libre fuera de
    ventana en vez de dejar que WhatsApp lo descarte en silencio;
  - envío a varios destinatarios: una herramienta de **vista previa** devuelve
    la lista, el total y el texto o plantilla; el envío exige el identificador
    de esa vista previa (válido 15 min), para que no salga nada que Héctor no
    haya visto y confirmado.

Ninguna herramienta borra filas. No hay herramienta de SQL libre.

### Reglas de las escrituras (resueltas tras la revisión)

- **Crear una cuenta por el MCP no dispara el aviso inmediato.** En la app,
  `createDeuda` llama a `intentarEnvioInmediato`, que manda un WhatsApp por el
  webhook de n8n con service_role. El MCP no lo hace: n8n está fuera, el MCP
  actúa solo como Héctor y ningún mensaje sale sin su confirmación. La cuenta
  entra en la siguiente corrida del cron como cualquier otra. Si Héctor quiere
  avisar al momento, usa la herramienta de envío.
- **Lógica compartida, no copiada.** La lógica de escritura que vive en
  TypeScript (`getEtapaCobranza`, `calcularDiasAtraso`, `normalizarTelefono`,
  validaciones Zod de `lib/validations`, la regla «no desactivar un cliente
  con cuentas activas» de `deleteCliente`) se importa desde `lib/` del mismo
  repo; si hace falta, se extrae a funciones puras sin dependencias de Next.
  No se mueve a la base en este alcance.
- **Todo envío de WhatsApp es en dos pasos, también a un solo cliente**:
  `vista previa` (destinatarios, número de origen, texto o plantilla con los
  valores ya rellenados por destinatario) → `enviar(id_de_vista_previa)`,
  válido 15 min. Así la confirmación no depende de que Héctor tenga activada
  la aprobación de herramientas en su cliente MCP.
- **Número de origen**: lo decide cada solicitud. Las herramientas de envío
  reciben la bandeja (`Cuentas Por Cobrar` o `Inversiones Hector Cordero`)
  como parámetro obligatorio, sin valor por defecto; Claude la elige según lo
  que pida Héctor y la vista previa muestra el número que se usará.
- **Clientes sin conversación en Chatwoot**: el MCP puede crear el contacto y
  la conversación en la bandeja de envío, solo con plantilla aprobada.
- **Plantillas por cliente**: en envíos a varios, los parámetros de la
  plantilla (nombre, monto, fecha de corte…) se rellenan por destinatario y la
  vista previa muestra cada uno.
- **Registro en `envios_log`**: cada WhatsApp enviado por el MCP se registra
  en `envios_log` con `enviado_por = 'mcp'`, `deuda_id`/`cliente_id` cuando el
  destinatario es cliente de cobros, `webhook_id` nulo y la respuesta de
  Chatwoot. Así aparece en la ficha y el anti-duplicado del cron (por deuda y
  por teléfono) lo ve. La RLS ya permite insertar al admin.

### Despliegue del servicio

- Servicio Easypanel propio con despliegue **manual** (no por el webhook de
  push), para que un push a `main` no lance dos builds a la vez en el
  servidor de 1 vCPU.
- `mcp/` se añade al `.dockerignore` de la app, y la app no lo compila.

### Registro

Tabla `mcp_acciones` (fecha, usuario, herramienta, argumentos resumidos,
resultado, ids afectados), RLS solo admin. Los pagos llevan la nota
«vía Claude».

## Restricciones

- Servidor de 1 vCPU y ~4 GB compartido: el servicio MCP debe compilar ligero
  (sin Next) y consumir poco en reposo.
- Repo público: nada de secretos, correos ni cifras de negocio en código,
  commits o documentos. Configuración por variables de entorno.
- Push a `main` despliega la app; el MCP tiene su propio servicio.
- PostgREST corta en 1000 filas sin error: toda lectura que alimente un total
  o una lista usa `leerTodasLasFilas` o agrega en la base.

## Lo decidido por el usuario

- Integración: enfoque A (reutilizar la app). MCP: enfoque A (servicio aparte).
- MCP solo para Héctor.
- Ficha de cobros en la pestaña de la conversación: sí.
- El MCP puede mandar WhatsApp a clientes y dejar notas internas.
- n8n fuera.
- Número de origen de los WhatsApp: lo decide cada solicitud.
- El equipo usa Chrome.

## Llamadas mías (corregibles)

- Login automático por correo vía la sesión de Chatwoot; sin coincidencia, sin
  acceso.
- CHIPS primero; dominio propio para Chatwoot solo si CHIPS no basta.
- `frame-ancestors` limitado a Chatwoot.
- Confirmación obligatoria (vista previa + id) para envíos masivos; plantillas
  fuera de la ventana de 24 h.
- Lista blanca de correos para el MCP además del rol admin.
- Tabla de registro de acciones del MCP.
- La ficha no crea clientes nuevos.

## Lo que queda al constructor

- Estructura interna del servicio MCP, nombres exactos de herramientas y sus
  esquemas.
- Diseño visual de la ficha compacta, siguiendo el estilo de la app.
- Pruebas: unitarias del SSO (perfil inválido, correo sin usuario, usuario
  inactivo, cuenta de Chatwoot distinta), del filtro de teléfono de la ficha,
  y de la regla de 24 h y la vista previa del MCP; prueba manual en Chrome,
  Edge y Safari del iframe con sesión.
