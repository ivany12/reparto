# Aviso "perdimos tu señal" (push al celu del repartidor)

Qué hace
- Si un repartidor tiene pedidos en camino y hace más de **2 min** que no manda ubicación, le llega una notificación al celu con vibración y sonido: "Perdimos tu señal. Abrí la app…".
- Se repite cada **3 min**, hasta **3 veces** por corte, y se corta sola cuando vuelve la señal.
- En el panel, la tarjeta del pedido muestra "aviso enviado al celu hace N min" y un botón **🔔 Despertar a Valen** para avisarle a mano.
- Límite técnico: la notificación no prende el GPS sola; sirve para que Valen toque y vuelva a abrir la app, que retoma el GPS.

Activarlo (una sola vez, ~15 min). Hasta que se haga, nada cambia en producción.
1. **Clave de avisos:** Firebase Console → proyecto `shivos-gestion` → ⚙ Configuración del proyecto → Cloud Messaging → *Certificados push web* → **Generar par de claves**. Copiar la clave y pegarla en `config.js` (`window.FCM_VAPID_KEY = '…'`).
2. **Plan Blaze:** Firebase Console → Funciones → *Actualizar plan* (pago por uso; con este volumen cuesta ~USD 0). Conviene poner una alerta de presupuesto de USD 5.
3. **Subir el servidor y las reglas** (desde Google Cloud Shell o una PC con Node):
   ```
   git clone https://github.com/ivany12/reparto && cd reparto && git checkout aviso-sin-senal
   npm --prefix functions install
   npx firebase-tools login --no-localhost
   npx firebase-tools deploy --only functions,firestore:rules
   ```
4. **Publicar la web:** pasar la rama `aviso-sin-senal` a `main` (GitHub Pages).
5. **Valen:** abrir `repartidor.html`, tocar **Activar avisos** y aceptar. En iPhone primero: Safari → Compartir → *Agregar a inicio* y abrir desde ese ícono.

Ajustes (en `functions/index.js`): `SIN_SENAL_MS`, `ENTRE_AVISOS_MS`, `MAX_AVISOS`.

Datos nuevos en Firestore: `reparto/shivos/tokens/{mail}` (celu de cada repartidor) y `reparto/shivos/alertas/{mail}` (avisos enviados, los escribe el servidor).

## Pedido listo que nadie salió a llevar (push + alarma)
- Cuando un pedido pasa a **Listos para salir**, a los repartidores les suena y vibra la app (si está abierta) y les llega una notificación al celu (si está cerrada o en segundo plano).
- Si nadie toca **Salir**, se insiste: en la app cada 2 min (sonido + vibración) y desde el servidor cada 3 min, hasta 4 avisos. Los recordatorios no van a quien ya está en la calle. Se corta solo al tocar Salir.
- En el panel, a los 3 min aparece un cartel "Un pedido espera que el repartidor salga en la app" con **Despachar →** y **🔔 Avisar a los repartidores**; la tarjeta dice hace cuánto.
- Para que el aviso con la app cerrada funcione hay que volver a subir las funciones (`npx firebase-tools deploy --only functions`); lo de la app abierta y el panel se activa solo al publicar la web.
