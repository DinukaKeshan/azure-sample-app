const express = require('express');
const app = express();

// IMPORTANT FOR AZURE:
// Azure App Service tells your app which port to listen on via process.env.PORT.
// Locally, it falls back to port 3000.
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  const siteName = process.env.WEBSITE_SITE_NAME;
  const environment = siteName ? `Azure App Service (${siteName})` : 'Local Computer';

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>My First Azure App</title>
      <style>
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: linear-gradient(135deg, #0078d4, #00bcf2);
          color: #1f2937;
          min-height: 100vh;
          margin: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
        }
        .card {
          background: white;
          border-radius: 16px;
          padding: 32px;
          max-width: 520px;
          width: 100%;
          box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
        }
        h1 {
          margin-top: 0;
          color: #0078d4;
        }
        .badge {
          display: inline-block;
          background: #e0f2fe;
          color: #0369a1;
          padding: 6px 12px;
          border-radius: 999px;
          font-weight: 600;
          font-size: 14px;
          margin-bottom: 16px;
        }
        .info {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 16px;
          margin-top: 16px;
          line-height: 1.8;
          font-size: 15px;
        }
        a {
          color: #0078d4;
          font-weight: 600;
        }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="badge">${siteName ? '☁️ Live on Azure' : '💻 Running Locally'}</div>
        <h1>Hello from Node.js!</h1>
        <p>Your Express web app is up and running.</p>
        <div class="info">
          <div><strong>Environment:</strong> ${environment}</div>
          <div><strong>Node Version:</strong> ${process.version}</div>
          <div><strong>Server Time (UTC):</strong> ${new Date().toUTCString()}</div>
        </div>
        <p style="margin-top: 20px;">
          Try the API endpoint: <a href="/api/health">/api/health</a>
        </p>
      </div>
    </body>
    </html>
  `);
});

// Simple JSON API route (great for testing backend endpoints)
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    environment: process.env.WEBSITE_SITE_NAME || 'local',
    nodeVersion: process.version,
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
