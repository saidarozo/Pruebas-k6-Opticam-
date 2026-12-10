import http from "k6/http";
import { sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

const datos = JSON.parse(open("./datos-entregas.json"));

// ==========================================
// MÉTRICAS PERSONALIZADAS POR OPERACIÓN
// ==========================================
const tPendientes = new Trend("t_pendientes", true);
const tIniciar = new Trend("t_iniciar", true);
const tDetalleEnvio = new Trend("t_detalle_envio", true);
const tEnEntrega = new Trend("t_en_entrega", true);
const tEntregar = new Trend("t_entregar", true);
const tVerificacion = new Trend("t_verificacion", true);
const tAjeno = new Trend("t_ajeno", true);
const tInvalido = new Trend("t_invalido", true);

const errPendientes = new Rate("err_pendientes");
const errIniciar = new Rate("err_iniciar");
const errDetalleEnvio = new Rate("err_detalle_envio");
const errEnEntrega = new Rate("err_en_entrega");
const errEntregar = new Rate("err_entregar");
const errVerificacion = new Rate("err_verificacion");
const errAjeno = new Rate("err_ajeno");
const errInvalido = new Rate("err_invalido");

// ==========================================
// CONFIGURACIÓN DE CARGA Y UMBRALES
// ==========================================
export const options = {
  scenarios: {
    gestion_entregas: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 10 },
        { duration: "1m", target: 10 },
        { duration: "30s", target: 30 },
        { duration: "1m", target: 30 },
        { duration: "30s", target: 0 },
      ],
      exec: "gestionarEntregas",
    },
  },
  thresholds: {
    // Globales
    http_req_duration: ["p(95)<1500"],
    http_req_failed: ["rate<1"],

    // Por operación (ajusta según tu SLA)
    t_pendientes: ["p(95)<700"],
    t_iniciar: ["p(95)<700"],
    t_detalle_envio: ["p(95)<500"],
    t_en_entrega: ["p(95)<700"],
    t_entregar: ["p(95)<700"],
    t_verificacion: ["p(95)<500"],
    t_ajeno: ["p(95)<400"],
    t_invalido: ["p(95)<400"],

    err_pendientes: ["rate<0.01"],
    err_iniciar: ["rate<0.01"],
    err_detalle_envio: ["rate<0.01"],
    err_en_entrega: ["rate<0.01"],
    err_entregar: ["rate<0.01"],
    err_verificacion: ["rate<0.01"],
    // err_ajeno y err_invalido esperan 4xx → NO se ponen thresholds de rate
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";
const API_LOGIN = `${BASE_URL}/api/auth/login`;
const API_ENTREGAS = `${BASE_URL}/api/distribucion`;

// ==========================================
// LOGIN UNA SOLA VEZ (setup)
// ==========================================
export function setup() {
  const res = http.post(
    API_LOGIN,
    JSON.stringify({
      email: datos.credenciales_repartidor.email,
      contrasena: datos.credenciales_repartidor.contrasena,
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
// HELPER: mide una petición y registra métricas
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
// FLUJO DE GESTIÓN DE ENTREGAS (solo rendimiento)
// ==========================================
export function gestionarEntregas(data) {
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      "Content-Type": "application/json",
    },
  };

  const idDistribucion = datos.distribucion_prueba.id_distribucion;

  // 1. Consultar pedidos PENDIENTES
  const resPendientes = http.get(`${API_ENTREGAS}/pendientes`, authHeaders);
  medir(resPendientes, tPendientes, errPendientes);
  sleep(1);

  // 2. Iniciar entrega
  const resIniciar = http.put(
    `${API_ENTREGAS}/${idDistribucion}/iniciar`,
    {},
    authHeaders,
  );
  const inicioExitoso = resIniciar.status >= 200 && resIniciar.status < 300;
  // Si ya fue iniciada/entregada (400/409), es esperado por concurrencia
  medir(resIniciar, tIniciar, errIniciar, !inicioExitoso);
  sleep(1);

  // 3. Ver detalle (si el inicio fue exitoso)
  if (inicioExitoso) {
    const resDetalle = http.get(
      `${API_ENTREGAS}/${idDistribucion}`,
      authHeaders,
    );
    medir(resDetalle, tDetalleEnvio, errDetalleEnvio);
    sleep(1);
  }

  // 4. Consultar pedidos EN_ENTREGA
  const resEnEntrega = http.get(`${API_ENTREGAS}/en-entrega`, authHeaders);
  medir(resEnEntrega, tEnEntrega, errEnEntrega);
  sleep(1);

  // 5. Marcar como entregado
  const entregaPayload = JSON.stringify({
    observaciones: "Entregado en portería. Cliente no estaba.",
  });
  const resEntregar = http.put(
    `${API_ENTREGAS}/${idDistribucion}/entregar`,
    entregaPayload,
    authHeaders,
  );
  const entregaExitosa = resEntregar.status >= 200 && resEntregar.status < 300;
  // Si ya fue entregada (400/409), es esperado por concurrencia
  medir(resEntregar, tEntregar, errEntregar, !entregaExitosa);
  sleep(1);

  // 6. Verificar estado final (si la entrega fue exitosa)
  if (entregaExitosa) {
    const resVerificacion = http.get(
      `${API_ENTREGAS}/${idDistribucion}`,
      authHeaders,
    );
    medir(resVerificacion, tVerificacion, errVerificacion);
    sleep(1);
  }

  // 7. Distribución ajena (403/404 esperado, NO fallo)
  const resAjeno = http.put(`${API_ENTREGAS}/999/iniciar`, {}, authHeaders);
  medir(resAjeno, tAjeno, errAjeno, true);
  sleep(1);

  // 8. Iniciar entrega ya entregada (400/409 esperado, NO fallo)
  const resInvalido = http.put(
    `${API_ENTREGAS}/${idDistribucion}/iniciar`,
    {},
    authHeaders,
  );
  medir(resInvalido, tInvalido, errInvalido, true);

  sleep(2);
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
    ["Ver pendientes", "t_pendientes", "err_pendientes"],
    ["Iniciar entrega", "t_iniciar", "err_iniciar"],
    ["Detalle tras iniciar", "t_detalle_envio", "err_detalle_envio"],
    ["Ver EN_ENTREGA", "t_en_entrega", "err_en_entrega"],
    ["Marcar entregado", "t_entregar", "err_entregar"],
    ["Verificación final", "t_verificacion", "err_verificacion"],
    ["Distribución ajena (4xx ok)", "t_ajeno", "err_ajeno"],
    ["Iniciar ya entregada (4xx ok)", "t_invalido", "err_invalido"],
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
      <title>Reporte de Rendimiento - Gestión de Entregas</title>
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
        <h1>📊 Reporte de Rendimiento: Gestión de Entregas</h1>
        <p class="subtitle">Generado el ${new Date().toLocaleString()}</p>

        <div class="veredicto ${thresholdsOk ? "aprobado" : "fallido"}">
          ${thresholdsOk ? "✅ PRUEBA APROBADA" : "❌ PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Medir el rendimiento del flujo de gestión de entregas (ver pendientes, iniciar, consultar en entrega, marcar entregado y validaciones de seguridad) bajo carga escalonada de hasta 30 repartidores concurrentes. La prueba es <strong>exclusivamente de rendimiento</strong>: no valida contenido funcional, solo tiempos de respuesta y tasa de error.</p>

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

  return { "reporte-rendimiento-entregas.html": html };
}
