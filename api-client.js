let healthcareServerProbe = null;

window.healthcareFindLocalServer = function () {
  const host = window.location.hostname;
  if (window.location.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(host)) return Promise.resolve(null);
  if (healthcareServerProbe) return healthcareServerProbe;

  const ports = [...new Set([Number(window.location.port), ...Array.from({length: 21}, (_, index) => 8000 + index)])].filter(port => port > 0 && port <= 65535);
  healthcareServerProbe = Promise.all(ports.map(async port => {
    const base = `http://${host}:${port}`;
    try {
      const response = await fetch(`${base}/api/health`, {
        method: "GET", mode: "cors", credentials: "omit", cache: "no-store",
        signal: AbortSignal.timeout(900)
      });
      if (!response.ok) return null;
      const health = await response.json();
      return health.ok === true && health.database === "SQLite" && health.persistent === true
        ? {base, origin: new URL(base).origin}
        : null;
    } catch {
      return null;
    }
  })).then(results => results.find(Boolean) || null).finally(() => { healthcareServerProbe = null; });

  return healthcareServerProbe;
};

window.healthcareReadJson = async function (response, label = "API") {
  const raw = await response.text();
  if (response.status === 405) {
    const server = await window.healthcareFindLocalServer();
    if (server && server.origin !== window.location.origin) {
      const destination = new URL(`${window.location.pathname}${window.location.search}${window.location.hash}`, server.base);
      window.location.replace(destination.href);
      throw new Error("HealthCare server found. Opening this page on the database server before saving…");
    }
    if (server && server.origin === window.location.origin) {
      let body = null;
      try { body = JSON.parse(raw); } catch {}
      if (body?.error) throw new Error(body.error);
      throw new Error(`${label} request was rejected by the HealthCare server (HTTP 405).`);
    }
    throw new Error("This page is on a static preview, so camp information cannot be saved yet. Start .\\Start-HealthCare.bat from the Prototype folder; this page will switch to the server automatically if its local port is found. Otherwise open the URL printed by the terminal.");
  }
  if (!raw.trim()) {
    throw new Error(`${label} returned an empty response (HTTP ${response.status}). Start .\\Start-HealthCare.bat from Prototype and use its printed URL.`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${label} returned non-JSON data (HTTP ${response.status}). Open this page through the running HealthCare server.`);
  }
};
