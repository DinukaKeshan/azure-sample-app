require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const { CosmosClient } = require('@azure/cosmos');

const app = express();
app.use(express.json());

// Azure App Service injects PORT automatically; locally defaults to 3000
const PORT = process.env.PORT || 3000;

// Cosmos DB settings loaded from environment variables (.env locally, Azure Settings in cloud)
const COSMOS_ENDPOINT = process.env.COSMOS_ENDPOINT;
const COSMOS_KEY = process.env.COSMOS_KEY;
const DATABASE_ID = process.env.COSMOS_DATABASE || 'sampledb';
const CONTAINER_ID = process.env.COSMOS_CONTAINER || 'notes';

let notesContainer = null;
let dbError = null;

// Initialize Cosmos DB database & container (400 RU/s keeps it 100% Free Tier!)
async function initCosmosDb() {
  if (!COSMOS_ENDPOINT || !COSMOS_KEY || COSMOS_KEY === 'PASTE_YOUR_PRIMARY_KEY_HERE') {
    dbError = 'COSMOS_ENDPOINT or COSMOS_KEY is not configured yet.';
    console.warn('[Cosmos DB]', dbError);
    return;
  }

  try {
    const client = new CosmosClient({ endpoint: COSMOS_ENDPOINT, key: COSMOS_KEY });
    const { database } = await client.databases.createIfNotExists({ id: DATABASE_ID });
    const { container } = await database.containers.createIfNotExists({
      id: CONTAINER_ID,
      partitionKey: { paths: ['/category'] },
      throughput: 400
    });
    notesContainer = container;
    dbError = null;
    console.log(`[Cosmos DB] Connected to database "${DATABASE_ID}" -> container "${CONTAINER_ID}"`);
  } catch (err) {
    dbError = err.message;
    console.error('[Cosmos DB] Connection failed:', err.message);
  }
}

// Homepage with live Cloud Notes UI
app.get('/', (req, res) => {
  const siteName = process.env.WEBSITE_SITE_NAME;
  const environment = siteName ? `Azure App Service (${siteName})` : 'Local Computer';
  const dbConnected = Boolean(notesContainer);

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>My Azure App + Cosmos DB</title>
      <style>
        * { box-sizing: border-box; }
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          background: linear-gradient(135deg, #0078d4, #00bcf2);
          color: #1f2937;
          min-height: 100vh;
          margin: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
        }
        .card {
          background: white;
          border-radius: 16px;
          padding: 32px;
          max-width: 600px;
          width: 100%;
          box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
        }
        h1 { margin: 0 0 8px; color: #0078d4; }
        h2 { margin: 24px 0 12px; font-size: 18px; color: #0f172a; }
        .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
        .badge {
          display: inline-block;
          background: #e0f2fe;
          color: #0369a1;
          padding: 6px 12px;
          border-radius: 999px;
          font-weight: 600;
          font-size: 13px;
        }
        .badge.ok { background: #dcfce7; color: #166534; }
        .badge.warn { background: #fef3c7; color: #92400e; }
        .info {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 10px;
          padding: 14px 16px;
          line-height: 1.7;
          font-size: 14px;
        }
        form { display: flex; gap: 8px; margin-bottom: 16px; }
        input[type="text"] {
          flex: 1;
          padding: 10px 14px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          font-size: 14px;
        }
        button {
          background: #0078d4;
          color: white;
          border: none;
          border-radius: 8px;
          padding: 10px 16px;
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
          gap: 12px;
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 10px 14px;
        }
        .note-meta { font-size: 11px; color: #64748b; margin-top: 2px; }
        .error { color: #b91c1c; font-size: 13px; margin-bottom: 12px; }
        .links { margin-top: 20px; font-size: 13px; color: #475569; }
        a { color: #0078d4; font-weight: 600; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="badges">
          <span class="badge">${siteName ? '☁️ Live on Azure' : '💻 Running Locally'}</span>
          <span class="badge ${dbConnected ? 'ok' : 'warn'}">
            ${dbConnected ? '🟢 Cosmos DB Connected' : '🟡 Cosmos DB Not Connected'}
          </span>
        </div>

        <h1>Hello from Azure + Cosmos DB!</h1>
        <div class="info">
          <div><strong>Environment:</strong> ${environment}</div>
          <div><strong>Node Version:</strong> ${process.version}</div>
          <div><strong>Database:</strong> ${DATABASE_ID} / ${CONTAINER_ID}</div>
        </div>

        <h2>Cloud Notes (Saved in Azure Cosmos DB)</h2>
        ${dbError ? `<div class="error">Database notice: ${dbError}</div>` : ''}

        <form id="noteForm">
          <input type="text" id="noteInput" placeholder="Write a note to save in Cosmos DB..." required />
          <button type="submit">Save</button>
        </form>

        <div id="statusMsg" class="error"></div>
        <ul id="notesList"><li>Loading notes...</li></ul>

        <div class="links">
          API endpoints:
          <a href="/api/health">/api/health</a> ·
          <a href="/api/notes">/api/notes</a>
        </div>
      </div>

      <script>
        const notesList = document.getElementById('notesList');
        const noteForm = document.getElementById('noteForm');
        const noteInput = document.getElementById('noteInput');
        const statusMsg = document.getElementById('statusMsg');

        function escapeHtml(str) {
          const div = document.createElement('div');
          div.textContent = str;
          return div.innerHTML;
        }

        async function loadNotes() {
          statusMsg.textContent = '';
          try {
            const res = await fetch('/api/notes');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to load notes');
            if (data.length === 0) {
              notesList.innerHTML = '<li>No notes yet. Add your first note above!</li>';
              return;
            }
            notesList.innerHTML = data.map(note => \`
              <li>
                <div>
                  <div>\${escapeHtml(note.text)}</div>
                  <div class="note-meta">\${new Date(note.createdAt).toLocaleString()}</div>
                </div>
                <button class="delete-btn" onclick="deleteNote('\${note.id}')">Delete</button>
              </li>
            \`).join('');
          } catch (err) {
            notesList.innerHTML = '';
            statusMsg.textContent = err.message;
          }
        }

        noteForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const text = noteInput.value.trim();
          if (!text) return;
          statusMsg.textContent = '';
          try {
            const res = await fetch('/api/notes', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to save note');
            noteInput.value = '';
            await loadNotes();
          } catch (err) {
            statusMsg.textContent = err.message;
          }
        });

        async function deleteNote(id) {
          statusMsg.textContent = '';
          try {
            const res = await fetch('/api/notes/' + encodeURIComponent(id), { method: 'DELETE' });
            if (!res.ok) {
              const data = await res.json();
              throw new Error(data.error || 'Failed to delete note');
            }
            await loadNotes();
          } catch (err) {
            statusMsg.textContent = err.message;
          }
        }

        loadNotes();
      </script>
    </body>
    </html>
  `);
});

// Health check endpoint (includes Cosmos DB status)
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    environment: process.env.WEBSITE_SITE_NAME || 'local',
    nodeVersion: process.version,
    database: {
      connected: Boolean(notesContainer),
      databaseId: DATABASE_ID,
      containerId: CONTAINER_ID,
      error: dbError
    },
    timestamp: new Date().toISOString()
  });
});

// GET /api/notes - Fetch all notes from Cosmos DB
app.get('/api/notes', async (req, res) => {
  if (!notesContainer) {
    return res.status(503).json({ error: dbError || 'Cosmos DB is not connected yet.' });
  }
  try {
    const { resources } = await notesContainer.items
      .query('SELECT * FROM c ORDER BY c.createdAt DESC')
      .fetchAll();
    res.json(resources);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notes - Save a new note to Cosmos DB
app.post('/api/notes', async (req, res) => {
  if (!notesContainer) {
    return res.status(503).json({ error: dbError || 'Cosmos DB is not connected yet.' });
  }
  const text = (req.body.text || '').trim();
  if (!text) {
    return res.status(400).json({ error: 'Note text is required.' });
  }
  try {
    const newNote = {
      id: crypto.randomUUID(),
      category: 'general', // matches our /category partition key
      text,
      createdAt: new Date().toISOString()
    };
    const { resource } = await notesContainer.items.create(newNote);
    res.status(201).json(resource);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/notes/:id - Delete a note from Cosmos DB
app.delete('/api/notes/:id', async (req, res) => {
  if (!notesContainer) {
    return res.status(503).json({ error: dbError || 'Cosmos DB is not connected yet.' });
  }
  try {
    await notesContainer.item(req.params.id, 'general').delete();
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Connect to Cosmos DB first, then start listening
initCosmosDb().finally(() => {
  app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
  });
});
