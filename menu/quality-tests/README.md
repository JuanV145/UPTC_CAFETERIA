# Pruebas de calidad

Estos ejecutores validan atributos de calidad propios del microservicio de Menú en entornos Docker locales y aislados. No aceptan una URL de destino y eliminan sus contenedores, redes y volúmenes al terminar.

## Resiliencia

```bash
./quality-tests/run-resilience.sh
```

La prueba detiene PostgreSQL, espera `503 SERVICE_NOT_READY`, vuelve a iniciarlo y verifica que Menú recupere su salud y el catálogo sin reiniciar el proceso. Usa por defecto el puerto local `18082`; puede cambiarse con `MENU_RESILIENCE_PORT`.

## Rendimiento

```bash
./quality-tests/run-performance.sh
```

La línea base ejecuta 10 usuarios virtuales durante 20 segundos contra la consulta de productos disponibles. La intensidad se puede modificar, por ejemplo:

```bash
MENU_LOAD_VUS=20 MENU_LOAD_DURATION=30s ./quality-tests/run-performance.sh
```

El puerto local predeterminado es `18083` y puede cambiarse con `MENU_PERFORMANCE_PORT`. Los reportes se generan en `target/quality/performance-summary.md` y `target/quality/performance-summary.json`.

## Suite completa

```bash
./quality-tests/run.sh
```

Las cifras de rendimiento solo deben compararse entre ejecuciones con la misma configuración y recursos equivalentes. Los criterios automáticos comprueban corrección funcional; no representan un SLA.
