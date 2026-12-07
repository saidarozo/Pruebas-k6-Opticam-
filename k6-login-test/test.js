import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const usuarios = new SharedArray('usuarios', function () {
  return JSON.parse(open('./usuarios.json'));
});

export const options = {
  vus: 1,
  duration: '30s',
};

const BASE_URL = 'http://localhost:5000'; 

export default function () {
  const usuario = usuarios[Math.floor(Math.random() * usuarios.length)];

  const payload = JSON.stringify({
    email: usuario.email,
    contrasena: usuario.contrasena,
  });

  const params = {
    headers: { 'Content-Type': 'application/json' },
  };

  const res = http.post(`${BASE_URL}/api/auth/login`, payload, params);

  check(res, {
    'CP-016: Login exitoso (200)': (r) => r.status === 200,
    'CP-017: Credenciales validadas (success=true)': (r) => {
      try { return JSON.parse(r.body).success === true; } catch { return false; }
    },
    'CP-018: Token JWT presente': (r) => {
      try { return JSON.parse(r.body).data.token !== undefined; } catch { return false; }
    },
    'CP-018: Rol identificado': (r) => {
      try {
        const roles = JSON.parse(r.body).data.usuario.roles;
        return roles && roles.length > 0;
      } catch { return false; }
    },
  });

  sleep(1);
}

// REPORTE EXPLÍCITO 
export function handleSummary(data) {
  // Extraemos los datos de los checks
  const checks = data.root_group.checks;
  
  // Extraemos métricas de rendimiento
  const duracionTotal = (data.state.testRunDurationMs / 1000).toFixed(2);
  const p95 = data.metrics.http_req_duration.values['p(95)'].toFixed(2);
  const promedio = data.metrics.http_req_duration.values.avg.toFixed(2);
  const totalPeticiones = data.metrics.http_reqs.values.count;
  const tasaFallo = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  
  // Determinamos si TODO pasó (para el veredicto global)
  const todosPasaron = checks.every(c => c.fails === 0);

  // Construimos las filas de la tabla de checks
  let filasChecks = '';
  checks.forEach(c => {
    const estado = c.fails === 0 ? '<span style="color: green; font-weight: bold;">✅ APROBADO</span>' : '<span style="color: red; font-weight: bold;">❌ FALLÓ</span>';
    filasChecks += `
      <tr>
        <td style="padding: 8px; border: 1px solid #ddd;">${c.name}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${c.passes}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${c.fails}</td>
        <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${estado}</td>
      </tr>
    `;
  });

  // HTML
  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>Reporte de Prueba - Login</title>
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 40px; background: #f4f4f9; color: #333; }
        .container { max-width: 900px; margin: auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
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
        
        <div class="veredicto ${todosPasaron ? 'aprobado' : 'fallido'}">
          ${todosPasaron ? 'PRUEBA APROBADA' : 'PRUEBA FALLIDA'}
        </div>

        <h2>🎯 Objetivo de la Prueba</h2>
        <p>Validar el flujo de autenticación (Login) del sistema, verificando que los usuarios puedan iniciar sesión correctamente, que las credenciales sean validadas contra la base de datos y que se genere un token JWT con el rol correspondiente.</p>
        <p><strong>Casos de uso cubiertos:</strong> CP-016 (Login exitoso), CP-017 (Validación de credenciales), CP-018 (Token JWT y Rol).</p>

        <h2>⚙️ Resumen de Ejecución</h2>
        <div class="resumen">
          <p><strong>Duración total:</strong> ${duracionTotal} segundos</p>
          <p><strong>Peticiones HTTP realizadas:</strong> ${totalPeticiones}</p>
          <p><strong>Tasa de fallo HTTP:</strong> ${tasaFallo}%</p>
          <p><strong>Tiempo de respuesta promedio:</strong> ${promedio} ms</p>
          <p><strong>Tiempo de respuesta p(95):</strong> ${p95} ms</p>
        </div>

        <h2>📋 Resultados Detallados por Caso de Prueba</h2>
        <table>
          <thead>
            <tr>
              <th style="padding: 10px; border: 1px solid #ddd;">Caso de Prueba</th>
              <th style="padding: 10px; border: 1px solid #ddd;">Aciertos</th>
              <th style="padding: 10px; border: 1px solid #ddd;">Fallos</th>
              <th style="padding: 10px; border: 1px solid #ddd;">Estado</th>
            </tr>
          </thead>

        </table>

        <div class="footer">
          Generado automáticamente por k6 - ${new Date().toISOString()}
        </div>
      </div>
    </body>
    </html>
  `;

  return {
    'reporte-login.html': html,
  };
}