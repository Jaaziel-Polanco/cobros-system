# MCP de cobros (solo el dueño)

Servicio aparte que deja a Claude (u otro cliente MCP) consultar y cambiar
**cuentas por cobrar** y **Chatwoot** a nombre del dueño. Diseño:
`docs/superpowers/specs/2026-12-08-cobros-en-chatwoot-y-mcp-design.md` (Parte 2).

- OAuth 2.1 (descubrimiento, registro dinámico, PKCE). Claude se conecta con
  la URL `https://<dominio>/mcp`; el dueño entra con su correo y contraseña
  **de cobros**. Solo admin activo y en `MCP_ALLOWED_EMAILS`.
- Habla con Supabase **con la sesión del dueño** (RLS y triggers aplican),
  guardada cifrada en `/data/mcp.sqlite`. Con Chatwoot, con su token de API.
- Nada se borra. WhatsApp siempre en dos pasos (`preparar_whatsapp` →
  `enviar_whatsapp`). Cada cambio queda en `mcp_acciones`.

## Variables

| Variable | Qué es |
|---|---|
| `MCP_PUBLIC_URL` | URL pública del servicio (https), sin `/mcp` |
| `MCP_SECRET` | 32+ caracteres aleatorios; cifra sesiones y firma formularios. Cambiarlo desconecta a todos |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Los públicos del proyecto (no el service_role) |
| `MCP_ALLOWED_EMAILS` | Correos (de cobros) que pueden conectarse, separados por coma |
| `CHATWOOT_URL`, `CHATWOOT_ACCOUNT_ID`, `CHATWOOT_API_TOKEN` | Opcionales; sin ellas no hay herramientas de Chatwoot. El token es el de acceso del perfil del dueño en Chatwoot |
| `PORT` (8080), `MCP_DATA_DIR` (`/data`) | Ya vienen en la imagen |

## Despliegue (manual, nunca con el webhook de push)

El servidor tiene 1 vCPU compartida: el build del MCP es pequeño (esbuild,
sin Next), pero no se lanza a la vez que un build de la app.

1. Servicio nuevo en Easypanel, origen GitHub de este repo, **sin
   despliegue automático**. Build: Dockerfile `mcp/Dockerfile`, contexto la
   raíz del repo.
2. Volumen montado en `/data` (si no, cada despliegue desconecta al dueño).
3. Variables de arriba; dominio propio con https, puerto 8080.
4. Desplegar y comprobar: `GET /salud` → `{"ok":true}`;
   `GET /.well-known/oauth-authorization-server` responde con las URLs del dominio.
5. En Claude: Configuración → Conectores → añadir conector personalizado con
   `https://<dominio>/mcp`, y entrar con el usuario de cobros.

Revocar el acceso: quitar el correo de `MCP_ALLOWED_EMAILS` (o desactivar el
usuario o cambiarle la contraseña en cobros); deja de funcionar en el
siguiente refresco del token (≤ 1 h).

## Desarrollo

```bash
cd mcp && npm install && npm run build   # dist/index.js
npx vitest run mcp                        # desde la raíz del repo
cd mcp && npx tsc --noEmit -p .
```
