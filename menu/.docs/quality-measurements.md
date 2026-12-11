# Línea base local de atributos de calidad

**Fecha:** 2026-11-28  
**Alcance:** microservicio de Menú y su PostgreSQL, sin API Gateway

## Entorno

| Componente | Configuración |
|---|---|
| Docker Engine | 29.10.1 sobre Arch Linux x86_64 |
| Recursos visibles para Docker | 12 CPU, 33.412.354.048 bytes de memoria |
| Menú | Java Temurin 25.0.5.1, Spring Boot 4.2.0, sin límites explícitos de CPU o memoria |
| Base de datos | PostgreSQL 17.6 Alpine, volumen Docker local |
| Generador de carga | Grafana k6 2.2.0, conectado por la red bridge local de Compose |
| Escenario | 10 usuarios virtuales, 20 segundos, `GET /api/v1/products?isAvailable=true` |

## Rendimiento

| Métrica | Resultado |
|---|---:|
| Solicitudes HTTP | 145.536 |
| Throughput | 7.276,28 req/s |
| Latencia promedio | 1,23 ms |
| Latencia mediana | 0,70 ms |
| Latencia p(90) | 2,52 ms |
| Latencia p(95) | 3,96 ms |
| Latencia máxima | 167,51 ms |
| Respuestas fallidas | 0,00 % |

La ejecución satisfizo los criterios funcionales: todas las respuestas fueron HTTP 200 y todos los cuerpos fueron arreglos JSON. Estas cifras son una línea base local, no un SLA. Para comparar tecnologías se deben repetir los escenarios con la misma carga, recursos, topología y estado de calentamiento.

## Resiliencia ante PostgreSQL no disponible

| Comprobación | Resultado |
|---|---:|
| Salud antes de la caída | 200 UP |
| Detección de la caída | 503 SERVICE_NOT_READY en menos de 1 s |
| Recuperación después de iniciar PostgreSQL | 200 UP en 1 s |
| Reinicios del proceso de Menú | 0 |
| Catálogo después de recuperar | 200 |

La resolución temporal del ejecutor es de un segundo; el valor observado de detección fue `0 s`, por eso se reporta como menos de un segundo. La recuperación mantuvo el mismo identificador de contenedor y el mismo contador de reinicios de Menú.

## Reproducción

```bash
./quality-tests/run-resilience.sh
./quality-tests/run-performance.sh
```

Los resultados detallados de cada nueva ejecución quedan en `target/quality`. El procedimiento y sus límites están documentados en [ADR007](ADR007-team-A-quality-measurements.md).
