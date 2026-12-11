import http from 'k6/http';
import { check } from 'k6';

const baseUrl = __ENV.MENU_BASE_URL || 'http://menu:8081';

export const options = {
  scenarios: {
    catalog_read: {
      executor: 'constant-vus',
      vus: Number(__ENV.LOAD_VUS || 10),
      duration: __ENV.LOAD_DURATION || '20s',
      gracefulStop: '5s',
    },
  },
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate==0'],
  },
};

const requestParameters = {
  headers: {
    Authorization: 'Bearer local-performance-test',
    'X-Gateway-Secret': __ENV.GATEWAY_SHARED_SECRET,
    'X-User-ID': '57adca9e-8c5b-4df5-86c8-1d45dd5ee05e',
    'X-User-Role': 'CUSTOMER',
    'X-Correlation-ID': '2c498f07-871b-43d2-b849-1e9e974bed9e',
  },
  tags: {
    name: 'available-products',
  },
};

export default function () {
  const response = http.get(`${baseUrl}/api/v1/products?isAvailable=true`, requestParameters);
  let bodyIsArray = false;

  if (response.status === 200) {
    try {
      bodyIsArray = Array.isArray(response.json());
    } catch (_) {
      bodyIsArray = false;
    }
  }

  check(response, {
    'catalog responds 200': (result) => result.status === 200,
    'catalog response is an array': () => bodyIsArray,
  });
}

function metricValue(data, metric, value) {
  return data.metrics[metric]?.values?.[value] ?? 0;
}

function markdownSummary(data) {
  const requests = metricValue(data, 'http_reqs', 'count');
  const requestRate = metricValue(data, 'http_reqs', 'rate');
  const failedRate = metricValue(data, 'http_req_failed', 'rate') * 100;

  return `# Resultado de rendimiento de Menú

| Métrica | Resultado |
|---|---:|
| Solicitudes HTTP | ${requests} |
| Throughput | ${requestRate.toFixed(2)} req/s |
| Latencia promedio | ${metricValue(data, 'http_req_duration', 'avg').toFixed(2)} ms |
| Latencia mediana | ${metricValue(data, 'http_req_duration', 'med').toFixed(2)} ms |
| Latencia p(90) | ${metricValue(data, 'http_req_duration', 'p(90)').toFixed(2)} ms |
| Latencia p(95) | ${metricValue(data, 'http_req_duration', 'p(95)').toFixed(2)} ms |
| Latencia máxima | ${metricValue(data, 'http_req_duration', 'max').toFixed(2)} ms |
| Respuestas fallidas | ${failedRate.toFixed(2)} % |

Configuración: ${__ENV.LOAD_VUS || 10} usuarios virtuales durante ${__ENV.LOAD_DURATION || '20s'}.
`;
}

export function handleSummary(data) {
  const markdown = markdownSummary(data);
  return {
    stdout: `\n${markdown}`,
    '/results/performance-summary.json': JSON.stringify(data, null, 2),
    '/results/performance-summary.md': markdown,
  };
}
