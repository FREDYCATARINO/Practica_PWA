
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener(
    "message",
    (event) => {
      if (
        event.data &&
        event.data.tipo === "OUTBOX_SINCRONIZADO"
      ) {
        console.log(
          "[UI] Confirmación recibida del Service Worker. Actualizando bandeja...",
        );
        renderizarColaOutbox().catch((error) => {
          console.error(
            "Falla al renderizar la cola de outbox:",
            error,
          );
        });
      }
    },
  );
}


function procesarEnvioReporte(datosFormulario) {

  const registro = {
    ...datosFormulario,
    estado: "pendiente",
    fechaCreacion: Date.now()
  };

  // Primero guardar en IndexedDB
  return guardarRegistro(registro)
    .then((id) => {

      console.log("[Outbox] Guardado como pendiente:", id);

      // Actualizar interfaz inmediatamente
      return renderizarColaOutbox().then(() => id);

    })
    .then((id) => {

      // Si no hay Internet, conservar pendiente
      if (!navigator.onLine) {
        return registrarSincronizacion();
      }

      // Intentar envío con timeout
      const controller = new AbortController();

      const timeout = setTimeout(() => {
        controller.abort();
      }, 5000);

      return fetch(
        "https://jsonplaceholder.typicode.com/posts",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(datosFormulario),
          signal: controller.signal
        }
      )
      .then((respuesta) => {
        if (!respuesta.ok) {
          throw new Error("Error HTTP " + respuesta.status);
        }

        return actualizarEstadoRegistro(
          id,
          "sincronizado"
        );
      })
      .catch((error) => {

        console.warn(
          "[Outbox] Se conserva como pendiente:",
          error
        );

        return registrarSincronizacion();

      })
      .finally(() => {
        clearTimeout(timeout);
      });

    })
    .then(() => renderizarColaOutbox());
}

// Registrar Background Sync
function registrarSincronizacion() {

  if (
    "serviceWorker" in navigator &&
    "SyncManager" in window
  ) {
    return navigator.serviceWorker.ready
      .then((registro) => {
        return registro.sync.register("sync-reportes");
      })
      .catch((error) => {
        console.warn(
          "[Outbox] No se pudo programar sincronización:",
          error
        );
      });
  }

  return Promise.resolve();
}

function sincronizarPendientesFallback() {
  console.log(
    "[Outbox] Conexión detectada. Buscando registros pendientes...",
  );

  return obtenerTodosLosRegistros().then((registros) => {
    const pendientes = registros.filter(
      (item) => item.estado === "pendiente",
    );

    if (pendientes.length === 0) {
      console.log(
        "[Outbox] No hay transacciones pendientes por sincronizar.",
      );
      return;
    }

    // Convertir cada registro pendiente en una promesa de envío + actualización
    const promesasDeEnvio = pendientes.map((item) => {
      return fetch(
        "https://jsonplaceholder.typicode.com/posts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: item.titulo,
            body: item.descripcion,
          }),
        },
      ).then((res) => {
        if (!res.ok)
          throw new Error("Falla al reintentar envío");
        // Actualizar estado en IndexedDB de 'pendiente' a 'sincronizado'
        return actualizarEstadoRegistro(
          item.id,
          "sincronizado",
        );
      });
    });

    // Esperar a que todos los reenvíos concluyan
    return Promise.all(promesasDeEnvio).then(() => {
      console.log(
        "[Outbox] Todos los registros pendientes han sido sincronizados.",
      );
      return renderizarColaOutbox();
    });
  });
}

function renderizarColaOutbox() {
  const ul = document.getElementById("lista-outbox");
  ul.innerHTML = "<li>Cargando registros...</li>";
  return obtenerTodosLosRegistros().then((registros) => {
    ul.innerHTML = "";
    if (registros.length === 0) {
      ul.innerHTML =
        "<li>No hay registros en la cola.</li>";
      return;
    }
    registros.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `${item.title} - ${item.body} - Estado: ${item.estado}`;
      ul.appendChild(li);
    });
  });
}

function purgarColaOutbox() {
  console.log(
    "[Outbox] Purga de registros sincronizados iniciada...",
  );
  const lista = obtenerTodosLosRegistros().then(
    (registros) => {
      const ids = registros
        .filter((item) => item.estado === "sincronizado")
        .map((item) => item.id);
      return Promise.all(
        ids.map((id) => eliminarRegistro(id)),
      ).then(renderizarColaOutbox);
    },
  );
}

function onSubmit(e) {
  e.preventDefault();

  const btn = document.getElementById("btn-enviar");

  btn.textContent = "Enviando...";

  const title = e.target["titulo"].value;
  const body = e.target["descripcion"].value;
  procesarEnvioReporte({ title, body }).then(() => {
    e.target.reset();
    btn.textContent = "Enviar Reporte";
    renderizarColaOutbox();
  });
}

function actualizarIndicadorRed(isOffline = true) {
  const indicador = document.getElementById("badge-red");
  if (isOffline) {
    indicador.textContent = "Sin conexión";
    indicador.classList.add("offline");
  } else {
    indicador.textContent = "En línea";
    indicador.classList.remove("offline");
  }
}

// Escuchar el regreso de la conectividad
window.addEventListener("online", () => {
  actualizarIndicadorRed(false);

  if (!("SyncManager" in window)) {
    console.log(
      "[Outbox] Navegador sin SyncManager. Ejecutando fallback por evento online...",
    );
    sincronizarPendientesFallback();
  }
});

window.addEventListener("offline", actualizarIndicadorRed);

window.addEventListener("load", () => {
  renderizarColaOutbox().catch((error) => {
    console.error(
      "Falla al renderizar la cola de outbox:",
      error,
    );
  });
  actualizarIndicadorRed(!navigator.onLine);
  document
    .getElementById("btn-purgar")
    .addEventListener("click", purgarColaOutbox);
  document
    .getElementById("form-incidencia")
    .addEventListener("submit", (e) => onSubmit(e));
});
