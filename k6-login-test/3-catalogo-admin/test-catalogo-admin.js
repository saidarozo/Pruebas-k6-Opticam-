import http from "k6/http";
import { sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

// MÉTRICAS PERSONALIZADAS POR ENDPOINT

// Cada endpoint tiene un Trend para medir tiempos
const tLista = new Trend("t_lista", true);
const tDetalle = new Trend("t_detalle", true);
const tBusqueda = new Trend("t_busqueda", true);
const tBusqVacia = new Trend("t_busqueda_vacia", true);
const tFiltroPrecio = new Trend("t_filtro_precio", true);
const tFiltroCat = new Trend("t_filtro_categoria", true);
const tFiltroMarca = new Trend("t_filtro_marca", true);
const tMarcas = new Trend("t_marcas", true);
const tCategorias = new Trend("t_categorias", true);

// Cada endpoint tiene un Rate para medir errores (status >= 400)
const errLista = new Rate("err_lista");
const errDetalle = new Rate("err_detalle");
const errBusqueda = new Rate("err_busqueda");
const errBusqVacia = new Rate("err_busqueda_vacia");
const errFiltroPrecio = new Rate("err_filtro_precio");
const errFiltroCat = new Rate("err_filtro_categoria");
const errFiltroMarca = new Rate("err_filtro_marca");
const errMarcas = new Rate("err_marcas");
const errCategorias = new Rate("err_categorias");

// ==========================================
// CONFIGURACIÓN DE CARGA Y UMBRALES
// ==========================================
export const options = {
  scenarios: {
    navegacion_catalogo_admin: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "30s", target: 10 }, // Calentamiento: subir a 10 VUs
        { duration: "1m", target: 10 }, // Estable: mantener 10 VUs
        { duration: "30s", target: 30 }, // Pico: subir a 30 VUs
        { duration: "1m", target: 30 }, // Estable en pico
        { duration: "30s", target: 0 }, // Enfriamiento: bajar a 0
      ],

      exec: "navegarCatalogoAdmin",
    },
  },
  thresholds: {
    // Globales
    http_req_duration: ["p(95)<1500"],
    http_req_failed: ["rate<0.01"],

    // Por endpoint (ajusta según tu SLA)
    t_lista: ["p(95)<800"],
    t_detalle: ["p(95)<600"],
    t_busqueda: ["p(95)<900"],
    t_busqueda_vacia: ["p(95)<400"],
    t_filtro_precio: ["p(95)<800"],
    t_filtro_categoria: ["p(95)<800"],
    t_filtro_marca: ["p(95)<800"],
    t_marcas: ["p(95)<400"],
    t_categorias: ["p(95)<400"],

    err_lista: ["rate<0.01"],
    err_detalle: ["rate<0.01"],
    err_busqueda: ["rate<0.01"],
    err_busqueda_vacia: ["rate<0.01"],
    err_filtro_precio: ["rate<0.01"],
    err_filtro_categoria: ["rate<0.01"],
    err_filtro_marca: ["rate<0.01"],
    err_marcas: ["rate<0.01"],
    err_categorias: ["rate<0.01"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";
const API_INVENTARIO = `${BASE_URL}/api/inventario`;
const API_LOGIN = `${BASE_URL}/api/auth/login`;

const ADMIN_EMAIL = __ENV.ADMIN_EMAIL || "admin@opticam.com";
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD || "Admin123!";

const PRODUCTOS_IDS = [
  1, 2, 3, 4, 5, 11, 12, 13, 14, 15, 21, 22, 23, 24, 25, 30,
];
const CATEGORIAS = ["MONTURAS", "ACCESORIOS", "GAFAS DE SOL"];
const MARCAS = ["Rayban", "Oakley", "Nike", "Generic"];

// ==========================================
// LOGIN UNA SOLA VEZ (setup)
// ==========================================
export function setup() {
  const res = http.post(
    API_LOGIN,
    JSON.stringify({
      email: ADMIN_EMAIL,
      contrasena: ADMIN_PASSWORD,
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
// HELPER: mide un GET y registra métricas
// ==========================================
function medir(url, authHeaders, trend, rate) {
  const res = http.get(url, authHeaders);
  trend.add(res.timings.duration);
  rate.add(res.status >= 400 || res.status === 0);
  return res;
}

// ==========================================
// FLUJO DE NAVEGACIÓN (solo rendimiento)
// ==========================================
export function navegarCatalogoAdmin(data) {
  const authHeaders = {
    headers: {
      Authorization: `Bearer ${data.token}`,
      "Content-Type": "application/json",
    },
  };

  // 1. Lista de productos
  medir(`${API_INVENTARIO}/productos`, authHeaders, tLista, errLista);
  sleep(1);

  // 2. Detalle de producto
  const randomId =
    PRODUCTOS_IDS[Math.floor(Math.random() * PRODUCTOS_IDS.length)];
  medir(
    `${API_INVENTARIO}/productos/${randomId}`,
    authHeaders,
    tDetalle,
    errDetalle,
  );
  sleep(1);

  // 3. Búsqueda por nombre
  medir(
    `${API_INVENTARIO}/productos?search=Montura`,
    authHeaders,
    tBusqueda,
    errBusqueda,
  );

  // 4. Búsqueda vacía
  medir(
    `${API_INVENTARIO}/productos?search=`,
    authHeaders,
    tBusqVacia,
    errBusqVacia,
  );
  sleep(1);

  // 5. Filtro por precio
  medir(
    `${API_INVENTARIO}/productos?precioMin=100000&precioMax=300000`,
    authHeaders,
    tFiltroPrecio,
    errFiltroPrecio,
  );
  sleep(1);

  // 6. Filtro por categoría
  const randomCategoria =
    CATEGORIAS[Math.floor(Math.random() * CATEGORIAS.length)];
  medir(
    console.log(`api inventario: ${API_INVENTARIO}`), // Log para depuración
    `${API_INVENTARIO}/categorias=${randomCategoria}`,
    authHeaders,
    tFiltroCat,
    errFiltroCat,
  );

  // 7. Filtro por marca
  const randomMarca = MARCAS[Math.floor(Math.random() * MARCAS.length)];
  medir(
    `${API_INVENTARIO}/productos?marca=${randomMarca}`,
    authHeaders,
    tFiltroMarca,
    errFiltroMarca,
  );
  sleep(1);

  // 8. Listar marcas
  medir(`${API_INVENTARIO}/marcas`, authHeaders, tMarcas, errMarcas);

  // 9. Listar categorías
  medir(
    `${API_INVENTARIO}/categorias`,
    authHeaders,
    tCategorias,
    errCategorias,
  );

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

  // Veredicto: todos los thresholds cumplidos
  const thresholdsOk = Object.values(data.metrics)
    .filter((m) => m.thresholds)
    .every((m) => Object.values(m.thresholds).every((t) => t.ok));

  // Tabla de rendimiento por endpoint
  const endpoints = [
    ["Lista productos", "t_lista", "err_lista"],
    ["Detalle producto", "t_detalle", "err_detalle"],
    ["Búsqueda", "t_busqueda", "err_busqueda"],
    ["Búsqueda vacía", "t_busqueda_vacia", "err_busqueda_vacia"],
    ["Filtro precio", "t_filtro_precio", "err_filtro_precio"],
    ["Filtro categoría", "t_filtro_categoria", "err_filtro_categoria"],
    ["Filtro marca", "t_filtro_marca", "err_filtro_marca"],
    ["Marcas", "t_marcas", "err_marcas"],
    ["Categorías", "t_categorias", "err_categorias"],
  ];

  let filasEndpoints = "";
  endpoints.forEach(([label, trendKey, rateKey]) => {
    const t = data.metrics[trendKey];
    const r = data.metrics[rateKey];
    if (!t) return;
    const p95ep = t.values["p(95)"].toFixed(2);
    const avgEp = t.values.avg.toFixed(2);
    const errPct = r ? (r.values.rate * 100).toFixed(2) : "N/A";
    const ok =
      t.thresholds &&
      Object.values(t.thresholds).every((x) => x.ok) &&
      (!r || !r.thresholds || Object.values(r.thresholds).every((x) => x.ok));
    const estado = ok
      ? '<span style="color: #155724; background-color: #d4edda; padding: 4px 8px; border-radius: 4px; font-weight: bold;">✅ OK</span>'
      : '<span style="color: #721c24; background-color: #f8d7da; padding: 4px 8px; border-radius: 4px; font-weight: bold;">❌ FALLA</span>';
    filasEndpoints += `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #eee;">${label}</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${avgEp} ms</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${p95ep} ms</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${errPct}%</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${estado}</td>
      </tr>`;
  });

  // Tabla de thresholds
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
      <title>Reporte de Rendimiento - Catálogo Admin</title>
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
        <h1>📊 Reporte de Rendimiento: Catálogo Admin</h1>
        <p class="subtitle">Generado el ${new Date().toLocaleString()}</p>

        <div class="veredicto ${thresholdsOk ? "aprobado" : "fallido"}">
          ${thresholdsOk ? "✅ PRUEBA APROBADA" : "❌ PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Medir el rendimiento de los endpoints de navegación de catálogo para el rol ADMINISTRADOR bajo carga escalonada de hasta 30 usuarios virtuales concurrentes. La prueba es <strong>exclusivamente de rendimiento</strong>: no valida contenido funcional, solo tiempos de respuesta y tasa de error.</p>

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

        <h2>📋 Rendimiento por Endpoint</h2>
        <table>
          <thead>
            <tr>
              <th>Endpoint</th>
              <th style="text-align:center;">Promedio</th>
              <th style="text-align:center;">p(95)</th>
              <th style="text-align:center;">Tasa error</th>
              <th style="text-align:center;">Estado</th>
            </tr>
          </thead>
          <tbody>${filasEndpoints}</tbody>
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

  return { "reporte-rendimiento-catalogo-admin.html": html };
}
