import http from 'k6/http';
import { check, sleep } from 'k6';

// Realistic peak read load simulation targeting FarmFresh API
// Run: k6 run -e BASE_URL=http://localhost/api/v1 infra/scripts/load-test.js
export const options = {
  stages: [
    { duration: '30s', target: 50 },
    { duration: '1m', target: 250 },
    { duration: '30s', target: 500 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<300', 'p(99)<800'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE = __ENV.BASE_URL || 'http://localhost:4000/api/v1';

export default function () {
  const health = http.get(`${BASE.replace('/api/v1', '')}/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const catalog = http.get(`${BASE}/catalog/products?page=1&limit=20`);
  check(catalog, { 'catalog 200': (r) => r.status === 200 });

  const cats = http.get(`${BASE}/catalog/categories`);
  check(cats, { 'categories 200': (r) => r.status === 200 });

  sleep(0.5);
}
