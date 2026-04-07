import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import axios from "axios";

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API to fetch organizations from Greater Good Studio
  app.get("/api/organizations", async (req, res) => {
    try {
      // 1. Get the main page to find the Airtable embed URL
      const mainPage = await axios.get("https://greatergoodstudio.com/database/", {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const iframeMatch = mainPage.data.match(/iframe[^>]+src="([^"]+airtable\.com\/embed\/[^"]+)"/);
      if (!iframeMatch) {
        return res.status(404).json({ error: "Airtable embed not found on page" });
      }
      
      const embedUrl = iframeMatch[1].replace(/&amp;/g, '&');
      
      // 2. Get the Airtable embed page to find the prefetch URL
      const embedPage = await axios.get(embedUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      const prefetchMatch = embedPage.data.match(/urlWithParams:\s*"([^"]+)"/);
      if (!prefetchMatch) {
        return res.status(404).json({ error: "Airtable prefetch URL not found" });
      }
      
      const relativeUrl = prefetchMatch[1].replace(/\\u002F/g, '/');
      const fullUrl = `https://airtable.com${relativeUrl}`;
      
      // 3. Fetch the actual data from Airtable's internal API
      const dataResponse = await axios.get(fullUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'X-Requested-With': 'XMLHttpRequest',
          'x-airtable-application-id': embedUrl.split('/')[4], // Extract app ID from URL
          'x-time-zone': 'UTC',
          'x-user-locale': 'en'
        }
      });
      
      const data = dataResponse.data;
      const table = data.data.table || {};
      const rows = table.rows || [];
      const columns = table.columns || [];
      
      const colMap: any = {};
      columns.forEach((col: any) => {
        colMap[col.id] = col.name;
      });

      const organizations = rows.map((row: any) => {
        const org: any = {};
        Object.keys(row.cellValuesByColumnId).forEach(colId => {
          const colName = colMap[colId];
          if (colName) {
            org[colName] = row.cellValuesByColumnId[colId];
          }
        });
        return org;
      });

      const filtered = organizations.map((o: any) => {
        let name = o['Name of Org'] || '';
        let website = o['Website'] || '';
        
        if (typeof name !== 'string') name = String(name);
        if (typeof website !== 'string') {
          if (website && website.url) website = website.url;
          else if (Array.isArray(website)) website = website[0];
          else website = String(website);
        }
        
        return { name, website };
      }).filter(o => o.name && o.website && o.website.includes('.'));

      res.json(filtered);
    } catch (error: any) {
      console.error("Scraping error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // API to fetch HTML of a page (proxy to avoid CORS)
  app.get("/api/proxy", async (req, res) => {
    const { url } = req.query;
    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: "URL is required" });
    }
    try {
      const response = await axios.get(url, { timeout: 10000 });
      res.send(response.data);
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
