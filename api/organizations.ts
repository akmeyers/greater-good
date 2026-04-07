import axios from "axios";
import type { VercelRequest, VercelResponse } from '@vercel/node';

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
        'x-airtable-application-id': embedUrl.split('/')[4],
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

    res.status(200).json(filtered);
  } catch (error: any) {
    console.error("Scraping error:", error.message);
    res.status(500).json({ error: error.message });
  }
}
