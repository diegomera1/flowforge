# FlowForge

**In development · Demostración local con datos sintéticos.**

[Ver la demo local · 59 s](docs/demo.mp4) · [Subtítulos en español](docs/demo.es.vtt) · [English captions](docs/demo.en.vtt)

[English](README.md) · [API](contract/openapi.json) · [Resultados](docs/evidence.md) · [Guía de estudio](docs/study.md)

Una bodega recibe la misma orden dos veces. Además, el sistema de inventario puede guardar una reserva y perder la respuesta. Para evitar una segunda reserva, FlowForge separa los intentos de entrega del identificador del efecto. Cada crédito exige revisión.

## Recorrido técnico

![Reintentar sin repetir el efecto](docs/decision.es.svg)

Sigue LAB-042 a través de dos fallos temporales y un intento correcto. El identificador de la entrega y la clave del efecto tienen responsabilidades distintas. Un reenvío no puede autorizar por sí solo una acción sensible.

[Pruebas y resultados](docs/evidence.md) · [Guía de estudio](docs/study.md) · [Asistencia de IA](docs/AI-ASSISTANCE.md)

## Ejecutar en local

Con Node 24.22.3 y npm 11, desde la raíz del repositorio, ejecuta lo siguiente.

```sh
npm ci --ignore-scripts
npm run setup
npm run build
npm run dev
```

Abre [el estudio](http://127.0.0.1:6215/). Detén el servidor con Control+C. La configuración genera una clave aleatoria en `.dev.vars`, aplica tres migraciones de D1 y carga cuatro reglas. Las siguientes ejecuciones conservan los datos locales en `.local/state`.

1. Ejecuta dos veces `npm run demo -- order-proof-1` en otra terminal. Observa el mismo identificador. La simulación devuelve dos errores y termina con un solo efecto.
2. En **Review customer credit**, elige **Send test event** y **Reply lost after saving**. Repite el envío e inspecciona la ejecución. El operador puede enviar, pero la confirmación corresponde al revisor.
3. Entra como revisor con **Switch to reviewer**, valida monto, versión y generación, marca la casilla y aprueba. La segunda entrega reconoce la escritura de la primera.
4. Vuelve al rol de operador. En **Replenish stock** selecciona **Service unavailable**. Tras tres intentos, abre **Dead letters**, revisa el error y recupera el proveedor. Se conserva la misma clave de efecto.
5. El disparador del resumen horario evita dos ejecuciones en el mismo intervalo UTC. Wrangler requiere activar el horario manualmente.

![Recuperación con el historial de dos generaciones](docs/images/recovered.png)

El [diagrama y los límites](README.md#architecture) explican cómo colaboran React, Hono, D1, R2, Queues y Workflows. El rol se puede cambiar para probar el flujo. Esta función de demostración debe permanecer local. Los créditos son ficticios. No hay cobros, correos reales ni consumo de servicios contratados.

## Verificación

Ejecuta `npx playwright install chromium`, `npm run lint`, `npm test` y `npm run e2e`. Para probar un reinicio real, usa `npm run drill`. Espera 121 segundos antes de reanudar el proceso aislado. Los fallos simulados quedan registrados a propósito.

La licencia MIT se aplica al código original. Consulta el [registro de uso de IA](docs/AI-ASSISTANCE.md) y las [decisiones](docs/adr/001-delivery.md) antes de presentar este proyecto en una entrevista.
