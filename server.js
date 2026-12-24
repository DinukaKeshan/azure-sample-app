require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const { CosmosClient } = require('@azure/cosmos');
const sql = require('mssql');

const app = express();
app.use(express.json());

// Azure App Service injects PORT automatically; locally defaults to 3000
const PORT = process.env.PORT || 3000;

// ============================================================
// 1. AZURE COSMOS DB (NoSQL) SETUP
// ============================================================
const COSMOS_ENDPOINT = process.env.COSMOS_ENDPOINT;
const COSMOS_KEY = process.env.COSMOS_KEY;
const COSMOS_DATABASE = process.env.COSMOS_DATABASE || 'sampledb';
const COSMOS_CONTAINER = process.env.COSMOS_CONTAINER || 'notes';

let notesContainer = null;
let cosmosError = null;

async function initCosmosDb() {
  if (!COSMOS_ENDPOINT || !COSMOS_KEY || COSMOS_KEY === 'PASTE_YOUR_PRIMARY_KEY_HERE') {
    cosmosError = 'COSMOS_ENDPOINT or COSMOS_KEY is not configured yet.';
    console.warn('[Cosmos DB]', cosmosError);
    return;
  }
  try {
    const client = new CosmosClient({ endpoint: COSMOS_ENDPOINT, key: COSMOS_KEY });
    const { database } = await client.databases.createIfNotExists({ id: COSMOS_DATABASE });
    const { container } = await database.containers.createIfNotExists({
      id: COSMOS_CONTAINER,
      partitionKey: { paths: ['/category'] },
      throughput: 400
    });
    notesContainer = container;
    cosmosError = null;
    console.log(`[Cosmos DB] Connected to "${COSMOS_DATABASE}" -> "${COSMOS_CONTAINER}"`);
  } catch (err) {
    cosmosError = err.message;
    console.error('[Cosmos DB] Connection failed:', err.message);
  }
}

// ============================================================
// 2. AZURE SQL DATABASE (Relational T-SQL) SETUP
// ============================================================
const sqlConfig = {
  server: process.env.SQL_SERVER,
  database: process.env.SQL_DATABASE,
  user: process.env.SQL_USER,
  password: process.env.SQL_PASSWORD,
  connectionTimeout: 30000, // 30s allows Serverless Free DB to wake up from auto-pause
  requestTimeout: 30000,
  options: {
    encrypt: true,            // REQUIRED for Azure SQL Database
    trustServerCertificate: false
  }
};

let sqlPool = null;
let sqlError = null;

async function getSqlPool() {
  if (sqlPool && sqlPool.connected) return sqlPool;

  if (!sqlConfig.server || !sqlConfig.database || !sqlConfig.user || !sqlConfig.password) {
    sqlError = 'SQL_SERVER, SQL_DATABASE, SQL_USER, or SQL_PASSWORD is not configured yet.';
    return null;
  }

  try {
    sqlPool = await new sql.ConnectionPool(sqlConfig).connect();
    // Auto-create the Tasks table on first connection
    await sqlPool.request().query(`
      IF OBJECT_ID('dbo.Tasks', 'U') IS NULL
      BEGIN
        CREATE TABLE dbo.Tasks (
          id INT IDENTITY(1,1) PRIMARY KEY,
          title NVARCHAR(255) NOT NULL,
          completed BIT NOT NULL DEFAULT 0,
          created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
      END
    `);
    sqlError = null;
    console.log(`[Azure SQL] Connected to "${sqlConfig.server}/${sqlConfig.database}" (table dbo.Tasks ready)`);
    return sqlPool;
  } catch (err) {
    sqlPool = null;
    sqlError = err.message;
    console.error('[Azure SQL] Connection failed:', err.message);
    return null;
  }
}

// ============================================================
// 3. HOMEPAGE UI (NoSQL Notes + SQL Tasks Side-by-Side)
// ============================================================
app.get('/', (req, res) => {
  const siteName = process.env.WEBSITE_SITE_NAME;
  const environment = siteName ? `Azure App Service (${siteName})` : 'Local Computer';
  const cosmosOk = Boolean(notesContainer);
  const sqlOk = Boolean(sqlPool && sqlPool.connected);

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>Azure App: Cosmos DB + Azure SQL</title>
      <style>
        * { box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: linear-gradient(135deg, #0078d4, #00bcf2);
          color: #1f2937;
          min-height: 100vh;
          margin: 0;
          padding: 28px 16px;
        }
        .wrapper { max-width: 1020px; margin: 0 auto; }
        .header-card {
          background: white;
          border-radius: 16px;
          padding: 24px 28px;
          box-shadow: 0 16px 36px rgba(0, 0, 0, 0.15);
          margin-bottom: 20px;
        }
        h1 { margin: 0 0 8px; color: #0078d4; font-size: 26px; }
        h2 { margin: 0 0 12px; font-size: 18px; color: #0f172a; }
        .subtitle { margin: 0 0 14px; font-size: 13px; color: #64748b; }
        .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
        .badge {
          display: inline-block;
          background: #e0f2fe;
          color: #0369a1;
          padding: 5px 12px;
          border-radius: 999px;
          font-weight: 600;
          font-size: 13px;
        }
        .badge.ok { background: #dcfce7; color: #166534; }
        .badge.warn { background: #fef3c7; color: #92400e; }
        .grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
          gap: 20px;
        }
        .card {
          background: white;
          border-radius: 16px;
          padding: 24px;
          box-shadow: 0 16px 36px rgba(0, 0, 0, 0.15);
        }
        form { display: flex; gap: 8px; margin-bottom: 14px; }
        input[type="text"] {
          flex: 1;
          padding: 10px 12px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          font-size: 14px;
        }
        button {
          background: #0078d4;
          color: white;
          border: none;
          border-radius: 8px;
          padding: 10px 14px;
          font-weight: 600;
          cursor: pointer;
        }
        button:hover { background: #005a9e; }
        button.delete-btn {
          background: #fee2e2;
          color: #b91c1c;
          padding: 5px 10px;
          font-size: 12px;
        }
        button.delete-btn:hover { background: #fecaca; }
        ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
        li {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 10px 12px;
        }
        .task-left { display: flex; align-items: center; gap: 10px; }
        .done-text { text-decoration: line-through; color: #94a3b8; }
        .meta { font-size: 11px; color: #64748b; margin-top: 2px; }
        .error { color: #b91c1c; font-size: 13px; margin-bottom: 10px; }
        .links { margin-top: 12px; font-size: 13px; color: #475569; }
        a { color: #0078d4; font-weight: 600; }
      </style>
    </head>
    <body>
      <div class="wrapper">
        <div class="header-card">
          <div class="badges">
            <span class="badge">${siteName ? '☁️ Live on Azure' : '💻 Running Locally'}</span>
            <span class="badge ${cosmosOk ? 'ok' : 'warn'}">${cosmosOk ? '🟢 Cosmos DB (NoSQL)' : '🟡 Cosmos DB Pending'}</span>
            <span class="badge ${sqlOk ? 'ok' : 'warn'}">${sqlOk ? '🟢 Azure SQL Connected' : '🟡 Azure SQL Pending'}</span>
          </div>
          <h1>Azure Full-Stack Learning App</h1>
          <div style="font-size: 14px; color: #334155;">
            <strong>Environment:</strong> ${environment} · <strong>Node:</strong> ${process.version}
          </div>
          <div class="links">
            APIs:
            <a href="/api/health">/api/health</a> ·
            <a href="/api/notes">/api/notes</a> (Cosmos NoSQL) ·
            <a href="/api/sql/tasks">/api/sql/tasks</a> (Azure SQL)
          </div>
        </div>

        <div class="grid">
          <!-- CARD 1: COSMOS DB (NoSQL) -->
          <div class="card">
            <h2>📄 Cloud Notes (NoSQL)</h2>
            <p class="subtitle">Azure Cosmos DB · JSON documents in <code>sampledb / notes</code></p>
            <form id="noteForm">
              <input type="text" id="noteInput" placeholder="Write a NoSQL note..." required />
              <button type="submit">Add</button>
            </form>
            <div id="noteErr" class="error"></div>
            <ul id="notesList"><li>Loading notes...</li></ul>
          </div>

          <!-- CARD 2: AZURE SQL DATABASE (Relational SQL) -->
          <div class="card">
            <h2>🗄️ Cloud Tasks (Relational SQL)</h2>
            <p class="subtitle">Azure SQL Database · T-SQL rows in table <code>dbo.Tasks</code></p>
            <form id="taskForm">
              <input type="text" id="taskInput" placeholder="Add a SQL task..." required />
              <button type="submit">Add</button>
            </form>
            <div id="taskErr" class="error"></div>
            <ul id="tasksList"><li>Loading SQL tasks...</li></ul>
          </div>
        </div>
      </div>

      <script>
        function escapeHtml(str) {
          const div = document.createElement('div');
          div.textContent = str;
          return div.innerHTML;
        }

        // ---- Cosmos DB Notes ----
        const notesList = document.getElementById('notesList');
        const noteErr = document.getElementById('noteErr');

        async function loadNotes() {
          noteErr.textContent = '';
          try {
            const res = await fetch('/api/notes');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to load notes');
            notesList.innerHTML = data.length === 0
              ? '<li>No notes yet. Add one above!</li>'
              : data.map(n => \`
                  <li>
                    <div>
                      <div>\${escapeHtml(n.text)}</div>
                      <div class="meta">\${new Date(n.createdAt).toLocaleString()}</div>
                    </div>
                    <button class="delete-btn" onclick="deleteNote('\${n.id}')">Delete</button>
                  </li>
                \`).join('');
          } catch (err) {
            notesList.innerHTML = '';
            noteErr.textContent = err.message;
          }
        }

        document.getElementById('noteForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const input = document.getElementById('noteInput');
          const text = input.value.trim();
          if (!text) return;
          noteErr.textContent = '';
          try {
            const res = await fetch('/api/notes', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to add note');
            input.value = '';
            await loadNotes();
          } catch (err) {
            noteErr.textContent = err.message;
          }
        });

        async function deleteNote(id) {
          noteErr.textContent = '';
          try {
            const res = await fetch('/api/notes/' + encodeURIComponent(id), { method: 'DELETE' });
            if (!res.ok) throw new Error((await res.json()).error || 'Failed to delete');
            await loadNotes();
          } catch (err) {
            noteErr.textContent = err.message;
          }
        }

        // ---- Azure SQL Tasks ----
        const tasksList = document.getElementById('tasksList');
        const taskErr = document.getElementById('taskErr');

        async function loadTasks() {
          taskErr.textContent = '';
          try {
            const res = await fetch('/api/sql/tasks');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to load SQL tasks');
            tasksList.innerHTML = data.length === 0
              ? '<li>No SQL tasks yet. Add your first row above!</li>'
              : data.map(t => \`
                  <li>
                    <div class="task-left">
                      <input type="checkbox" \${t.completed ? 'checked' : ''} onchange="toggleTask(\${t.id}, this.checked)" />
                      <div>
                        <div class="\${t.completed ? 'done-text' : ''}">\${escapeHtml(t.title)}</div>
                        <div class="meta">Row ID #\${t.id} · \${new Date(t.created_at).toLocaleString()}</div>
                      </div>
                    </div>
                    <button class="delete-btn" onclick="deleteTask(\${t.id})">Delete</button>
                  </li>
                \`).join('');
          } catch (err) {
            tasksList.innerHTML = '';
            taskErr.textContent = err.message;
          }
        }

        document.getElementById('taskForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const input = document.getElementById('taskInput');
          const title = input.value.trim();
          if (!title) return;
          taskErr.textContent = '';
          try {
            const res = await fetch('/api/sql/tasks', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to insert SQL row');
            input.value = '';
            await loadTasks();
          } catch (err) {
            taskErr.textContent = err.message;
          }
        });

        async function toggleTask(id, completed) {
          taskErr.textContent = '';
          try {
            const res = await fetch('/api/sql/tasks/' + id, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ completed })
            });
            if (!res.ok) throw new Error((await res.json()).error || 'Failed to update row');
            await loadTasks();
          } catch (err) {
            taskErr.textContent = err.message;
          }
        }

        async function deleteTask(id) {
          taskErr.textContent = '';
          try {
            const res = await fetch('/api/sql/tasks/' + id, { method: 'DELETE' });
            if (!res.ok) throw new Error((await res.json()).error || 'Failed to delete row');
            await loadTasks();
          } catch (err) {
            taskErr.textContent = err.message;
          }
        }

        loadNotes();
        loadTasks();
      </script>
    </body>
    </html>
  `);
});

// ============================================================
// 4. HEALTH ENDPOINT (Both Databases)
// ============================================================
app.get('/api/health', async (req, res) => {
  const pool = await getSqlPool();
  res.json({
    status: 'ok',
    environment: process.env.WEBSITE_SITE_NAME || 'local',
    nodeVersion: process.version,
    cosmosDb: {
      connected: Boolean(notesContainer),
      database: COSMOS_DATABASE,
      container: COSMOS_CONTAINER,
      error: cosmosError
    },
    azureSql: {
      connected: Boolean(pool && pool.connected),
      server: sqlConfig.server || null,
      database: sqlConfig.database || null,
      error: sqlError
    },
    timestamp: new Date().toISOString()
  });
});

// ============================================================
// 5. COSMOS DB API ROUTES (/api/notes)
// ============================================================
app.get('/api/notes', async (req, res) => {
  if (!notesContainer) return res.status(503).json({ error: cosmosError || 'Cosmos DB not connected.' });
  try {
    const { resources } = await notesContainer.items
      .query('SELECT * FROM c ORDER BY c.createdAt DESC')
      .fetchAll();
    res.json(resources);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/notes', async (req, res) => {
  if (!notesContainer) return res.status(503).json({ error: cosmosError || 'Cosmos DB not connected.' });
  const text = (req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Note text is required.' });
  try {
    const { resource } = await notesContainer.items.create({
      id: crypto.randomUUID(),
      category: 'general',
      text,
      createdAt: new Date().toISOString()
    });
    res.status(201).json(resource);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/notes/:id', async (req, res) => {
  if (!notesContainer) return res.status(503).json({ error: cosmosError || 'Cosmos DB not connected.' });
  try {
    await notesContainer.item(req.params.id, 'general').delete();
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// 6. AZURE SQL API ROUTES (/api/sql/tasks) - Parameterized T-SQL
// ============================================================
app.get('/api/sql/tasks', async (req, res) => {
  const pool = await getSqlPool();
  if (!pool) return res.status(503).json({ error: sqlError || 'Azure SQL not connected.' });
  try {
    const result = await pool.request().query(
      'SELECT id, title, completed, created_at FROM dbo.Tasks ORDER BY id DESC'
    );
    res.json(result.recordset);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sql/tasks', async (req, res) => {
  const pool = await getSqlPool();
  if (!pool) return res.status(503).json({ error: sqlError || 'Azure SQL not connected.' });
  const title = (req.body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Task title is required.' });
  try {
    const result = await pool.request()
      .input('title', sql.NVarChar(255), title)
      .query('INSERT INTO dbo.Tasks (title) OUTPUT INSERTED.* VALUES (@title)');
    res.status(201).json(result.recordset[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/sql/tasks/:id', async (req, res) => {
  const pool = await getSqlPool();
  if (!pool) return res.status(503).json({ error: sqlError || 'Azure SQL not connected.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid task ID.' });
  try {
    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('completed', sql.Bit, req.body.completed ? 1 : 0)
      .query('UPDATE dbo.Tasks SET completed = @completed OUTPUT INSERTED.* WHERE id = @id');
    if (result.recordset.length === 0) return res.status(404).json({ error: 'Task not found.' });
    res.json(result.recordset[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sql/tasks/:id', async (req, res) => {
  const pool = await getSqlPool();
  if (!pool) return res.status(503).json({ error: sqlError || 'Azure SQL not connected.' });
  const id = parseInt(req.params.id, 10);
  if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid task ID.' });
  try {
    await pool.request()
      .input('id', sql.Int, id)
      .query('DELETE FROM dbo.Tasks WHERE id = @id');
    res.json({ deleted: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Start HTTP server immediately, initialize both databases in parallel
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
  initCosmosDb();
  getSqlPool();
});
