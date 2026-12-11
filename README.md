# Sistema de pedidos de la Cafetería UPTC

Plataforma académica de pedidos para una cafetería universitaria, construida con microservicios independientes y contratos OpenAPI. Un cliente puede autenticarse, consultar el menú, crear y pagar un pedido con saldo simulado, seguir su preparación y recibir una notificación cuando esté listo. El personal de cafetería gestiona el avance de los pedidos y los administradores mantienen el catálogo y los monederos.

El repositorio reúne la interfaz web, la plataforma de acceso y cinco capacidades de negocio. Cada servicio es dueño de sus datos, se empaqueta en Docker y se integra mediante REST/JSON a través de un API Gateway.

> La implementación usa la convención acordada en inglés: `CUSTOMER`, `CAFETERIA`, `ADMIN`, rutas como `/orders` y estados como `CREATED`. Las equivalencias con el enunciado original están documentadas en [orders/README.md](orders/README.md#equivalencias-entre-el-enunciado-y-la-implementación).

## Arquitectura

```mermaid
flowchart LR
    U[Usuario] -->|HTTPS| GW[Caddy<br/>API Gateway]

    subgraph Plataforma[Plataforma de acceso]
        WEB[React SPA + BFF]
        GW
        AUTH[Auth Service<br/>Go]
        KC[Keycloak]
        PDB[(PostgreSQL<br/>auth + Keycloak)]
    end

    U -->|Aplicación web| WEB
    WEB -->|OIDC: code + PKCE| KC
    WEB -->|Bearer JWT| GW
    GW -->|forward_auth| AUTH
    AUTH -->|Admin API / tokens / JWKS| KC
    AUTH --> PDB
    KC --> PDB

    subgraph Negocio[Microservicios de negocio]
        MENU[Menú<br/>Java + Spring Boot]
        ORD[Pedidos<br/>Python + FastAPI]
        PAY[Pagos<br/>Python + FastAPI]
        NOTIF[Notificaciones<br/>Python + FastAPI]
    end

    GW -->|Identidad confiable| MENU
    GW -->|Identidad confiable| ORD
    GW -->|Identidad confiable| PAY
    GW -->|Identidad confiable| NOTIF

    ORD -->|Token SERVICE vía Gateway| MENU
    ORD -->|Token SERVICE vía Gateway| PAY
    ORD -.->|Best effort vía Gateway| NOTIF

    MENU --> MDB[(PostgreSQL Menu)]
    ORD --> ODB[(PostgreSQL Orders)]
    PAY --> PAYDB[(PostgreSQL Payments)]
    NOTIF --> NDB[(PostgreSQL Notifications)]
```

### Flujo de una petición

1. El navegador inicia sesión con Keycloak mediante Authorization Code + PKCE. El BFF conserva los tokens en el servidor y entrega al navegador únicamente una cookie `HttpOnly`.
2. El BFF llama al gateway con el JWT. Caddy elimina cabeceras de identidad enviadas por el cliente y delega la validación RS256 y la autorización de la ruta al servicio Auth.
3. El gateway inyecta `X-User-ID`, `X-User-Role`, `X-Correlation-ID` y `X-Gateway-Secret`, y dirige la petición al microservicio correspondiente. El JWT no se reenvía a los servicios de negocio.
4. Pedidos obtiene un token de cuenta técnica `svc-orders` con rol `SERVICE` para consultar Menú, cobrar en Pagos y registrar eventos en Notificaciones, siempre a través del gateway.
5. Cada servicio persiste exclusivamente en su propia base de datos. No hay acceso directo a las tablas de otro servicio.

## Componentes

| Componente | Responsabilidad | Tecnología | Puerto local | Persistencia / documentación |
|---|---|---|---:|---|
| [Frontend](frontend/README.md) | Landing, acceso OIDC y catálogo; BFF y proxy seguro hacia la API | React 18, TypeScript, Vite, Three.js, GSAP, Node 22 | `5173` en desarrollo, `8787` en contenedor | Sesiones en memoria del BFF |
| [Gateway](gateway/README.md) | Punto de entrada, TLS, enrutamiento, rate limit, cabeceras seguras y errores comunes | Caddy 2.10 con `caddy-ratelimit` | `80` / `443` | Configuración y logs |
| [Autenticación](auth/README.md) | Fachada sobre Keycloak, registro/login, verificación JWT, RBAC, auditoría y protección Unicode | Go 1.26, Keycloak 26.4 | `8090` interno | PostgreSQL 16: bases `auth` y `keycloak` |
| [Menú](menu/README.md) | Productos, categorías, precios, disponibilidad y retiro lógico | Java 25, Spring Boot 4.2, JPA, Flyway | `8081` | PostgreSQL 17.6 |
| [Pedidos](orders/README.md) | Creación, totales, pago, ciclo de estados y orquestación | Python 3.12, FastAPI, SQLAlchemy 2 | `8082` | PostgreSQL 16 |
| [Pagos](payments/README.md) | Monederos, recargas y cobros atómicos e idempotentes | Python 3.12, FastAPI, SQLAlchemy 2 | `8083` | PostgreSQL 16 |
| [Notificaciones](notifications/README.md) | Registro, consulta y lectura de avisos `ORDER_PAID` y `ORDER_READY` | Python 3.12, FastAPI, SQLAlchemy 2 | `8084` | PostgreSQL 16 |

La interfaz web implementa actualmente la experiencia visual, el inicio/registro de sesión y el catálogo real. Los flujos completos de pedidos, pagos y notificaciones están disponibles en las APIs y en las colecciones de pruebas, pero aún no tienen todas sus pantallas en el frontend.

## Flujo de negocio

Pedidos es el orquestador del caso de uso principal:

1. `CUSTOMER` crea un pedido. Pedidos consulta Menú, rechaza productos inexistentes o agotados y guarda una instantánea del nombre y precio de cada producto.
2. Al pagar, Pedidos solicita a Pagos un cobro por el total. Pagos bloquea el monedero, evita saldos negativos y usa `orderId` como clave de idempotencia para impedir cobros duplicados.
3. Con el cobro aprobado, el pedido pasa a `PAID` y se intenta registrar `ORDER_PAID`. Una caída de Notificaciones no revierte ni bloquea la compra.
4. `CAFETERIA` avanza el pedido. Al llegar a `READY`, se intenta registrar `ORDER_READY`.
5. El cliente consulta sus pedidos y notificaciones; el personal y los administradores pueden consultar todos los pedidos según la política de cada operación.

```text
CREATED ──► PAID ──► IN_PREPARATION ──► READY ──► DELIVERED
   │
   └──► CANCELLED   (solo antes del pago)
```

Una transición fuera de esta máquina de estados devuelve `409 INVALID_TRANSITION`.

## API y roles

Todos los contratos siguen OpenAPI 3.0.3 y son la fuente de verdad de las interfaces:

- Plataforma y autenticación: [gateway/.docs/openapi.yaml](gateway/.docs/openapi.yaml)
- Menú: [menu/.docs/openapi.yaml](menu/.docs/openapi.yaml)
- Pedidos: [orders/.docs/openapi.yaml](orders/.docs/openapi.yaml)
- Pagos: [payments/.docs/openapi.yaml](payments/.docs/openapi.yaml)
- Notificaciones: [notifications/.docs/openapi.yaml](notifications/.docs/openapi.yaml)

| Área | Operaciones principales | Roles |
|---|---|---|
| Auth | registro, login, refresh, logout, perfil y auditoría | Público, cualquier usuario autenticado; auditoría solo `ADMIN` |
| Menú | listar/consultar productos | Usuarios autenticados y `SERVICE` para consulta por id |
| Menú | crear, reemplazar o retirar productos | `ADMIN` |
| Menú | cambiar disponibilidad | `CAFETERIA`, `ADMIN` |
| Pedidos | crear, pagar o cancelar un pedido propio | `CUSTOMER` |
| Pedidos | listar y consultar | `CUSTOMER` ve los propios; `CAFETERIA` y `ADMIN` ven todos |
| Pedidos | avanzar estado | `CAFETERIA` en el servicio; el gateway también admite `ADMIN`, pero la regla interna prevalece |
| Pagos | consultar monedero propio / consultar pago | `CUSTOMER`; `ADMIN` también puede consultar pagos |
| Pagos | recargar monedero | `ADMIN` |
| Pagos | ejecutar cobro | `SERVICE` |
| Notificaciones | crear aviso | `SERVICE` |
| Notificaciones | listar y marcar como leído | `CUSTOMER`, solo recursos propios |

Los errores de la plataforma usan `application/problem+json` con `timestamp`, `status`, `error`, `code`, `message`, `path`, `correlationId` y `details`.

## Ejecución local

### Opción 1: interfaz con simulaciones

Es la forma más rápida de explorar el frontend sin credenciales, Docker ni servicios externos. Requiere Node.js 22.9 o superior.

```bash
cd frontend
npm ci
npm run dev:mock
```

Abrir `http://localhost:5173`. El modo mock simula BFF, Keycloak y Menú; sus usuarios y datos se reinician con el proceso.

### Opción 2: plataforma y autenticación reales con upstreams simulados

Requiere Docker con Compose v2. Levanta Caddy, Frontend/BFF, Auth, Keycloak y PostgreSQL; Menú, Pedidos, Pagos y Notificaciones se sustituyen por un upstream de prueba. Este entorno está orientado a probar el gateway y la autenticación; los orígenes BFF de `.env.dev` se deben ajustar si se quiere completar OIDC desde una interfaz local concreta.

```bash
cd gateway
docker compose --env-file .env.dev \
  -f docker-compose.yml \
  -f docker-compose.dev.yml \
  up -d --build
```

- Gateway: `https://api.cafeteria.localhost`
- Login: `https://login.cafeteria.localhost`
- Estado: `curl -k https://api.cafeteria.localhost/health/auth`

Caddy usa una CA interna, por lo que el navegador debe confiar en ella o se debe aceptar el certificado local. Keycloak puede tardar entre 60 y 90 segundos en el primer arranque. `.env.dev` contiene únicamente credenciales de desarrollo.

Para detener y conservar los volúmenes:

```bash
docker compose --env-file .env.dev \
  -f docker-compose.yml \
  -f docker-compose.dev.yml \
  down
```

### Opción 3: microservicios por separado

Cada equipo mantiene un Compose autónomo. Esto permite desarrollar contra bases propias y, en Pedidos, contra mocks de sus dependencias.

```bash
# Menú: requiere completar MENU_DB_PASSWORD y GATEWAY_SHARED_SECRET
cd menu
cp .env.example .env
docker compose -f compose.yml up --build

# Pedidos: incluye mocks de Menú, Pagos, Notificaciones y Keycloak
cd ../orders
docker compose up --build

# Pagos
cd ../payments
cp .env.example .env
docker compose up --build

# Notificaciones
cd ../notifications
cp .env.example .env
docker compose up --build
```

Los valores `CHANGE_ME` deben reemplazarse fuera de desarrollo. Auth no tiene un Compose independiente: se ejecuta con Keycloak y PostgreSQL desde `gateway/`.

### Integración completa

No existe un `docker-compose.yml` en la raíz que levante todos los servicios reales. El despliegue integrado es distribuido:

1. Menú, Pedidos, Pagos y Notificaciones se despliegan con sus Compose de producción.
2. Sus URL HTTPS se configuran en `MENU_UPSTREAM`, `ORDERS_UPSTREAM`, `PAYMENTS_UPSTREAM` y `NOTIFICATIONS_UPSTREAM` dentro del entorno de `gateway/`.
3. Todos comparten el mismo `GATEWAY_SHARED_SECRET`; Pedidos recibe además el secreto OIDC de `svc-orders`.
4. El gateway es el único punto público de la API y los servicios restringen el acceso directo mediante red o firewall.

Las guías operativas detalladas están en `gateway/README.md` y en los directorios `deploy/` de Pedidos, Pagos y Notificaciones.

## Configuración y seguridad

Cada módulo incluye un `.env.example`; los secretos reales no deben versionarse. Las propiedades esenciales son:

- El gateway valida JWT RS256, audiencia, emisor, cliente autorizado y política de método/ruta. La autorización fina y la propiedad de recursos se vuelven a comprobar en cada servicio.
- Las cabeceras `X-User-*` recibidas del exterior se eliminan antes de inyectar la identidad validada.
- Los servicios de negocio comparan `X-Gateway-Secret` en tiempo constante y fallan cerrados si no está configurado.
- El navegador no almacena JWT. El BFF usa una cookie de sesión `HttpOnly`, `Secure` y `SameSite=Lax`, y exige `X-Requested-With` en operaciones mutables como defensa CSRF.
- Auth aplica límites por IP y cuenta, lista de clientes permitidos y defensas Unicode NFKC/UTS #39 contra identidades visualmente confundibles.
- Los contenedores de aplicación corren sin root. Los Compose de producción añaden sistema de archivos de solo lectura, eliminación de capacidades y `no-new-privileges` donde corresponde.
- `X-Correlation-ID` se conserva o genera en el borde, se propaga entre servicios y aparece en respuestas y logs.

## Pruebas

| Módulo | Comando principal | Cobertura relevante |
|---|---|---|
| Frontend | `cd frontend && npm ci && npm run build` | TypeScript y build de producción |
| Auth | `cd auth && go test ./...` | handlers, política RBAC, rate limit, JWT y Unicode |
| Menú | `cd menu && ./mvnw clean verify` | dominio, aplicación, web, seguridad, persistencia y arquitectura |
| Menú — contrato | `cd menu && ./contract-tests/run.sh` | OpenAPI con Schemathesis |
| Pedidos | `cd orders && pip install -r requirements-dev.txt && pytest` | ciclo completo, fallos, seguridad, contratos y clientes HTTP |
| Pagos | `cd payments && pip install -r requirements-dev.txt && pytest` | API, seguridad, concurrencia e idempotencia |
| Notificaciones | `cd notifications && pip install -r requirements-dev.txt && pytest` | API, propiedad de recursos, salud y seguridad |
| Extremo a extremo | `cd gateway/e2e && npx newman run almuerzo-de-ana.postman_collection.json -e environment.json` | login, menú, pedido, pago, estados y notificaciones |

Las carpetas `quality-tests/` y los archivos `.docs/quality-measurements.md` conservan los escenarios y mediciones de rendimiento, disponibilidad y resiliencia. Algunas pruebas de Menú usan Testcontainers y requieren Docker.

## Observabilidad y resiliencia

- Todos los servicios exponen `GET /health`; los de negocio comprueban su base de datos con una consulta real.
- El gateway publica `/health/auth`, `/health/menu`, `/health/orders`, `/health/payments` y `/health/notifications`.
- Auth puede reportar `DEGRADED` si Keycloak no está disponible pero aún puede validar tokens en caché.
- Pedidos usa timeouts y no reintenta respuestas `429`. Un timeout de Pagos se trata como ambiguo y el pedido permanece en `CREATED`; reintentar es seguro gracias a la idempotencia por `orderId`.
- Notificaciones es una dependencia no crítica: sus fallos se registran sin impedir pagos o cambios de estado.
- La plataforma dispone de un perfil opcional `observability`: Filebeat → Elasticsearch → Kibana, con retención configurada de siete días.
- El Compose de plataforma crea respaldos lógicos diarios de Auth y Keycloak con retención de siete días.

## Decisiones de arquitectura

Las decisiones completas están en los directorios `.docs/` de cada módulo. Las más importantes son:

- **Contrato primero:** OpenAPI 3.0.3 define rutas, esquemas, códigos y roles antes de la implementación.
- **Base de datos por servicio:** se evita compartir tablas; la duplicación controlada, como precio y nombre en un pedido, es intencional.
- **Comunicación síncrona:** REST/JSON simplifica la interoperabilidad entre Go, Java, Python y TypeScript; timeouts e idempotencia contienen los fallos parciales.
- **Autenticación centralizada:** Keycloak emite tokens y Auth/Gateway los validan. Los servicios consumen una identidad ya verificada, protegida además por un secreto compartido.
- **Arquitectura interna apropiada al contexto:** Menú usa puertos y adaptadores; los servicios FastAPI separan rutas, esquemas, reglas, persistencia y seguridad; Auth divide configuración, handlers, política, verificación y almacenamiento.
- **Consistencia en pagos:** bloqueo de fila, restricciones de base de datos y unicidad de `orderId` garantizan un solo débito aprobado por pedido.
- **Degradación controlada:** Menú y Pagos son dependencias críticas para crear/pagar; Notificaciones es best effort.

Índices de ADR: [Plataforma](gateway/.docs/) · [Menú](menu/.docs/) · [Pedidos](orders/.docs/) · [Pagos](payments/.docs/) · [Notificaciones](notifications/.docs/).

## Estructura del repositorio

```text
.
├── auth/            Servicio Go y configuración de Keycloak
├── frontend/        SPA React, motor visual y BFF Node
├── gateway/         Caddy, Compose de plataforma, observabilidad y E2E
├── menu/            Microservicio Java/Spring y migraciones Flyway
├── orders/          Microservicio FastAPI, mocks y despliegue
├── payments/        Microservicio FastAPI de monederos y cobros
├── notifications/   Microservicio FastAPI de avisos
└── project-directives.md
```

Cada microservicio contiene su contrato en `.docs/openapi.yaml`, ADR, Dockerfile, configuración de entorno, pruebas y documentación especializada.

## Alcance y limitaciones conocidas

- La integración local de `gateway/` usa mocks para los servicios de negocio; la integración real requiere desplegarlos y configurar sus upstreams.
- Las sesiones del BFF están en memoria. Reiniciar el contenedor cierra las sesiones y el diseño presupone una sola instancia.
- Notificaciones simula el envío mediante logs; no existe integración con correo, SMS o push.
- La comunicación entre servicios es síncrona. La caída de Menú impide crear pedidos y la de Pagos impide pagarlos, aunque ninguna deja cambios parciales.
- Los esquemas de Pedidos, Pagos y Notificaciones se crean con SQLAlchemy al arrancar; Menú sí usa migraciones versionadas con Flyway.

El enunciado, los objetivos académicos, historias de usuario y decisiones globales originales están en [project-directives.md](project-directives.md).
