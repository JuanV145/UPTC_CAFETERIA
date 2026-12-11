# ADR003 - Unicidad del nombre de productos activos

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

El contrato define el error `409 PRODUCT_ALREADY_EXISTS`, pero no precisa cómo comparar nombres ni si un nombre puede reutilizarse después de retirar un producto. Una comparación literal permitiría duplicados visualmente equivalentes y una unicidad global impediría reutilizar nombres retirados.

## Decisión

- El nombre será único entre productos no retirados.
- Antes de almacenar un nombre se eliminarán sus espacios iniciales y finales.
- La comparación no distinguirá mayúsculas de minúsculas.
- La regla se aplicará al crear y al reemplazar productos.
- Tras el retiro lógico se podrá crear otro producto con el mismo nombre.
- El dominio comprobará la regla para emitir `PRODUCT_ALREADY_EXISTS`, y PostgreSQL la reforzará con un índice único parcial sobre el nombre normalizado de productos activos.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Comparación literal sensible a mayúsculas | Permitiría productos activos como `Jugo natural` y `jugo natural`. |
| Unicidad global, incluidos retirados | Impediría reutilizar un nombre después de retirar el producto original. |
| Validación solo en Java | Dos solicitudes concurrentes podrían superar la comprobación y crear duplicados. |
| Restricción solo en PostgreSQL | Evitaría duplicados, pero dificultaría producir de manera intencional el error de dominio acordado. |

## Consecuencias

- `Jugo natural`, `jugo natural` y `  Jugo natural  ` representan el mismo nombre activo.
- La capa de aplicación debe convertir una violación concurrente del índice en `409 PRODUCT_ALREADY_EXISTS`.
- El retiro lógico libera el nombre para un producto futuro sin alterar los datos históricos.

## Relación con los atributos de calidad

- **Integridad:** la regla se mantiene incluso bajo concurrencia.
- **Usabilidad:** evita duplicados visualmente equivalentes en el menú.
- **Modificabilidad:** la regla queda expresada tanto en el dominio como en una migración explícita.
