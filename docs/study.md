# Cómo defender FlowForge en una entrevista

## El problema en un minuto

Una tienda recibe una orden dos veces. El servicio de bodega puede perder la respuesta después de guardarla. Un operador necesita reintentar sin reservar dos veces. Si la orden produce un crédito, alguien debe revisar primero la versión y el importe. El objetivo es rastrear una acción hasta su efecto y explicar cómo se recupera cada fallo.

## Recorrido de lectura

1. `shared/domain.ts` valida los datos y restringe disparadores, montos enteros y acciones. Compara las reglas de crédito con las restricciones SQL.
2. `worker/webhooks.ts` verifica los bytes exactos. La identidad del evento se compara sobre campos normalizados. Dibuja qué queda en R2 y qué se guarda en D1 si dos solicitudes llegan juntas.
3. `migrations/0002_delivery_intent.sql` crea el registro de salida al cambiar la base. Comprueba por qué un envío fallido de la cola deja una tarea recuperable.
4. `worker/outbox.ts` entrega mensajes, identifica duplicados y busca trabajo interrumpido. Una confirmación del lanzamiento puede preceder a la caída del proceso.
5. `worker/pipeline.ts` separa esperas, verificación de la decisión y reintentos. Recorre `lost_ack` en el [registro](../results/demo-trace.json).
6. `src/Parts.tsx` almacena la versión que se edita. `src/Timeline.tsx` liga la casilla de revisión a la generación abierta. `src/App.tsx` conserva los filtros y el rol de demostración.
7. `e2e/engine.spec.ts` y `scripts/restart-test.mjs` prueban las garantías con procesos y almacenamiento locales. `e2e/ui.spec.ts` examina el recorrido visible.

## Decisiones que debes poder explicar

- Una clave por entrega permitiría duplicar una reserva. La identidad del efecto se conserva entre generaciones. Una aprobación anterior sí debe caducar.
- Un reintento síncrono bloquearía la petición. La cola desacopla la entrada y Workflows conserva el avance. El precio es tener que reconciliar estados repartidos entre sistemas.
- La tabla de efectos simula al proveedor. Para integrar uno real, exige una clave de idempotencia y una forma de consultar el resultado. Si faltan, documenta qué operaciones se detienen ante incertidumbre.
- La interfaz cambia el perfil para probar permisos. Una instalación real necesita cuentas independientes, separación por organización y reglas que impidan aprobar operaciones propias.

## Ejercicios para Diego

1. Escribe un test para un campo de referencia con espacios y comprueba si dos cuerpos distintos pueden ser el mismo evento normalizado. Explica qué bytes cubre la firma.
2. Añade un disparador sintético de devolución parcial con una condición de importe máximo. Empieza por una prueba negativa e incorpora migración, editor y contrato.
3. Crea una vista de intentos pendientes que muestre el tiempo transcurrido desde el último intento. Demuestra que el filtro accede a la segunda página.
4. Ejecuta `npm run drill` y explica la ventana de dos minutos. Propón otra política para un destino que tarda cinco minutos. No reduzcas el umbral solo para que pase la prueba.

## Preguntas y depuración

- ¿Qué pasa si R2 confirma la escritura y D1 rechaza la transacción? Busca un objeto huérfano sin exponer credenciales.
- ¿Qué diferencia hay entre una entrega repetida y dos eventos válidos para la misma orden?
- Un revisor aprobó y el estado permanece en espera. Sigue la decisión, el envío del mensaje y la instancia. ¿En qué punto usarías reconciliación?
- Una tarea tiene tres intentos y ningún efecto. Antes de recuperarla, identifica la causa y localiza el instante en que la cola de errores confirmó el registro.
- ¿Qué ocurre con una autorización antigua después de recuperar el proveedor? Muéstralo con la prueba que rechaza la generación anterior con HTTP 409.

Codex generó la implementación inicial y ejecutó las verificaciones del [informe](evidence.md). La revisión personal y los ejercicios de Diego siguen pendientes. Guarda tus respuestas y un cambio propio antes de atribuirte dominio del diseño.
