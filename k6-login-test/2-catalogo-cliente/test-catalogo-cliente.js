import http from "k6/http";
import { sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

// --- Métricas personalizadas por endpoint ---

// t midetiempo de respuesta (ms)
const tListado = new Trend("t_listado", true);
const tDestacados = new Trend("t_destacados", true);
const tBusqueda = new Trend("t_busqueda", true);
const tFiltroPrecio = new Trend("t_filtro_precio", true);
const tFiltroCat = new Trend("t_filtro_categoria", true);
const tFiltroMarca = new Trend("t_filtro_marca", true);
const tMarcas = new Trend("t_marcas", true);
const tCategorias = new Trend("t_categorias", true);
const tDetalle = new Trend("t_detalle", true);

// err tasa de error (status >= 400)
const errListado = new Rate("err_listado");
const errDestacados = new Rate("err_destacados");
const errBusqueda = new Rate("err_busqueda");
const errFiltroPrecio = new Rate("err_filtro_precio");
const errFiltroCat = new Rate("err_filtro_categoria");
const errFiltroMarca = new Rate("err_filtro_marca");
const errMarcas = new Rate("err_marcas");
const errCategorias = new Rate("err_categorias");
const errDetalle = new Rate("err_detalle");

export const options = {
  // Carga escalonada: 20 VUs concurrentes (ajusta según tu backend)
  stages: [
    { duration: "30s", target: 10 }, // Calentamiento: subir a 10 VUs
    { duration: "1m", target: 10 }, // Estable: mantener 10 VUs
    { duration: "30s", target: 30 }, // Pico: subir a 30 VUs
    { duration: "1m", target: 30 }, // Estable en pico
    { duration: "30s", target: 0 }, // Enfriamiento: bajar a 0
  ],

  thresholds: {
    // Globales
    http_req_duration: ["p(95)<800"],
    http_req_failed: ["rate<0.1"],

    // Por endpoint (ajusta según tu SLA)
    t_listado: ["p(95)<600"],
    t_destacados: ["p(95)<600"],
    t_busqueda: ["p(95)<800"],
    t_filtro_precio: ["p(95)<600"],
    t_filtro_categoria: ["p(95)<600"],
    t_filtro_marca: ["p(95)<600"],
    t_marcas: ["p(95)<400"],
    t_categorias: ["p(95)<400"],
    t_detalle: ["p(95)<600"],

    // Tasa de error por endpoint
    err_listado: ["rate<1"],
    err_destacados: ["rate<0.1"],
    err_busqueda: ["rate<0.1"],
    err_filtro_precio: ["rate<1"],
    err_filtro_categoria: ["rate<0.1"],
    err_filtro_marca: ["rate<0.1"],
    err_marcas: ["rate<1"],
    err_categorias: ["rate<0.1"],
    err_detalle: ["rate<0.1"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:5000";

// Helper: ejecuta una petición GET, registra tiempo y error en la métrica indicada
function medir(nombre, url, trend, rate) {
  const res = http.get(url);
  trend.add(res.timings.duration);
  // Error de rendimiento = fallo HTTP o status >= 400
  rate.add(res.status >= 400 || res.status === 0);
  return res;
}

export default function () {
  // 1. Listado de productos
  medir(
    "listado",
    `${BASE_URL}/api/inventario/productos`,
    tListado,
    errListado,
  );

  // 2. Destacados
  medir(
    "destacados",
    `${BASE_URL}/api/inventario/productos/destacados`,
    tDestacados,
    errDestacados,
  );

  // 3. Búsqueda
  medir(
    "busqueda",
    `${BASE_URL}/api/inventario/productos/buscar?q=montura`,
    tBusqueda,
    errBusqueda,
  );

  // 4. Filtro por precio
  medir(
    "filtro_precio",
    `${BASE_URL}/api/inventario/productos/filtros?precioMin=100&precioMax=500`,
    tFiltroPrecio,
    errFiltroPrecio,
  );

  // 5. Filtro por categoría
  medir(
    "filtro_categoria",
    `${BASE_URL}/api/inventario/productos/filtros?categoria=1`,
    tFiltroCat,
    errFiltroCat,
  );

  // 6. Filtro por marca
  medir(
    "filtro_marca",
    `${BASE_URL}/api/inventario/productos/filtros?marca=1`,
    tFiltroMarca,
    errFiltroMarca,
  );

  // 7. Listar marcas
  medir("marcas", `${BASE_URL}/api/inventario/marcas`, tMarcas, errMarcas);

  // 8. Listar categorías
  medir(
    "categorias",
    `${BASE_URL}/api/inventario/categorias`,
    tCategorias,
    errCategorias,
  );

  // 9. Detalle de producto
  medir(
    "detalle",
    `${BASE_URL}/api/inventario/productos/1`,
    tDetalle,
    errDetalle,
  );

  // Think time realista entre acciones del usuario
  sleep(Math.random() * 2 + 1);
}

// --- Reporte HTML de rendimiento ---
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

  // Tabla de métricas por endpoint
  const endpoints = [
    ["Listado", "t_listado", "err_listado"],
    ["Destacados", "t_destacados", "err_destacados"],
    ["Búsqueda", "t_busqueda", "err_busqueda"],
    ["Filtro precio", "t_filtro_precio", "err_filtro_precio"],
    ["Filtro categoría", "t_filtro_categoria", "err_filtro_categoria"],
    ["Filtro marca", "t_filtro_marca", "err_filtro_marca"],
    ["Marcas", "t_marcas", "err_marcas"],
    ["Categorías", "t_categorias", "err_categorias"],
    ["Detalle", "t_detalle", "err_detalle"],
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
      ? '<span style="color: green; font-weight: bold;">✅ OK</span>'
      : '<span style="color: red; font-weight: bold;">❌ FALLA</span>';
    filasEndpoints += `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">${label}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${avgEp} ms</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${p95ep} ms</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${errPct}%</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${estado}</td>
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
      <title>Reporte de Rendimiento - Catálogo Cliente</title>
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
        td { padding: 12px 15px; }
        .footer { text-align: center; margin-top: 40px; color: #bdc3c7; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>📊 Reporte de Rendimiento: Catálogo Cliente</h1>
        <p class="subtitle">Generado el ${new Date().toLocaleString()}</p>

        <div class="veredicto ${thresholdsOk ? "aprobado" : "fallido"}">
          ${thresholdsOk ? "✅ PRUEBA APROBADA" : "❌ PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Medir el rendimiento de los endpoints de navegación de catálogo (listado, destacados, búsqueda, filtros y detalle) bajo carga escalonada de hasta 30 usuarios virtuales concurrentes. La prueba es <strong>exclusivamente de rendimiento</strong>: no valida contenido funcional, solo tiempos de respuesta y tasa de error.</p>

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

  return { "reporte-rendimiento-catalogo.html": html };
}
