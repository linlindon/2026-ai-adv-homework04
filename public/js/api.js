// Login/register return 401 for wrong credentials; let the page show the error instead of redirecting
const CREDENTIAL_ENDPOINTS = ['/api/auth/login', '/api/auth/register'];

async function apiFetch(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...Auth.getAuthHeaders(),
    ...options.headers
  };

  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && !CREDENTIAL_ENDPOINTS.includes(url)) {
    localStorage.removeItem(Auth.TOKEN_KEY);
    localStorage.removeItem(Auth.USER_KEY);
    window.location.href = '/login';
    return;
  }

  const data = await res.json();

  if (!res.ok) {
    throw { status: res.status, data };
  }

  return data;
}

// The ECPay form is built server-side (it needs the HashKey) and that route requires
// the member token, so fetch it with the auth headers and submit the returned form.
async function submitEcpayPayment(orderId) {
  const res = await fetch('/ecpay/payment/' + orderId, { headers: Auth.getAuthHeaders() });

  // Already paid/failed orders are redirected to the order page
  if (res.redirected) {
    window.location.href = res.url;
    return;
  }

  if (res.status === 401) {
    window.location.href = '/login';
    return;
  }

  const holder = document.createElement('div');
  holder.innerHTML = await res.text();
  const form = holder.querySelector('form');

  if (!res.ok || !form) {
    throw { status: res.status, data: { message: '無法前往付款頁面' } };
  }

  document.body.appendChild(holder);
  form.submit();
}

// SQLite datetime('now') is stored in UTC without a timezone suffix ("YYYY-MM-DD HH:MM:SS")
function formatDate(value) {
  if (!value) return '';
  return new Date(value.replace(' ', 'T') + 'Z').toLocaleDateString('zh-TW');
}
