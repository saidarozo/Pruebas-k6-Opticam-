import http from "k6/http";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Trend, Rate } from "k6/metrics";

const loginDuration = new Trend("login_duration", true);
const loginFailRate = new Rate("login_fail_rate");

const usuarios = new SharedArray("usuarios", function () {
  return JSON.parse(open("./usuarios.json"));
});

export const options = {
  // PRUEBA DE ESTRÉS: Escalada hasta el límite
  stages: [
    { duration: "1m", target: 50 },  // Sube a 50
    { duration: "1m", target: 150 }, // Sube a 150
    { duration: "1m", target: 300 }, // Sube a 300 (aquí probablemente colapse)
    { duration: "1m", target: 300 }, // Mantiene para ver el quiebre
    { duration: "30s", target: 0 },  // Bajada
  ],
  thresholds: {
    // Umbrales muy flexibles: el objetivo es romperlo, no pasar la prueba
    http_req_duration: ["p(95)<5000"], 
    http_req_failed: ["rate<0.20"], // Toleramos hasta 20% de fallos
  },
};

const BASE_URL = "http://localhost:5000";

export function setup() {
  // Para estrés de 300 VUs, autenticamos 300 tokens
  const tokens = [];
  const maxVUs = 300;
  for (let i = 0; i < maxVUs; i++) {
    const usuario = usuarios[i % usuarios.length];
    const res = http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({
      email: usuario.email, contrasena: usuario.contrasena,
    }), { headers: { "Content-Type": "application/json" } });
    
    if (res.status === 200) {
      try { tokens.push(JSON.parse(res.body).data.token); } catch (e) { tokens.push(null); }
    } else { tokens.push(null); }
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[__VU % data.tokens.length];
  if (!token) return;

  const res = http.get(`${BASE_URL}/api/usuarios/perfil`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  loginDuration.add(res.timings.duration);
  const ok = check(res, {
    "Estrés: Respuesta 200": (r) => r.status === 200,
  });
  loginFailRate.add(!ok);
  
  sleep(0.5); // Pausa muy corta para saturar más rápido
}

// REPORTE HTML PARA ESTRÉS
export function handleSummary(data) {
  const duracionTotal = (data.state.testRunDurationMs / 1000).toFixed(2);
  const p95 = data.metrics.http_req_duration.values["p(95)"].toFixed(2);
  const tasaFallo = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  const vusMax = data.metrics.vus_max.values.max;
  const errores500 = data.metrics.http_req_failed ? "Ver tasa de fallo" : "N/A";
  
  const html = `
    <!DOCTYPE html><html><head><meta charset="UTF-8"><title>Reporte - Prueba de Estrés</title>
    <style>body{font-family:Arial;padding:40px;background:#f4f4f9;} .box{background:white;padding:30px;border-radius:8px;}
    .header{background:#e74c3c;color:white;padding:20px;text-align:center;border-radius:8px;font-size:24px;font-weight:bold;}</style>
    </head><body><div class="box">
    <div class="header">🔥 PRUEBA DE ESTRÉS (LÍMITE)</div>
    <h2>Resumen de Resultados</h2>
    <p><strong>VUs Máximas Alcanzadas:</strong> ${vusMax} usuarios</p>
    <p><strong>Duración de la escalada:</strong> ${duracionTotal} segundos</p>
    <p><strong>Tiempo de respuesta p(95):</strong> ${p95} ms</p>
    <p><strong>Tasa de fallo general:</strong> ${tasaFallo}%</p>
    <p><em>El objetivo de esta prueba fue encontrar el punto de quiebre del servidor. Si la tasa de fallo supera el 5%, significa que se encontró el límite del entorno local.</em></p>
    </div></body></html>`;
  return { "reporte-estres.html": html };
}