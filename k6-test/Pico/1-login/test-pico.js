import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Trend, Rate } from "k6/metrics";

// Métricas personalizadas
const loginDuration = new Trend("login_duration", true);
const loginFailRate = new Rate("login_fail_rate");

const usuarios = new SharedArray("usuarios", function () {
  return JSON.parse(open("./usuarios.json"));
});

export const options = {
  // PRUEBA DE PICO: Subida repentina a 80 VUs
  stages: [
    { duration: "10s", target: 80 }, // Sube de golpe a 80 usuarios en 10s
    { duration: "1m", target: 80 },  // Mantiene el pico 1 minuto
    { duration: "10s", target: 0 },  // Bajada inmediata
  ],
  thresholds: {
    // En un pico, el tiempo de respuesta sube, pero no debe fallar
    http_req_duration: ["p(95)<3000"], // Aceptamos hasta 3 segundos por la saturación
    http_req_failed: ["rate<0.05"],    // Aceptamos hasta 5% de errores
    checks: ["rate>0.95"],             // El 95% de los checks deben pasar
  },
};

const BASE_URL = "http://localhost:5000";

// Autenticamos 80 usuarios (uno por cada VU)
export function setup() {
  const tokens = [];
  const maxVUs = 80; 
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
      } catch (e) { tokens.push(null); }
    } else {
      tokens.push(null);
    }
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[__VU % data.tokens.length];
  if (!token) {
    console.error(`VU ${__VU}: sin token válido`);
    return;
  }

  const params = {
    headers: { Authorization: `Bearer ${token}` },
  };

  // Petición al endpoint protegido
  const res = http.get(`${BASE_URL}/api/usuarios/perfil`, params);

  loginDuration.add(res.timings.duration);
  const ok = check(res, {
    "Pico: Perfil accesible (200)": (r) => r.status === 200,
    "Pico: Respuesta no vacía": (r) => r.body && r.body.length > 0,
  });
  loginFailRate.add(!ok);
  
  sleep(1); // Pausa de 1 segundo entre peticiones
}

// REPORTE HTML PARA PICO
export function handleSummary(data) {
  const duracionTotal = (data.state.testRunDurationMs / 1000).toFixed(2);
  const p95 = data.metrics.http_req_duration.values["p(95)"].toFixed(2);
  const promedio = data.metrics.http_req_duration.values.avg.toFixed(2);
  const tasaFallo = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  const vusMax = data.metrics.vus_max ? data.metrics.vus_max.values.max : "N/A";
  const totalPeticiones = data.metrics.http_reqs.values.count;

  // Veredicto basado en thresholds
  const thresholdsOk = Object.values(data.metrics)
    .filter((m) => m.thresholds)
    .every((m) => Object.values(m.thresholds).every((t) => t.ok));

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Reporte - Prueba de Pico (Spike)</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 40px; background: #f4f4f9; color: #333; }
        .container { max-width: 900px; margin: auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        h1 { color: #e67e22; border-bottom: 2px solid #e67e22; padding-bottom: 10px; }
        h2 { color: #34495e; margin-top: 30px; }
        .veredicto { font-size: 24px; font-weight: bold; text-align: center; padding: 20px; border-radius: 8px; margin: 20px 0; ${thresholdsOk ? 'background: #d4edda; color: #155724;' : 'background: #f8d7da; color: #721c24;'} }
        .resumen { background: #fef5e7; padding: 20px; border-radius: 5px; margin: 20px 0; border-left: 5px solid #e67e22; }
        .resumen p { margin: 8px 0; font-size: 16px; }
        table { width: 100%; border-collapse: collapse; margin-top: 15px; }
        th { background: #e67e22; color: white; padding: 10px; text-align: left; }
        td { padding: 10px; border-bottom: 1px solid #eee; }
        .footer { margin-top: 30px; text-align: center; font-size: 12px; color: #777; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>⚡ Reporte de Prueba de Pico (Spike Test)</h1>
        <p><strong>Fecha de ejecución:</strong> ${new Date().toLocaleString()}</p>

        <div class="veredicto">
          ${thresholdsOk ? "✅ PICO SUPERADO" : "❌ SISTEMA SATURADO"}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Evaluar la capacidad de respuesta del servidor ante una subida <strong>repentina</strong> de tráfico (de 0 a 80 usuarios en 10 segundos), simulando un evento viral o una campaña masiva.</p>

        <h2>⚙️ Resumen de Ejecución</h2>
        <div class="resumen">
          <p><strong>VUs Máximas Alcanzadas:</strong> ${vusMax} usuarios</p>
          <p><strong>Duración del pico:</strong> ${duracionTotal} segundos</p>
          <p><strong>Peticiones HTTP realizadas:</strong> ${totalPeticiones}</p>
          <p><strong>Tiempo de respuesta promedio:</strong> ${promedio} ms</p>
          <p><strong>Tiempo de respuesta p(95):</strong> ${p95} ms</p>
          <p><strong>Tasa de fallo HTTP:</strong> ${tasaFallo}%</p>
        </div>

        <h2>📋 Análisis</h2>
        <p>${thresholdsOk 
          ? "El sistema logró mantenerse en pie a pesar de la subida repentina. Aunque los tiempos de respuesta aumentaron (como es esperado en un pico), la tasa de error se mantuvo controlada, demostrando que el backend tiene una buena capacidad de recuperación." 
          : "El sistema presentó degradación severa durante el pico. Los tiempos de respuesta superaron los umbrales aceptables y/o la tasa de error aumentó, lo que indica que el entorno actual no está dimensionado para picos de esta magnitud."}</p>

        <div class="footer">
          Generado automáticamente por k6 - ${new Date().toISOString()}
        </div>
      </div>
    </body>
    </html>
  `;

  return { "reporte-pico.html": html };
}