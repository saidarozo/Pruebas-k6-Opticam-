import http from "k6/http";
import { sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

const datos = JSON.parse(open("./datos-distribucion.json"));

// MÉTRICAS PERSONALIZADAS POR OPERACIÓN
const tAsignar = new Trend("t_asignar", true);
const tListarDist = new Trend("t_listar_dist", true);
const tVerPedido = new Trend("t_ver_pedido", true);
const tDuplicado = new Trend("t_duplicado", true);
const tRepartidorInvalido = new Trend("t_repartidor_invalido", true);
const tNoPagado = new Trend("t_no_pagado", true);

const errAsignar = new Rate("err_asignar");
const errListarDist = new Rate("err_listar_dist");
const errVerPedido = new Rate("err_ver_pedido");
const errDuplicado = new Rate("err_duplicado");
const errRepartidorInvalido = new Rate("err_repartidor_invalido");
const errNoPagado = new Rate("err_no_pagado");

// CONFIGURACIÓN DE CARGA Y UMBRALES
export const options = {
  scenarios: {
    asignacion_distribucion: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 10 },
        { duration: "1m", target: 10 },
        { duration: "30s", target: 30 },
        { duration: "1m", target: 30 },
        { duration: "30s", target: 0 },
      ],
      exec: "asignarDistribucion",
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<1500"],
    http_req_failed: ["rate<0.01"],

    t_asignar: ["p(95)<800"],
    t_listar_dist: ["p(95)<600"],
    t_ver_pedido: ["p(95)<500"],
    t_duplicado: ["p(95)<400"],
    t_repartidor_invalido: ["p(95)<400"],
    t_no_pagado: ["p(95)<400"],

    err_asignar: ["rate<0.01"],
    err_listar_dist: ["rate<0.01"],
    err_ver_pedido: ["rate<0.01"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";
const API_LOGIN = `${BASE_URL}/api/auth/login`;
const API_DISTRIBUCION = `${BASE_URL}/api/distribucion`;
const API_PEDIDOS = `${BASE_URL}/api/pedidos/admin/todos`;

// HELPER: mide una petición y registra métricas
function medir(res, trend, rate, errorEsperado = false) {
  trend.add(res.timings.duration);
  const esFallo = errorEsperado
    ? res.status >= 500 || res.status === 0
    : res.status >= 400 || res.status === 0;
  rate.add(esFallo);
  return res;
}

function elegir(arr) {
  if (!arr || arr.length === 0) return null;
  return arr[Math.floor(Math.random() * arr.length)];
}

// LOGIN UNA SOLA VEZ + FILTRAR PEDIDOS PAGADOS
export function setup() {
  const resLogin = http.post(
    API_LOGIN,
    JSON.stringify({
      email: datos.credenciales_admin.email,
      contrasena: datos.credenciales_admin.contrasena,
    }),
    { headers: { "Content-Type": "application/json" } },
  );

  if (resLogin.status !== 200) {
    throw new Error(`Login falló en setup(): status ${resLogin.status}`);
  }

  const token = JSON.parse(resLogin.body).data.token;
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  };

  // Listar pedidos (NO distribuciones)
  const resPedidos = http.get(API_PEDIDOS, authHeaders);
  if (resPedidos.status !== 200) {
    throw new Error(
      `No se pudo listar pedidos en setup(): status ${resPedidos.status}`,
    );
  }

  const body = JSON.parse(resPedidos.body);
  const todos = Array.isArray(body) ? body : body.data || body.pedidos || [];

  const pagados = todos.filter(
    (p) => (p.estado || "").toLowerCase() === "pagado",
  );

  const bogotaPagados = pagados
    .filter((p) => (p.ciudad_envio || "").toLowerCase().includes("bogot"))
    .map((p) => p.id_pedido);

  const otraCiudadPagados = pagados
    .filter((p) => !(p.ciudad_envio || "").toLowerCase().includes("bogot"))
    .map((p) => p.id_pedido);

  const noPagados = todos
    .filter((p) => (p.estado || "").toLowerCase() !== "pagado")
    .map((p) => p.id_pedido);

  console.log(
    `setup(): ${pagados.length} pagados ` +
      `(${bogotaPagados.length} Bogotá, ${otraCiudadPagados.length} otra ciudad), ` +
      `${noPagados.length} no pagados`,
  );

  return { token, bogotaPagados, otraCiudadPagados, noPagados };
}

// FLUJO DE ASIGNACIÓN DE DISTRIBUCIÓN
export function asignarDistribucion(data) {
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      "Content-Type": "application/json",
    },
  };

  // 1. Asignación: 50% Bogotá, 50% otra ciudad (si hay de ambos)
  const puedeBogota = data.bogotaPagados.length > 0;
  const puedeOtra = data.otraCiudadPagados.length > 0;
  let pedidoId = null;

  if (puedeBogota && puedeOtra) {
    pedidoId =
      Math.random() > 0.5
        ? elegir(data.bogotaPagados)
        : elegir(data.otraCiudadPagados);
  } else if (puedeBogota) {
    pedidoId = elegir(data.bogotaPagados);
  } else if (puedeOtra) {
    pedidoId = elegir(data.otraCiudadPagados);
  }

  if (!pedidoId) {
    console.error("No hay pedidos pagados disponibles");
    return;
  }

  const asignacionPayload = JSON.stringify({
    id_pedido: pedidoId,
    id_usuario: datos.repartidor.id_usuario,
  });

  const resAsignacion = http.post(
    API_DISTRIBUCION,
    asignacionPayload,
    authHeaders,
  );
  const asignacionExitosa =
    resAsignacion.status >= 200 && resAsignacion.status < 300;
  medir(resAsignacion, tAsignar, errAsignar);
  sleep(1);

  // 2. Verificar estado (solo si la asignación fue exitosa)
  if (asignacionExitosa) {
    const resDist = http.get(API_DISTRIBUCION, authHeaders);
    medir(resDist, tListarDist, errListarDist);

    const resPedido = http.get(`${API_PEDIDOS}/${pedidoId}`, authHeaders);
    medir(resPedido, tVerPedido, errVerPedido);
    sleep(1);
  }

  // 3. Doble asignación sobre el MISMO pedido (400/409 esperado)
  const resDuplicado = http.post(
    API_DISTRIBUCION,
    asignacionPayload,
    authHeaders,
  );
  medir(resDuplicado, tDuplicado, errDuplicado, true);
  sleep(1);

  // 4. Repartidor inexistente (400/404 esperado)
  const payloadInvalido = JSON.stringify({
    id_pedido: pedidoId,
    id_usuario: 9999,
  });
  const resInvalido = http.post(API_DISTRIBUCION, payloadInvalido, authHeaders);
  medir(resInvalido, tRepartidorInvalido, errRepartidorInvalido, true);
  sleep(1);

  // 5. Pedido no pagado (400/409 esperado)
  const pedidoNoPagado = elegir(data.noPagados);
  if (pedidoNoPagado) {
    const payloadNoPagado = JSON.stringify({
      id_pedido: pedidoNoPagado,
      id_usuario: datos.repartidor.id_usuario,
    });
    const resNoPagado = http.post(
      API_DISTRIBUCION,
      payloadNoPagado,
      authHeaders,
    );
    medir(resNoPagado, tNoPagado, errNoPagado, true);
  }

  sleep(2);
}

// ==========================================
// REPORTE HTML
// ==========================================
export function handleSummary(data) {
  const duracionTotal = (data.state.testRunDurationMs / 1000).toFixed(2);
  const p95 = data.metrics.http_req_duration.values["p(95)"].toFixed(2);
  const avg = data.metrics.http_req_duration.values.avg.toFixed(2);
  const totalPeticiones = data.metrics.http_reqs.values.count;
  const tasaFallo = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  const vusMax = data.metrics.vus_max ? data.metrics.vus_max.values.max : "N/A";

  const thresholdsOk = Object.values(data.metrics)
    .filter((m) => m.thresholds)
    .every((m) => Object.values(m.thresholds).every((t) => t.ok));

  const operaciones = [
    ["Asignar distribución", "t_asignar", "err_asignar"],
    ["Listar distribuciones", "t_listar_dist", "err_listar_dist"],
    ["Ver pedido actualizado", "t_ver_pedido", "err_ver_pedido"],
    ["Doble asignación (4xx ok)", "t_duplicado", "err_duplicado"],
    [
      "Repartidor inválido (4xx ok)",
      "t_repartidor_invalido",
      "err_repartidor_invalido",
    ],
    ["Pedido no pagado (4xx ok)", "t_no_pagado", "err_no_pagado"],
  ];

  let filasOps = "";
  operaciones.forEach(([label, trendKey, rateKey]) => {
    const t = data.metrics[trendKey];
    const r = data.metrics[rateKey];
    if (!t) return;
    const p95op = t.values["p(95)"].toFixed(2);
    const avgOp = t.values.avg.toFixed(2);
    const errPct = r ? (r.values.rate * 100).toFixed(2) : "N/A";
    const ok =
      t.thresholds &&
      Object.values(t.thresholds).every((x) => x.ok) &&
      (!r || !r.thresholds || Object.values(r.thresholds).every((x) => x.ok));
    const estado = ok
      ? '<span style="color: #155724; background-color: #d4edda; padding: 4px 8px; border-radius: 4px; font-weight: bold;">✅ OK</span>'
      : '<span style="color: #721c24; background-color: #f8d7da; padding: 4px 8px; border-radius: 4px; font-weight: bold;">❌ FALLA</span>';
    filasOps += `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #eee;">${label}</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${avgOp} ms</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${p95op} ms</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${errPct}%</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${estado}</td>
      </tr>`;
  });

  let filasThresholds = "";
  Object.entries(data.metrics).forEach(([nombre, m]) => {
    if (m.thresholds) {
      Object.entries(m.thresholds).forEach(([expr, t]) => {
        const estado = t.ok
          ? '<span style="color: green;">✅ CUMPLIDO</span>'
          : '<span style="color: red;">❌ NO CUMPLIDO</span>';
        filasThresholds += `
          <tr>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">${nombre}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">${expr}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${estado}</td>
          </tr>`;
      });
    }
  });

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Reporte de Rendimiento - Asignación de Distribución</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 40px; background: #f0f2f5; color: #333; }
        .container { max-width: 1000px; margin: auto; background: white; padding: 40px; border-radius: 10px; box-shadow: 0 4px 15px rgba(0,0,0,0.05); }
        h1 { color: #2c3e50; margin-bottom: 5px; }
        .subtitle { color: #7f8c8d; margin-bottom: 30px; font-size: 14px; }
        .veredicto { font-size: 28px; font-weight: bold; text-align: center; padding: 25px; border-radius: 10px; margin: 30px 0; letter-spacing: 1px; }
        .aprobado { background: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
        .fallido { background: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
        h2 { color: #34495e; border-bottom: 2px solid #ecf0f1; padding-bottom: 10px; margin-top: 30px; }
        .resumen { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 20px; }
        .card { background: #f8f9fa; padding: 20px; border-radius: 8px; border-left: 4px solid #3498db; }
        .card p { margin: 5px 0; font-size: 15px; }
        .card strong { color: #2c3e50; }
        table { width: 100%; border-collapse: collapse; margin-top: 20px; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 5px rgba(0,0,0,0.05); }
        th { background: #34495e; color: white; padding: 15px; text-align: left; font-weight: 600; }
        td { padding: 12px 15px; border-bottom: 1px solid #eee; }
        tr:last-child td { border-bottom: none; }
        .footer { text-align: center; margin-top: 40px; color: #bdc3c7; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>📊 Reporte de Rendimiento: Asignación de Distribución</h1>
        <p class="subtitle">Generado el ${new Date().toLocaleString()}</p>

        <div class="veredicto ${thresholdsOk ? "aprobado" : "fallido"}">
          ${thresholdsOk ? "✅ PRUEBA APROBADA" : "❌ PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Medir el rendimiento del flujo de asignación de distribuciones (asignación a repartidor/ADMIN, verificación de estado, doble asignación y validaciones de rechazo) bajo carga escalonada de hasta 30 administradores concurrentes. La prueba es <strong>exclusivamente de rendimiento</strong>: no valida contenido funcional, solo tiempos de respuesta y tasa de error.</p>

        <h2>⚙️ Resumen de Ejecución</h2>
        <div class="resumen">
          <div class="card">
            <p><strong>Duración total:</strong> ${duracionTotal} segundos</p>
            <p><strong>Peticiones HTTP:</strong> ${totalPeticiones}</p>
            <p><strong>VUs máximas:</strong> ${vusMax}</p>
          </div>
          <div class="card">
            <p><strong>Tasa de fallo HTTP:</strong> ${tasaFallo}%</p>
            <p><strong>Tiempo promedio:</strong> ${avg} ms</p>
            <p><strong>p(95) global:</strong> ${p95} ms</p>
          </div>
        </div>

        <h2>📋 Rendimiento por Operación</h2>
        <table>
          <thead>
            <tr>
              <th>Operación</th>
              <th style="text-align:center;">Promedio</th>
              <th style="text-align:center;">p(95)</th>
              <th style="text-align:center;">Tasa error</th>
              <th style="text-align:center;">Estado</th>
            </tr>
          </thead>
          <tbody>${filasOps}</tbody>
        </table>

        <h2>🎚️ Umbrales (Thresholds)</h2>
        <table>
          <thead>
            <tr>
              <th>Métrica</th>
              <th>Umbral</th>
              <th style="text-align:center;">Estado</th>
            </tr>
          </thead>
          <tbody>${filasThresholds}</tbody>
        </table>

        <div class="footer">
          Reporte generado automáticamente por k6 para el proyecto Óptica Balamb.
        </div>
      </div>
    </body>
    </html>
  `;

  return { "reporte-rendimiento-distribucion.html": html };
}
