# ADR001: Technology Stack for the Orders Service

**Equipo:** B · **Arquitecto:** Derick Ríos · **Fecha:** 18 de noviembre de 2026 · **Estado:** Aceptado

## Contexto
El equipo B, de 3 personas, construye el servicio de Pedidos (Orders), que coordina la compra: consulta el Menú para validar productos y precios, solicita el cobro a Pagos, avisa a Notificaciones y controla el ciclo de estados del pedido. Según DEC03, cada equipo elige su lenguaje, framework y base de datos; según DEC05, el servicio tiene su propia base de datos en su propio contenedor y guarda una copia del nombre y el precio del producto al momento de la compra. El equipo debe entregar un servicio funcional con pruebas unitarias para el H2, el 23 de noviembre, y consultar el Menú real para el H3, el 26 de noviembre.

Atributos de calidad que priorizamos:
- **Consistencia del pedido:** un pedido nunca se cobra dos veces ni salta estados del ciclo de vida.
- **Disponibilidad:** si Notificaciones se cae, el pago y los cambios de estado deben completarse (prueba de resiliencia).
- **Modificabilidad:** reglas de negocio aisladas y contrato OpenAPI como fuente de verdad.
- **Rendimiento:** Pedidos hace llamadas síncronas a otros servicios, así que cada llamada tiene un tiempo límite corto.

## Decisión
- **Lenguaje:** Python 3.12.
- **Framework:** FastAPI, con validación de entrada mediante Pydantic. Swagger UI (`/docs`) muestra directamente el contrato aprobado `.docs/openapi.yaml` (contrato primero, DEC04).
- **Base de datos:** PostgreSQL 16 en su propio contenedor, `orders-db`.
- **Acceso a datos:** SQLAlchemy 2 con transacciones y bloqueo de fila (`SELECT ... FOR UPDATE`) al pagar, cancelar o cambiar el estado.
- **Cliente HTTP:** httpx, con un tiempo límite configurable (3 s por defecto) y propagación del `X-Correlation-ID`.
- **Pruebas:** pytest para las pruebas unitarias y de API; validación de las respuestas contra los esquemas del contrato con jsonschema.
- **Simulaciones:** una app FastAPI que imita Menú, Pagos y Notificaciones según sus contratos, para trabajar sin esperar a los otros equipos (regla de colaboración 3).
- **Empaquetado:** Dockerfile propio; configuración por variables de entorno.
- **Logs:** salida estándar con el `X-Correlation-ID` de cada petición.

## Alternativas consideradas
| Opción | Ventaja | Por qué no |
|---|---|---|
| Spring Boot + PostgreSQL | Muy usado en la industria, tipado fuerte | Arranque y configuración más pesados para el tiempo disponible antes del H2 |
| Node.js + Express + MongoDB | Prototipado rápido | Las transacciones con bloqueo, necesarias para evitar cobros dobles, son menos directas; el pedido y sus líneas encajan mejor en un modelo relacional |
| FastAPI con el OpenAPI generado por el código | Menos trabajo | El contrato podría desviarse del aprobado por el consejo; preferimos servir el YAML aprobado |

## Consecuencias
- **Positivas:** misma tecnología que el equipo C, lo que facilita la ayuda entre equipos; las transacciones de PostgreSQL con bloqueo de fila evitan cobrar dos veces el mismo pedido; las reglas del ciclo de vida están en un solo módulo (`app/lifecycle.py`) fácil de probar.
- **Negativas:** Python es más lento que los lenguajes compilados bajo carga alta, algo que se medirá en la tabla de mediciones; FastAPI no garantiza por sí solo que el código coincida con el YAML, por eso hay pruebas que validan las respuestas contra el contrato.
- **Riesgo aceptado:** Pedidos depende de forma síncrona de Menú y Pagos (DEC06); si alguno no responde, Pedidos devuelve 503 sin modificar datos (ver ADR002).

## Relación con los atributos de calidad
Consistencia y disponibilidad: ver ADR002. Rendimiento y modificabilidad: se medirán en H3 y H4.
