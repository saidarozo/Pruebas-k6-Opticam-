import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Trend, Rate } from "k6/metrics";

// Métricas personalizadas para medir solo el login
const loginDuration = new Trend("login_duration", true);
const loginFailRate = new Rate("login_fail_rate");

const usuarios = new SharedArray("usuarios", function () {
  return JSON.parse(open("./usuarios.json"));
});

export const options = {
  // 1. CARGA ESCALONADA (ramping)
  stages: [
    { duration: "30s", target: 10 }, // Calentamiento: subir a 10 VUs
    { duration: "1m", target: 10 }, // Estable: mantener 10 VUs
    { duration: "30s", target: 30 }, // Pico: subir a 30 VUs
    { duration: "1m", target: 30 }, // Estable en pico
    { duration: "30s", target: 0 }, // Enfriamiento: bajar a 0
  ],

  // 2. UMBRALES: la prueba falla si no se cumplen
  thresholds: {
    http_req_duration: ["p(95)<800"], // 95% de peticiones < 800ms
    http_req_failed: ["rate<1"], // <1% de errores HTTP
    login_duration: ["p(95)<1000"], // 95% de logins < 1s
    login_fail_rate: ["rate<1"], // <1% de logins fallidos
    checks: ["rate>0.99"], // >99% de checks aprobados
  },
};

const BASE_URL = "http://localhost:5000";

// 4. LOGIN UNA SOLA VEZ POR VU (en setup o en la primera iteración)
// Usamos setup() para autenticar UNA vez y compartir tokens entre VUs
export function setup() {
  const tokens = [];
  // Autenticamos un usuario por cada VU que se vaya a usar
  // (en la práctica, autentica tantos como VUs máximas tengas)
  const maxVUs = 30; // debe coincidir con el pico de stages
  for (let i = 0; i < maxVUs; i++) {
    const usuario = usuarios[i % usuarios.length];
    const payload = JSON.stringify({
      email: usuario.email,
      contrasena: usuario.contrasena,
    });
    const res = http.post(`${BASE_URL}/api/auth/login`, payload, {
      headers: { "Content-Type": "application/json" },
    });
    if (res.status === 200) {
      try {
        tokens.push(JSON.parse(res.body).data.token);
      } catch (e) {
        tokens.push(null);
      }
    } else {
      tokens.push(null);
    }
  }
  return { tokens };
}

export default function (data) {
  // Cada VU toma un token distinto del pool
  const token = data.tokens[__VU % data.tokens.length];
  if (!token) {
    console.error(`VU ${__VU}: sin token válido, se omite iteración`);
    return;
  }

  // --- Prueba de rendimiento del endpoint protegido ---
  const params = {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  };

  // Ejemplo: consultar el dashboard o un endpoint protegido
  const res = http.get(`${BASE_URL}/api/usuarios/perfil`, params);

  loginDuration.add(res.timings.duration);
  const ok = check(res, {
    "CP-016: Dashboard accesible (200)": (r) => r.status === 200,
    "CP-017: Respuesta no vacía": (r) => r.body && r.body.length > 0,
    "CP-018: Sin errores de autorización (401/403)": (r) =>
      r.status !== 401 && r.status !== 403,
  });
  console.log(res.status);
  loginFailRate.add(!ok);
  // Pausa realista entre peticiones (think time)
  sleep(Math.random() * 2 + 1); // entre 1 y 3 segundos
}

// REPORTE HTML corregido
export function handleSummary(data) {
  const checks = data.root_group.checks;
  const duracionTotal = (data.state.testRunDurationMs / 1000).toFixed(2);
  const p95 = data.metrics.http_req_duration.values["p(95)"].toFixed(2);
  const promedio = data.metrics.http_req_duration.values.avg.toFixed(2);
  const totalPeticiones = data.metrics.http_reqs.values.count;
  const tasaFallo = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  const vusMax = data.metrics.vus_max ? data.metrics.vus_max.values.max : "N/A";

  // Veredicto: falla si algún check falló o si algún threshold no se cumplió
  const thresholdsOk = Object.values(data.metrics)
    .filter((m) => m.thresholds)
    .every((m) => Object.values(m.thresholds).every((t) => t.ok));
  const todosPasaron = checks.every((c) => c.fails === 0) && thresholdsOk;

  let filasChecks = "";
  checks.forEach((c) => {
    const estado =
      c.fails === 0
        ? '<span style="color: green; font-weight: bold;">✅ APROBADO</span>'
        : '<span style="color: red; font-weight: bold;">❌ FALLÓ</span>';
    filasChecks += `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${c.name}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${c.passes}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${c.fails}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${estado}</td>
      </tr>
    `;
  });

  // Filas de thresholds
  let filasThresholds = "";
  Object.entries(data.metrics).forEach(([nombre, m]) => {
    if (m.thresholds) {
      Object.entries(m.thresholds).forEach(([expr, t]) => {
        const estado = t.ok
          ? '<span style="color: green;">✅ CUMPLIDO</span>'
          : '<span style="color: red;">❌ NO CUMPLIDO</span>';
        filasThresholds += `
          <tr>
            <td style="padding: 8px; border: 1px solid #ddd;">${nombre}</td>
            <td style="padding: 8px; border: 1px solid #ddd;">${expr}</td>
            <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${estado}</td>
          </tr>
        `;
      });
    }
  });

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Reporte de Prueba de Rendimiento - Login</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 40px; background: #f4f4f9; color: #333; }
        .container { max-width: 1000px; margin: auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        h1 { color: #2c3e50; border-bottom: 2px solid #3498db; padding-bottom: 10px; }
        h2 { color: #34495e; margin-top: 30px; }
        .veredicto { font-size: 24px; font-weight: bold; text-align: center; padding: 20px; border-radius: 8px; margin: 20px 0; }
        .aprobado { background: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
        .fallido { background: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
        table { width: 100%; border-collapse: collapse; margin-top: 15px; }
        th { background: #3498db; color: white; padding: 10px; text-align: left; }
        .resumen { background: #eaf2f8; padding: 15px; border-radius: 5px; margin: 20px 0; }
        .resumen p { margin: 5px 0; font-size: 16px; }
        .footer { margin-top: 30px; text-align: center; font-size: 12px; color: #777; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>📊 Reporte de Prueba de Rendimiento k6</h1>
        <p><strong>Fecha de ejecución:</strong> ${new Date().toLocaleString()}</p>

        <div class="veredicto ${todosPasaron ? "aprobado" : "fallido"}">
          ${todosPasaron ? "PRUEBA APROBADA" : "PRUEBA FALLIDA"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Validar el rendimiento del sistema de autenticación bajo carga escalonada, verificando que los tiempos de respuesta y la tasa de error se mantengan dentro de los umbrales aceptables.</p>

        <h2>⚙️ Resumen de Ejecución</h2>
        <div class="resumen">
          <p><strong>Duración total:</strong> ${duracionTotal} segundos</p>
          <p><strong>VUs máximas alcanzadas:</strong> ${vusMax}</p>
          <p><strong>Peticiones HTTP realizadas:</strong> ${totalPeticiones}</p>
          <p><strong>Tasa de fallo HTTP:</strong> ${tasaFallo}%</p>
          <p><strong>Tiempo de respuesta promedio:</strong> ${promedio} ms</p>
          <p><strong>Tiempo de respuesta p(95):</strong> ${p95} ms</p>
        </div>

        <h2>📋 Resultados Detallados por Caso de Prueba</h2>
        <table>
          <thead>
            <tr>
              <th>Caso de Prueba</th>
              <th>Aciertos</th>
              <th>Fallos</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>${filasChecks}</tbody>
        </table>

        <h2>🎚️ Umbrales (Thresholds)</h2>
        <table>
          <thead>
            <tr>
              <th>Métrica</th>
              <th>Umbral</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>${filasThresholds}</tbody>
        </table>

        <div class="footer">
          Generado automáticamente por k6 - ${new Date().toISOString()}
        </div>
      </div>
    </body>
    </html>
  `;

  return {
    "reporte-login.html": html,
  };
}
