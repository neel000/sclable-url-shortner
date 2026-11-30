const REFRESH_INTERVAL_MS = 4000;

const summaryEl = document.getElementById('summary');
const errorEl = document.getElementById('error');
const bodyEl = document.getElementById('nodes-body');

function formatUptime(seconds) {
  if (seconds == null) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatMemory(usedMB, limitMB) {
  if (usedMB == null) return '—';
  return limitMB ? `${usedMB} / ${limitMB} MB` : `${usedMB} MB`;
}

function renderRow(node, isNewGroup) {
  return `<tr class="${isNewGroup ? 'group-start' : ''}">
    <td>${node.name}</td>
    <td>${node.group}</td>
    <td><span class="status-dot status-${node.status}"></span>${node.status}</td>
    <td>${node.role || '—'}</td>
    <td>${node.cpuPercent != null ? node.cpuPercent + '%' : '—'}</td>
    <td>${formatMemory(node.memoryUsedMB, node.memoryLimitMB)}</td>
    <td>${formatUptime(node.uptimeSeconds)}</td>
    <td>${node.restartCount ?? '—'}</td>
  </tr>`;
}

async function loadNodes() {
  try {
    const res = await fetch('/api/nodes');
    if (!res.ok) throw new Error('request failed');
    const data = await res.json();

    errorEl.hidden = true;
    summaryEl.innerHTML = `<strong>${data.summary.up}</strong> up &nbsp;/&nbsp; <strong>${data.summary.down}</strong> down &nbsp;/&nbsp; ${data.summary.total} total`;

    let lastGroup = null;
    bodyEl.innerHTML = data.nodes
      .map((node) => {
        const isNewGroup = node.group !== lastGroup;
        lastGroup = node.group;
        return renderRow(node, isNewGroup);
      })
      .join('');
  } catch (err) {
    errorEl.hidden = false;
    errorEl.textContent = 'Failed to load node status';
  }
}

loadNodes();
setInterval(loadNodes, REFRESH_INTERVAL_MS);
