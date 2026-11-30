const form = document.getElementById('shorten-form');
const resultEl = document.getElementById('result');
const countEl = document.getElementById('count');
const urlsBody = document.getElementById('urls-body');

async function loadCount() {
  try {
    const res = await fetch('/api/count');
    const data = await res.json();
    countEl.textContent = data.currentCount;
  } catch (e) {
    countEl.textContent = 'N/A';
  }
}

async function loadUrls() {
  try {
    const res = await fetch('/urls?limit=10');
    const { data } = await res.json();
    urlsBody.innerHTML = data
      .map(
        (u) => `<tr>
          <td><a href="/${u.shortId}" target="_blank">/${u.shortId}</a></td>
          <td>${u.originalUrl.slice(0,20)}</td>
          <td>${u.clicks}</td>
        </tr>`
      )
      .join('');
  } catch (e) {
    urlsBody.innerHTML = '';
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = document.getElementById('url-input').value;
  resultEl.textContent = 'Shortening...';

  try {
    const res = await fetch('/shorten', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();

    if (!res.ok) {
      resultEl.innerHTML = `<span class="error">${data.error || 'Something went wrong'}</span>`;
      return;
    }

    resultEl.innerHTML = `Short URL: <a href="${data.shortUrl}" target="_blank">${data.shortUrl}</a>`;
    document.getElementById('url-input').value = '';
    loadCount();
    loadUrls();
  } catch (err) {
    resultEl.innerHTML = '<span class="error">Failed to shorten URL</span>';
  }
});

loadCount();
loadUrls();
