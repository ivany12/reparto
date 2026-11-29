// Configuración pública de Firebase (identifica el proyecto; la seguridad la dan las reglas de la base).
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCIfBIxEcgK1NfBxODlb-Zfwj2jlFudZXI",
  authDomain: "shivos-gestion.firebaseapp.com",
  projectId: "shivos-gestion",
  storageBucket: "shivos-gestion.firebasestorage.app",
  messagingSenderId: "761645949791",
  appId: "1:761645949791:web:3d37ad1af8ccf95bc84cea"
};
// Local por defecto (la colección reparto/{local} en Firestore).
window.REPARTO_LOCAL = 'shivos';
// Dueño: único que puede crear el local la primera vez.
window.REPARTO_OWNER = 'ivanyacar@gmail.com';
// Clave pública de avisos (Firebase Console → Configuración del proyecto → Cloud Messaging → Certificados push web → Generar par de claves).
// Mientras esté vacía, la app del repartidor no ofrece activar avisos.
window.FCM_VAPID_KEY = 'BIDck0qJ2B6a9EW_ie3ikkCRK12sLxBhzJPAOiSAvtEoFH_NpnhPHfQw8VxI2v-FrtWE8oh_PZtZb0HEJamG-qI';
