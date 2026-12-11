# ADR001: Technology Stack for the Payments and Notifications Services

**Equipo:** C · **Arquitecto:** Juan Vianchá · **Fecha:** 18 de noviembre de 2026 · **Estado:** Aceptada

## Contexto
El equipo C, de 3 personas, construye dos servicios autónomos: Payments, un monedero con saldo simulado, y Notifications, que registra y envía avisos simulados. Según DEC03, cada equipo elige su lenguaje, framework y base de datos; según DEC05, cada servicio tiene su propia base de datos en su propio contenedor. El equipo debe entregar un servicio funcional con pruebas unitarias para el H2, el 23 de noviembre, con poco tiempo disponible.

Atributos de calidad que priorizamos:
- **Integridad del saldo:** un pago nunca debe descontar dos veces ni dejar el saldo negativo.
- **Disponibilidad:** Notifications puede caerse sin impedir el pago, como exige la prueba de resiliencia.
- **Modificabilidad:** contrato OpenAPI claro y código fácil de cambiar.
- **Rendimiento:** respuestas rápidas en la hora del almuerzo.

## Decisión
- **Lenguaje:** Python 3.12.
- **Framework:** FastAPI, que genera OpenAPI y Swagger UI automáticamente y valida con Pydantic.
- **Base de datos:** PostgreSQL 16, **una instancia por servicio**, `payments-db` y `notifications-db`, cada una en su contenedor.
- **Acceso a datos:** SQLAlchemy con transacciones.
- **Pruebas:** pytest para las unitarias y Schemathesis para las de contrato a partir del OpenAPI.
- **Empaquetado:** un Dockerfile por servicio; configuración por variables de entorno.
- **Logs:** salida estándar con el `X-Correlation-ID` de cada petición.

## Alternativas consideradas
| Opción | Ventaja | Por qué no |
|---|---|---|
| Spring Boot + MySQL | Muy usado en la industria | Arranque y configuración más pesados para el tiempo disponible |
| Node.js + Express + MongoDB | Prototipado rápido | Sin transacciones ACID sencillas para el saldo; menos garantías de consistencia |
| SQLite | Muy simple | No cumple "base de datos en su propio contenedor" ni soporta bien la concurrencia |

## Consecuencias
- **Positivas:** el contrato OpenAPI queda casi sincronizado con el código; las transacciones de PostgreSQL protegen el saldo con un descuento con bloqueo de fila; desarrollo rápido para el H2.
- **Negativas:** dos bases PostgreSQL consumen más memoria en Docker Compose; Python es más lento que los lenguajes compilados bajo carga alta, algo que se medirá en la tabla de mediciones.
- **Riesgo aceptado:** ambos servicios comparten tecnología, así que una falla de librería afecta a los dos.

## Relación con los atributos de calidad
Integridad y disponibilidad: ver ADR002. Rendimiento y modificabilidad: se medirán en H3 y H4.
