# GPS en segundo plano para iPhone (Traccar Client)

> **27/12:** Traccar ahora es **opcional por repartidor**. Panel → Ajustes → Repartidores → casilla **Traccar**. Sin tildar (por defecto) el repartidor sale con el mapa de la app y la pantalla prendida, y la app no le pide Traccar. Tildada, rige todo lo de abajo (en iPhone no deja «Salir» sin Traccar mandando ubicación).

Por qué: Safari o la app web de Reparto no pueden mandar la ubicación con la pantalla bloqueada ni con Google Maps adelante. La app gratis **Traccar Client** sí, y le manda la posición al servidor de Reparto. El panel y el cliente ven la moto igual que siempre (flechita, cuántos faltan y minutos).

## Una sola vez (vos)
1. Subir las funciones: Cloud Shell → `git clone` del repo → `npx firebase-tools deploy --only functions --project shivos-gestion`. La función nueva se llama `ubicacion`.
2. Panel → **Ajustes → GPS en segundo plano (iPhone) → Ver datos para el celu**. Ahí aparecen la dirección del servidor y el ID de cada repartidor (por ejemplo `enzo-xxxxxxxx`). Es privado: es la clave de la caja, no lo compartas.

## En el iPhone de Enzo (una sola vez)
1. App Store → instalar **Traccar Client** (gratis).
2. Abrirla y permitir la ubicación en **Siempre** y **Ubicación precisa**. Si no aparece «Siempre»: Ajustes → Privacidad y seguridad → Localización → Traccar Client → Siempre.
3. Cargar:
   - **Device identifier:** el ID de Enzo del panel.
   - **Server URL:** la dirección del servidor del panel (con `https://`).
   - **Frequency:** 10 segundos. **Accuracy:** High. Si hay opción de distancia o ángulo, dejar en 0 o bajo.
   - (Los nombres pueden variar un poco según la versión.)
4. Prender el interruptor **Service status**. Tiene que quedar en «Started».
5. Dejarla activa mientras reparte. No cerrarla deslizándola para arriba. Seguir usando Reparto igual (Salir, Llegué, Entregado) y Google Maps para el recorrido.

## Cómo funciona y límites
- **No sale sin Traccar:** en iPhone, si Traccar no mandó ninguna ubicación en los últimos 15 minutos (o nunca mandó), la app de Reparto no lo deja tocar «Salir» y le muestra cómo prenderlo. Se destraba solo apenas Traccar manda. Son 15 min y no menos porque Traccar deja de mandar cuando la moto está quieta. En Android no aplica (el GPS de la web alcanza).
- Si Traccar manda algo que el servidor rechaza, queda anotado en los registros de la función «ubicacion» (con la clave tapada) para ver por qué.
- Solo se usa mientras Enzo tiene pedidos **En camino** (o volviendo al local). Fuera de eso la posición se descarta y no se guarda.
- Reparto sigue usando su propio GPS cuando la app está abierta y la pantalla prendida; Traccar cubre cuando no.
- Si el panel dice «Sin señal de la moto»: abrir Traccar y revisar que esté «Started» y con ubicación en «Siempre».
- Mientras el servicio esté prendido consume algo de batería. Conviene apagarlo al terminar el turno.
- No lo pude probar con un iPhone real: la primera prueba la hacen ustedes (Enzo sale con un pedido y vos mirás el mapa con la pantalla bloqueada).
