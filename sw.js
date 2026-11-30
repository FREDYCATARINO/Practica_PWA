
importScripts("./db-helper.js");

const CACHE_STATIC_NAME = "static-outbox-v3";

const STATIC_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./db-helper.js",
  "./app.js",
  "./manifest.json"
];

// Instalar y guardar archivos en caché
self.addEventListener("install", (event) => {
  console.log("[SW] Instalando y guardando archivos...");

  event.waitUntil(
    caches.open(CACHE_STATIC_NAME)
      .then((cache) => cache.addAll(STATIC_FILES))
      .then(() => self.skipWaiting())
      .catch((error) => {
        console.error("[SW] Error guardando caché:", error);
        throw error;
      })
  );
});

// Activar y eliminar cachés antiguas
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_STATIC_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Interceptar solicitudes y responder desde caché offline
self.addEventListener("fetch", (event) => {
  const request = event.request;

  // No interceptar peticiones que no sean GET
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // No guardar ni interceptar APIs externas
  if (url.origin !== self.location.origin) return;

  // Navegación: intentar red y utilizar index.html como respaldo
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copia = response.clone();
            caches.open(CACHE_STATIC_NAME)
              .then((cache) => cache.put("./", copia));
          }
          return response;
        })
        .catch(async () => {
          return (
            await caches.match(request) ||
            await caches.match("./index.html") ||
            Response.error()
          );
        })
    );
    return;
  }

  // Archivos estáticos: caché primero
  event.respondWith(
    caches.match(request).then(async (cached) => {
      if (cached) return cached;

      try {
        const response = await fetch(request);

        if (response.ok) {
          const cache = await caches.open(CACHE_STATIC_NAME);
          await cache.put(request, response.clone());
        }

        return response;
      } catch (error) {
        return Response.error();
      }
    })
  );
});

// Notificar a las ventanas abiertas
async function notificarClientesActualizacion() {
  const clientes = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true
  });

  clientes.forEach((cliente) => {
    cliente.postMessage({
      tipo: "OUTBOX_SINCRONIZADO",
      timestamp: Date.now()
    });
  });
}

// Sincronizar registros pendientes
async function sincronizarPendientesSW() {
  console.log("[SW] Buscando registros pendientes...");

  const registros = await obtenerTodosLosRegistros();

  const pendientes = registros.filter(
    (item) => item.estado === "pendiente"
  );

  if (pendientes.length === 0) return;

  for (const item of pendientes) {
    const respuesta = await fetch(
      "https://jsonplaceholder.typicode.com/posts",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          title: item.title,
          body: item.body
        })
      }
    );

    if (!respuesta.ok) {
      throw new Error(
        `Error HTTP ${respuesta.status}, registro ${item.id}`
      );
    }

    await actualizarEstadoRegistro(
      item.id,
      "sincronizado"
    );
  }

  await notificarClientesActualizacion();
}

// Background Sync
self.addEventListener("sync", (event) => {
  if (event.tag === "sync-reportes") {
    event.waitUntil(
      sincronizarPendientesSW()
    );
  }
});
