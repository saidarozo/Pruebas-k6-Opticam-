import http from "k6/http";
import { sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

const datos = JSON.parse(open("./datos-pedidos.json"));

// ==========================================
// MÉTRICAS PERSONALIZADAS
// ==========================================
const tCrear = new Trend("t_crear_pedido", true);
const tValidacion = new Trend("t_validacion", true);

const errCrear = new Rate("err_crear_pedido");
const errValidacion = new Rate("err_validacion");

// ==========================================
// CONFIGURACIÓN DE CARGA Y UMBRALES
// ==========================================
export const options = {
  scenarios: {
    creacion_pedido: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 10 },
        { duration: "1m", target: 10 },
        { duration: "30s", target: 30 },
        { duration: "1m", target: 30 },
        { duration: "30s", target: 0 },
      ],
      exec: "crearPedido",
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<2000"],
    http_req_failed: ["rate<1"],

    t_crear_pedido: ["p(95)<1500"],
    t_validacion: ["p(95)<400"],

    err_crear_pedido: ["rate<0.01"],
    // err_validacion espera 400 → no se pone threshold de rate
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";
const API_LOGIN = `${BASE_URL}/api/auth/login`;
const API_PEDIDOS = `${BASE_URL}/api/pedidos`;

// ==========================================
// LOGIN UNA SOLA VEZ (setup)
// ==========================================
export function setup() {
  const res = http.post(
    API_LOGIN,
    JSON.stringify({
      email: datos.credenciales_cliente.email,
      contrasena: datos.credenciales_cliente.contrasena,
    }),
    {
      headers: { "Content-Type": "application/json" },
    },
  );

  if (res.status !== 200) {
    throw new Error(`Login falló en setup(): status ${res.status}`);
  }

  const token = JSON.parse(res.body).data.token;
  return { token };
}

// ==========================================
// HELPER: mide y registra
// ==========================================
function medir(res, trend, rate, errorEsperado = false) {
  trend.add(res.timings.duration);
  const esFallo = errorEsperado
    ? res.status >= 500 || res.status === 0
    : res.status >= 400 || res.status === 0;
  rate.add(esFallo);
  return res;
}

// ==========================================
// FLUJO DE CREACIÓN DE PEDIDO (solo rendimiento)
// ==========================================
export function crearPedido(data) {
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      "Content-Type": "application/json",
    },
  };

  // 1. Crear pedido (con productos, dirección, ciudad y fórmula opcional)
  const esBogota = Math.random() > 0.5;
  const ciudadEnvio = esBogota
    ? datos.pedido.ciudad_bogota
    : datos.pedido.ciudad_otra;

  const pedidoPayload = JSON.stringify({
    direccion_entrega: datos.pedido.direccion_entrega,
    ciudad_envio: ciudadEnvio,
    id_formula: datos.pedido.id_formula,
    productos: datos.pedido.productos,
  });

  const resPedido = http.post(API_PEDIDOS, pedidoPayload, authHeaders);
  medir(resPedido, tCrear, errCrear);
  sleep(2);

  // 2. Validación de campos obligatorios (payload inválido → 400 esperado)
  const payloadInvalido = JSON.stringify({
    direccion_entrega: "",
    ciudad_envio: "",
    productos: [],
  });
  const resInvalido = http.post(API_PEDIDOS, payloadInvalido, authHeaders);
  medir(resInvalido, tValidacion, errValidacion, true); // errorEsperado=true

  sleep(1);
}

// ==========================================
// REPORTE HTML DE RENDIMIENTO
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
    ["Crear pedido", "t_crear_pedido", "err_crear_pedido"],
    ["Validación (400 ok)", "t_validacion", "err_validacion"],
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
      <title>Reporte de Rendimiento - Creación de Pedido</title>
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
        <h1>📊 Reporte de Rendimiento: Creación de Pedido</h1>
        <p class="subtitle">Generado el ${new Date().toLocaleString()}</p>

        <div class="veredicto ${thresholdsOk ? "aprobado" : "fallido"}">
          ${thresholdsOk ? "✅ PRUEBA APROBADA" : "❌ PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Medir el rendimiento del endpoint de creación de pedidos (<code>POST /api/pedidos</code>) bajo carga escalonada de hasta 30 clientes concurrentes. La prueba es <strong>exclusivamente de rendimiento</strong>: no valida contenido funcional, solo tiempos de respuesta y tasa de error.</p>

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

  return { "reporte-rendimiento-creacion-pedido.html": html };
}
